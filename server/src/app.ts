import { zValidator } from '@hono/zod-validator';
import { opsRequestSchema, type ServerMessage } from '@taproot/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createAgentApi } from './agent/agentApi.js';
import { createAuth, type Auth } from './auth/auth.js';
import { createAuthApi } from './auth/authApi.js';
import { createChatDispatch, type ChatDispatch } from './chat/chatDispatch.js';
import type { ChatRequestResult } from './chat/chatRequests.js';
import { searchBlocks } from './core/blockRefQueries.js';
import { getCalendarEvents } from './calendar/calendarQueries.js';
import { getChatMessages, listChats } from './chat/chatQueries.js';
import type { Store } from './core/db.js';
import { applyOps, ensurePage, saveDocMarkdown } from './core/ops.js';
import {
  getDocMarkdown,
  getDoneTasks,
  getPagePayload,
  getTaskList,
  getZoomPayload,
  listPages,
  listPinFolders,
} from './core/queries.js';

// matches the update_data op's z.string().max(2_000_000) bound
const MAX_DOC_BYTES = 2_000_000;

// daily titles (dates in the server time zone for Google events), end exclusive; a year
// bounds the response size
const dateRangeSchema = z
  .object({ start: z.iso.date(), end: z.iso.date() })
  .refine(({ start, end }) => {
    const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
    return days > 0 && days <= 366;
  });

const dateRangeQuery = zValidator('query', dateRangeSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: 'expected ?start=YYYY-MM-DD&end=YYYY-MM-DD' }, 400);
  }
});

// routes must stay chained on one expression: hc<ApiType> infers the client
// from the accumulated type, and separate `api.get(...)` statements lose it.
// calendarId: the synced Google calendar; null = sync not configured.
// chat: delivers user messages to the assistant; the default is chat off.
// auth: guards everything below; the default is no access protection.
export function createApi(
  store: Store,
  broadcast: (message: ServerMessage) => void,
  calendarId: string | null = null,
  chat: ChatDispatch = createChatDispatch(store, null, { broadcast }),
  auth: Auth = createAuth(store, null),
) {
  const chatResponse = (c: Context, result: ChatRequestResult) =>
    result.ok
      ? c.json({ ok: true as const }, 200)
      : c.json({ error: result.error }, result.status);
  return (
    new Hono()
      // order matters: a guard covers only the routes registered after it
      .route('/auth', createAuthApi(auth))
      .use('/agent/*', auth.requireAgent)
      .route('/agent', createAgentApi(store, broadcast, chat))
      .all('/agent/*', (c) => c.json({ error: 'not found' }, 404))
      .use(auth.requireSession)
      .get('/pages', (c) => c.json(listPages(store), 200))
      .get('/calendar/events', dateRangeQuery, (c) =>
        c.json(getCalendarEvents(store, calendarId, c.req.valid('query')), 200),
      )
      .get('/pin-folders', (c) => c.json(listPinFolders(store), 200))
      .get('/tasks', (c) => c.json(getTaskList(store), 200))
      .get('/tasks/done', dateRangeQuery, (c) =>
        c.json(getDoneTasks(store, c.req.valid('query')), 200),
      )
      .get('/chats', (c) => c.json(listChats(store), 200))
      .get('/chats/config', (c) => c.json(chat.status, 200))
      .post('/chats/:blockId/stop', (c) =>
        chatResponse(c, chat.stop(c.req.param('blockId'))),
      )
      .post('/chats/:blockId/retry', (c) =>
        chatResponse(c, chat.retry(c.req.param('blockId'))),
      )
      .get('/chats/:blockId/messages', (c) => {
        const payload = getChatMessages(store, c.req.param('blockId'));
        return payload
          ? c.json(payload, 200)
          : c.json({ error: 'not found' }, 404);
      })
      .get('/pages/by-title/:title', (c) => {
        const title = c.req.param('title').trim();
        if (!title) return c.json({ error: 'empty title' }, 400);
        return c.json(ensurePage(store, title), 200);
      })
      .get('/pages/:id', (c) => {
        const payload = getPagePayload(store, c.req.param('id'));
        return payload
          ? c.json(payload, 200)
          : c.json({ error: 'not found' }, 404);
      })
      // before /blocks/:id, which would otherwise take 'search' as an id
      .get(
        '/blocks/search',
        zValidator(
          'query',
          z.object({ q: z.string().max(200) }),
          (result, c) => {
            if (!result.success) return c.json({ error: 'expected ?q=' }, 400);
          },
        ),
        (c) => c.json(searchBlocks(store, c.req.valid('query').q), 200),
      )
      .get('/blocks/:id', (c) => {
        const payload = getZoomPayload(store, c.req.param('id'));
        return payload
          ? c.json(payload, 200)
          : c.json({ error: 'not found' }, 404);
      })
      .get('/docs/:blockId', (c) => {
        const markdown = getDocMarkdown(store, c.req.param('blockId'));
        return markdown === null
          ? c.json({ error: 'not found' }, 404)
          : c.body(markdown, 200, {
              'Content-Type': 'text/markdown; charset=utf-8',
            });
      })
      .put('/docs/:blockId', async (c) => {
        const markdown = await c.req.text();
        if (markdown.length > MAX_DOC_BYTES) {
          return c.json({ error: 'too large' }, 413);
        }
        const ops = saveDocMarkdown(store, c.req.param('blockId'), markdown);
        if (!ops) return c.json({ error: 'not found' }, 404);
        // fixed sentinel id: no browser tab PUTs docs, so every tab applies it
        broadcast({ type: 'ops', clientId: 'api', ops });
        return c.json({ ok: true }, 200);
      })
      .post(
        '/ops',
        zValidator('json', opsRequestSchema, (result, c) => {
          if (!result.success) {
            return c.json({ error: 'invalid ops request' }, 400);
          }
        }),
        (c) => {
          const { clientId, ops } = c.req.valid('json');
          applyOps(store, ops);
          broadcast({ type: 'ops', clientId, ops });
          return c.json({ ok: true }, 200);
        },
      )
  );
}

export type ApiType = ReturnType<typeof createApi>;
