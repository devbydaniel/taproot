# Taproot

Self-hosted fractal outliner (Roam-style): pages of nested blocks, `[[wikilinks]]` with linked references, `((block references))` that show another block's text inline, tasks (TODO/NEXT/WAIT/MAYB open, DONE/DROP closed), a daily-notes journal. TypeScript npm-workspaces monorepo.

## Commands

```bash
npm run dev                 # server :3000 + vite :5173 (proxy /api, /ws)
npm test                    # vitest (shared, server, client, cli)
npm run typecheck           # tsc -p shared, server, client, cli
npm run format              # prettier
npm run check               # prettier --check, eslint, typecheck, jscpd, knip, tests
npm run build               # client → client/dist, served by server in prod; cli → cli/dist/tap.mjs
npm run dev -w cli -- today # run the CLI from source (TAPROOT_URL, TAPROOT_API_TOKEN)
npm run db:generate -w server   # regenerate migrations after editing schema.ts
npm run calendar:token -w server   # mint the Google calendar refresh token (OAuth loopback flow)
```

## Layout

- `shared/` — the domain core, pure (no Node APIs, no DB, no HTTP — it runs in the browser too): op schemas (`ops.ts`), entity/payload types (`types.ts`), wikilink parsing, task parsing (+ recurrence, `<…>` tokens, date suggestions), daily-title logic, chat and pin-tree helpers. Source-only package, imported as `@taproot/shared`.
- `server/` — Hono + `@hono/node-ws`, SQLite via drizzle (`better-sqlite3`, synchronous). Dev and tests run the TypeScript source with `tsx`/vitest; `npm run build -w server` bundles it with esbuild (`build.mjs`, `@taproot/shared` included, only `better-sqlite3` external) into `dist/index.mjs`, which production runs with plain `node`. `src/` is grouped by feature:
  - `index.ts` — entry point: store, `/ws` broadcast, starts calendar sync and chat dispatch, closes the DB on SIGTERM; `app.ts` — `/api` routes (`createApi`; the client's typed `hc<ApiType>` is inferred from it), no logic; `paths.ts` — `serverRoot`, the base of every on-disk path (migrations, DB, client dist), valid from source and bundle alike: never resolve paths from a nested module's `import.meta.url`
  - `core/` — the outliner itself:
    - `schema.ts` — drizzle tables, **the single source of truth for the DB schema**; `db.ts` — `createStore`, applies the generated migrations in `server/drizzle/` at startup
    - `ops.ts` — write path: op interpreter + derived-index upkeep; `pinFolderOps.ts` — write side of pin folders, run only from `applyOp` inside the `applyOps` transaction
    - `queries.ts` — read path: returns payload types from `shared/`; `blockRefQueries.ts` — its block-reference part (referenced blocks shipped with payloads, reference counts, block search)
    - `seed.ts` — seeds an empty DB at startup via `applyOps`
    - `zonedTime.ts` — date math in the server's time zone (`TAPROOT_TIME_ZONE`, IANA name, default `UTC`) for the calendar sync and the agent API's dates and timestamps; "today" on the server is `zonedToday()`, never `new Date()`
  - `chat/` — chats with the assistant:
    - `chatOps.ts` — write side, run only from `applyOp` inside the `applyOps` transaction; `chatQueries.ts` — read side. Read state: `chat_reads` holds per chat the `created_at` of the latest reply the user read, moved forward (never back) by the `mark_chat_seen` op and by user messages; a chat whose latest reply (assistant/error message) is newer needs attention (`attention` in `GET /api/chats`). The client marks an open, visible chat read (`useMarkChatSeen`)
    - `chatDispatch.ts` — runs the assistant: every user message starts one AG-UI run after the op transaction commits (`onUserMessages` hook in `chatOps.ts`), one at a time per chat unless the agent declares that it takes messages mid-run. Finished messages, notices and the status go through `applyOps`; the message being written and the tool status are only broadcast. The chat block's `data` names its running runs, so `resume()` finds them after a restart. Off unless `TAPROOT_AGENT_URL` is set (`TAPROOT_AGENT_TOKEN` optional)
    - `agUiClient.ts` — the HTTP side of AG-UI 1.0, plus agentqueue's additions (attach, stop, capabilities), which other agents answer with 404; `runReader.ts` — SSE events → what a chat shows; `chatContext.ts` — what the agent is told with each message (place in the outline, conversation so far); `toolStatus.ts` — a tool call as one line
  - `agent/` — `agent.ts` (read side), `agentWrites.ts` (write side, via `applyOps`), `agentSchemas.ts` (zod shapes), `agentApi.ts` (routes) — title-addressed HTTP API for AI agents, mounted at `/api/agent`; the `createRoute` definitions generate the OpenAPI schema at `/api/agent/openapi.json`
  - `auth/` — access protection, off unless `TAPROOT_PASSWORD` is set: `auth.ts` — config, sessions, API token, failed-login limit and the guards (`requireSession`, `requireAgent` = `TAPROOT_API_TOKEN` or session, `requireSameOrigin` for `/ws`, also active without a password); `authApi.ts` — `/api/auth` routes. In `createApi` a guard covers only the routes registered after it: new routes go below `.use(auth.requireSession)`
  - `calendar/` — `calendarSync.ts` — read-only mirror of a Google calendar into `calendar_events` (every 5 min, today −7 … +56 days); `calendarQueries.ts` — the read side of the cache; `google.ts` is its HTTP client; `mintGoogleToken.ts` + `googleOAuthLoopback.ts` back `calendar:token`. Off unless `TAPROOT_GOOGLE_CLIENT_ID`, `TAPROOT_GOOGLE_CLIENT_SECRET` and `TAPROOT_GOOGLE_REFRESH_TOKEN` are set (`TAPROOT_GOOGLE_CALENDAR_ID` defaults to `primary`)
- `client/` — Vite + React 19 + Tailwind 4 (design tokens in `index.css` — all colors/spacing come from there, never hardcode), zustand store, CodeMirror 6.
  - `src/store.ts` — zustand store + the client op reducers (`applyOpTo*`); `src/actions.ts` — op-emitting actions; `src/lib/api.ts` — HTTP client; `src/lib/offline/` — durable op queue + read cache; `src/lib/auth.ts` — login state: any 401 re-checks `/api/auth/status`, `signedOut` replaces the app with `LoginView`, and the op queue treats 401 like being offline so edits survive an expired session
  - `src/components/ui/` — vendored shadcn/ui components (excluded from eslint/jscpd/knip; edit freely but keep diffs against upstream minimal)
  - `src/components/layout/` — `PageShell` + `ContentHeader`: every route renders inside this frame (breadcrumb crumbs + actions slot); don't reinvent page scaffolding
- `cli/` — `tap`, the terminal client. Talks to the agent API only, typed through `hc<ApiType>` like the client; bundled by `build.mjs` into one file, which the release workflow attaches to the release and publishes via `homebrew-formula.sh`.
  - `index.ts` — wires up environment, stdin/stdout and fzf; `cli.ts` — commands and arguments (`run`, the seam the tests use); `add.ts` + `outbox.ts` — notes are written to a local file first and removed once the server confirmed them. Their blocks carry client-chosen ids, so sending one twice creates it once (`alreadyApplied` in `agentWrites.ts`)
  - `views.ts` — what a list shows, the same for plain output (`render.ts`) and the split screen (`browse.ts`: navigation and keys, `rows.ts`: rows and preview, `fzf.ts`: the process). fzf calls the hidden commands `__preview` and `__search`
  - Never read a page with `GET /page` without checking that it exists: that read creates it (`page()` in `api.ts` checks)

## The write model — every mutation is an Op

The one big architectural rule. `Op` shapes are defined **once**, as zod schemas in `shared/src/ops.ts`; the TS types are inferred from them (`z.infer`), so compile-time types and runtime validation cannot drift.

Flow: client applies ops optimistically (`client/src/actions.ts` → `dispatch`) → durable offline queue (`client/src/lib/offline/`) → POST `/api/ops` → server validates against `opsRequestSchema` (`zValidator`) at the boundary → `applyOps` runs them in one transaction → broadcast over `/ws` → other clients apply them (clients ignore their own echo via `clientId`).

`/ws` carries `ServerMessage` (`shared/src/types.ts`): `OpsBroadcast`, `CalendarBroadcast` (`type: 'calendar'`, sent when the cached Google events or the sync state change — refetch `/api/calendar/events`) and `ChatBroadcast` (`type: 'chat'`, what a chat's assistant is doing right now: the running tool and the message being written — never stored). Clients switch on `type` and ignore types they don't know.

- IDs are **client-generated** (nanoid). Sibling order is **fractional-index strings** (`fractional-indexing`), never integers.
- Text updates are debounced 400 ms in `actions.ts`; structural ops must call `flushText()` first to preserve op ordering.
- Task state changes are plain `update_text` ops — never a separate write path.

## Invariants — do not break

1. **All writes go through `applyOps`** (`server/src/core/ops.ts`). Never INSERT/UPDATE tables from anywhere else (`chatOps.ts`/`pinFolderOps.ts` run inside `applyOp`; `chatDispatch.ts`, `agent.ts`/`agentWrites.ts` and `seed.ts` call `applyOps` — not exceptions). Three documented exceptions: `reindexTasks`; `auth/auth.ts`, the only writer of `auth_sessions`; and `calendarSync.ts`, the only writer of `calendar_events`/`calendar_sync` — an external cache of Google data, not user content. Store only the fields already in `calendar_events` (no descriptions, no attendees).
2. **`refs`, `block_refs` and `tasks` are derived state**, recomputed from block text on every create/update and rebuilt at startup by `reindexTasks`. Never written from `queries.ts`, never hand-edited. Block text is the source of truth.
3. **Wikilink and `((blockId))` block-reference syntax lives only in `shared/src/wikilinks.ts`**; task-marker syntax only in `shared/src/tasks.ts` (a block is a task iff its text starts with one of `TASK_STATES` — `TODO`, `NEXT`, `WAIT`, `MAYB`, `DONE`, `DROP` — and a space; open vs. closed via `isOpenTaskState`). Referenced pages are auto-created (`ensurePage`); referenced blocks are not — a reference to a missing block stays in the text and renders as not found.
4. **`shared/` stays pure** — importing Node or server modules there breaks the client.
5. **Routes contain no logic**: parse/validate → call one server-module function → serialize (and broadcast the ops it returns).
6. **Server functions take `store: Store` as the first argument**; tests use `createStore(':memory:')`.
7. **Schema changes happen in `schema.ts` only**, then `npm run db:generate -w server`. Never hand-write DDL; migrations run automatically at startup.
8. **No N+1 queries**: when a query touches a set of pages/blocks, batch with `inArray` (see `groupByPage`), don't loop single-row queries.
9. Blocks are single-line: Enter is intercepted; pasted newlines are stripped by the `singleLine` transaction filter in `BlockEditor.tsx`.

## Recipe: add a new write operation

1. Add a variant to `opSchema` in `shared/src/ops.ts` — the `Op` type updates by inference.
2. The compiler now errors at every site that must handle it (exhaustive `op satisfies never` switches): implement it in `applyOp` (`server/src/core/ops.ts`) or the group handler it delegates to (`applyPageOp`, `applyPinFolderOp` in `pinFolderOps.ts`, chat ops in `chatOps.ts`), and in the client reducers (`applyOpToBlocks` and its siblings in `client/src/store.ts`).
3. If the op writes block text, keep `updateRefs` + `updateTaskIndex` in the loop.
4. Emit it from a client action (`client/src/actions.ts`) via `dispatch` — persistence, validation, and broadcast come for free.
5. Test in `server/src/core/ops.test.ts` through `applyOps` + a query function.

## Recipe: add a new read view

1. Payload type in `shared/src/types.ts`.
2. Query function in `server/src/core/queries.ts` (chat views: `chat/chatQueries.ts`) returning it (batched queries, invariant 8).
3. Route in `server/src/app.ts` (thin, invariant 5).
4. Client fetch in `client/src/lib/api.ts`.
5. Test in `server/src/core/ops.test.ts` (chats: `chat/chats.test.ts`): write ops, assert on the query result.

Agent API views instead (all in `server/src/agent/`): zod shape in `agentSchemas.ts`, function in `agent.ts`, `createRoute` in `agentApi.ts`, test in `agent.test.ts`.

## Conventions

- Strict TS everywhere; `verbatimModuleSyntax` — use `import type`.
- Conventional commits — release-please reads them: `feat:`/`fix:` bump the version and land in the changelog; merging the release PR publishes the GHCR image the homelab deploys.
- Prettier (single quotes, trailing commas); run `npm run format` before committing.
- Keyboard behavior lives in the `Prec.highest` keymap in `BlockEditor.tsx`; guard new bindings with `completionStatus()` so the `[[` autocomplete keeps priority.
- Tests go through the public seam (ops in, queries out) against `:memory:` — don't assert on private table state unless testing the index itself.
- Verify UI changes end-to-end in a browser (see `.claude/skills/verify/SKILL.md`), not just with tests.
