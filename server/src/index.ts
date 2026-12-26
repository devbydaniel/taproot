import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createNodeWebSocket } from '@hono/node-ws';
import type { ServerMessage } from '@taproot/shared';
import { Hono } from 'hono';
import type { WSContext } from 'hono/ws';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createApi } from './app.js';
import { createAuth, loadAuthConfig } from './auth/auth.js';
import {
  createCalendarSync,
  loadCalendarConfig,
} from './calendar/calendarSync.js';
import {
  createChatDispatch,
  loadChatDispatchConfig,
} from './chat/chatDispatch.js';
import { createStore } from './core/db.js';
import { reindexTasks } from './core/ops.js';
import { seedIfEmpty } from './core/seed.js';
import { serverRoot } from './paths.js';

const dbPath = process.env.TAPROOT_DB ?? join(serverRoot, '../data/taproot.db');
const store = createStore(dbPath);
seedIfEmpty(store);
reindexTasks(store); // heal derived indexes after syntax/index changes

const app = new Hono();
// eslint-disable-next-line @typescript-eslint/unbound-method -- plain closures from the factory, not `this`-bound methods
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

/** open connections and the session each belongs to (null: no login needed) */
const sockets = new Map<WSContext, string | null>();
function broadcast(message: ServerMessage) {
  const payload = JSON.stringify(message);
  for (const socket of sockets.keys()) socket.send(payload);
}

// login for the app and a token for agents; off without a password
const auth = createAuth(store, loadAuthConfig(process.env), {
  onSessionEnd(sessionId) {
    for (const [socket, owner] of sockets) {
      if (owner === sessionId) socket.close();
    }
  },
});

app.get(
  '/ws',
  auth.requireSameOrigin,
  auth.requireSession,
  upgradeWebSocket((c) => {
    const sessionId = auth.sessionId(c);
    return {
      onOpen(_event, ws) {
        sockets.set(ws, sessionId);
      },
      onClose(_event, ws) {
        sockets.delete(ws);
      },
    };
  }),
);

// Google calendar mirror; off (tasks-only calendar) without credentials
const calendarConfig = loadCalendarConfig(process.env);
// chat messages to the assistant via agentqueue; off without its URL/secret
const chat = createChatDispatch(store, loadChatDispatchConfig(process.env), {
  broadcast,
});
app.route(
  '/api',
  createApi(store, broadcast, calendarConfig?.calendarId ?? null, chat, auth),
);
if (calendarConfig) {
  createCalendarSync(store, calendarConfig, { broadcast }).start();
}

// serve the built client when present (production / docker)
const clientDist = join(serverRoot, '../client/dist');
if (existsSync(clientDist)) {
  const root = relative(process.cwd(), clientDist);
  app.use('*', serveStatic({ root }));
  app.get('*', serveStatic({ root, path: 'index.html' }));
}

const port = Number(process.env.PORT ?? 3000);
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    `taproot server listening on http://localhost:${info.port} (db: ${dbPath})`,
  );
});
injectWebSocket(server);

// run as PID 1 in a container, node would ignore SIGTERM without a handler
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    store.sqlite.close();
    process.exit(0);
  });
}
