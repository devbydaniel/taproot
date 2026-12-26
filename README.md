# Taproot

A self-hosted fractal outliner — Roam-style outlining in a single container.

- **`[[Wiki links]]`** anywhere in a bullet; pages are auto-created on first mention
- **Fractal zoom** — click any bullet dot to make that block the page (breadcrumbs lead back up)
- **Linked references** — every page lists the bullets (with their subtrees) that mention it
- **Tasks** — start a bullet with `TODO`, `NEXT`, `WAIT` or `MAYB` (open) or `DONE`, `DROP` (closed) to make it a task; the marker renders as a coloured chip whose menu changes the state, and Cmd-Enter cycles plain → TODO → DONE → plain. Open tasks aggregate in the Tasks view, tabbed into Inbox, Overdue, Today, Next, Upcoming, Waiting and Maybe; the calendar sidebar lists the unscheduled NEXT tasks
- **Keyboard-first** — Enter splits, Tab/Shift-Tab indent/outdent, Backspace deletes empty bullets, arrows cross block boundaries, `[[` autocompletes page titles

## Stack

TypeScript monorepo: React 19 + CodeMirror 6 (one editor per focused block) + Tailwind 4/shadcn-style UI · Hono on Node with WebSocket live updates · SQLite via Drizzle. All writes are small idempotent ops with client-generated IDs and fractional-index ordering — designed so offline queueing can be added later without a data-layer rewrite.

## Development

```bash
npm install
npm run dev        # server on :3000, Vite client on :5173
```

Open http://localhost:5173. The SQLite file lives in `data/taproot.db` (override with `TAPROOT_DB`).

```bash
npm test           # vitest: wikilink parsing + op engine
npm run typecheck
```

## Production / self-hosting

Needs Node 24 or later.

```bash
npm run build      # builds the client and bundles the server (server/dist)
npm start          # everything on :3000
```

Or with Docker:

```bash
docker build -t taproot .
docker run -p 3000:3000 -v taproot-data:/data taproot
```

### Access protection

Without a password, anyone who can reach the server can read and change everything, and the server logs a warning at startup. Set one unless Taproot is only reachable by you, for example over Tailscale.

| Variable            |                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------- |
| `TAPROOT_PASSWORD`  | turns on the login page                                                                |
| `TAPROOT_API_TOKEN` | lets agents use `/api/agent`; at least 16 characters, e.g. from `openssl rand -hex 32` |

```bash
docker run -p 3000:3000 -v taproot-data:/data \
  -e TAPROOT_PASSWORD='…' -e TAPROOT_API_TOKEN='…' taproot
```

- **Browser:** a login lasts until you log out or don't use it for 30 days. Changing the password logs out every browser. Logging out also removes the notes cached on that device, except edits that haven't synced yet; those are sent after the next login.
- **Agents:** send `Authorization: Bearer <token>`. The token only works for `/api/agent`. Without `TAPROOT_API_TOKEN`, agents have no access.
- **Failed logins:** after ten within five minutes, nobody can log in until the five minutes are over. Browsers that are already logged in carry on.
- **https:** serve Taproot over https when it leaves your own network, or the password travels in plain text.
- **Reverse proxy:** `/ws` only accepts pages from Taproot's own address, with or without a password. The proxy has to pass on the original `Host` header (nginx: `proxy_set_header Host $host;`, or `$http_host` on a non-standard port) or send `X-Forwarded-Host`. Otherwise the app stays "Offline".

There is one password and no user accounts. For single sign-on or a second factor, put a proxy such as Authelia in front.

### Time zone

`TAPROOT_TIME_ZONE` (an IANA name, default `Europe/Berlin`) sets the zone the server does date math in: the Google Calendar sync window, all-day event bounds, and the timestamps of the agent API. The browser shows daily notes and chat dates in its own zone.

### Google Calendar (optional)

The server can mirror one Google calendar, read-only, for the calendar view. Without these variables the sync is off and the calendar shows tasks only.

| Variable                       |                                    |
| ------------------------------ | ---------------------------------- |
| `TAPROOT_GOOGLE_CLIENT_ID`     | OAuth client of type "Desktop app" |
| `TAPROOT_GOOGLE_CLIENT_SECRET` | its secret                         |
| `TAPROOT_GOOGLE_REFRESH_TOKEN` | minted once, see below             |
| `TAPROOT_GOOGLE_CALENDAR_ID`   | optional, defaults to `primary`    |

Mint the refresh token (scope `calendar.readonly`) through the browser consent flow; it is printed on stdout:

```bash
TAPROOT_GOOGLE_CLIENT_ID=… TAPROOT_GOOGLE_CLIENT_SECRET=… npm run calendar:token -w server
```

The server syncs at startup and every 5 minutes over today −7 to +56 days and keeps only id, title, start, end, all-day flag, status, Meet link and event link. `GET /api/calendar/events?start=YYYY-MM-DD&end=YYYY-MM-DD` (Berlin dates, end exclusive) returns the cached events plus the sync status.

### Assistant chats (optional)

Chat blocks talk to the assistant through agentqueue's `taproot` trigger. Without these variables chat is off: chat blocks can still be created, and the composer says chat isn't configured.

| Variable                            |                                                       |
| ----------------------------------- | ----------------------------------------------------- |
| `TAPROOT_AGENTQUEUE_URL`            | agentqueue's base URL, e.g. `http://agentqueue:3000`  |
| `TAPROOT_AGENTQUEUE_SIGNING_SECRET` | shared secret for the webhook's HMAC-SHA256 signature |
| `TAPROOT_AGENTQUEUE_TRIGGER`        | optional, defaults to `taproot`                       |

Each user message goes to `POST {url}/webhooks/taproot/{trigger}`, signed in the `Taproot-Signature` header (hex HMAC-SHA256 of the raw body). Network errors and 5xx are retried three times (after about 1 s, 4 s and 10 s); after that the chat shows "Not delivered to the assistant". agentqueue reports back through `POST /api/agent/chats/:chatId/activities`, which needs `TAPROOT_API_TOKEN` as the bearer token once a password is set.

Taproot is an installable PWA with full offline support: visited pages render from a local cache, and edits made offline queue in IndexedDB and replay when the server is reachable again. The service worker needs a secure context — serve over https (reverse proxy) or localhost; on plain http the app works, just without the offline shell.

## Data model

Three tables: `pages` (id, title), `blocks` (id, page_id, parent_id, order_key, text), `refs` (block_id, page_id — derived by parsing `[[...]]` on every write). Linked references and zoom views are plain indexed queries. Blocks are the atomic unit; markdown export would be a projection, not the storage format.
