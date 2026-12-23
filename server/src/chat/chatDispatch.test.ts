import {
  chatStatusData,
  type Op,
  type OpsBroadcast,
  type ServerMessage,
} from '@taproot/shared';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../app.js';
import {
  createChatDispatch,
  loadChatDispatchConfig,
  type ChatDispatch,
} from './chatDispatch.js';
import { getChatMessages, getChatStatus } from './chatQueries.js';
import { createStore, type Store } from '../core/db.js';
import { applyOps, ensurePage } from '../core/ops.js';

const SECRET = 'test-secret';

interface Received {
  url: string;
  body: Record<string, unknown>;
  /** the chat's status when the webhook arrived */
  status: string | null;
}

/**
 * A fake agentqueue: verifies the signature like the real one (401 without a
 * valid one) and answers each request with the next scripted status, 200
 * once the script runs out. `beforeAnswer` runs before a request is answered,
 * as a run that reports back to Taproot before its 2xx goes out.
 */
async function startFakeAgentqueue() {
  const received: Received[] = [];
  const script: number[] = [];
  const hooks: { beforeAnswer?: (body: Received['body']) => Promise<void> } =
    {};
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const expected = createHmac('sha256', SECRET).update(raw).digest();
      const given = Buffer.from(
        String(req.headers['taproot-signature']),
        'hex',
      );
      const signed =
        given.length === expected.length && timingSafeEqual(given, expected);
      if (!signed || req.headers['content-type'] !== 'application/json') {
        res.writeHead(401).end();
        return;
      }
      const body = JSON.parse(raw.toString('utf8')) as Received['body'];
      received.push({
        url: req.url ?? '',
        body,
        status: getChatStatus(store, String(body.chatId)),
      });
      const status = script.shift() ?? 200;
      void (hooks.beforeAnswer?.(body) ?? Promise.resolve()).then(() =>
        res
          .writeHead(status, { 'content-type': 'application/json' })
          .end(status === 200 ? '{"ok":true}' : '{}'),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    hooks,
    /** the statuses the next requests get */
    answer: (...statuses: number[]) => script.push(...statuses),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let store: Store;
let fake: Awaited<ReturnType<typeof startFakeAgentqueue>>;
let broadcast: ReturnType<typeof vi.fn>;
let chat: ChatDispatch | undefined;
let api: ReturnType<typeof createApi>;

/**
 * The dispatcher under test, against the fake. Once per test: a dispatcher
 * delivers every user message its store commits.
 */
function setup({
  secret = SECRET,
  off = false,
  fetch,
}: { secret?: string; off?: boolean; fetch?: typeof globalThis.fetch } = {}) {
  const config = { url: fake.url, signingSecret: secret, trigger: 'taproot' };
  const dispatch = createChatDispatch(store, off ? null : config, {
    broadcast,
    fetch,
    retryDelaysMs: [1, 1, 1],
  });
  chat = dispatch;
  api = createApi(store, broadcast, null, dispatch);
  return dispatch;
}

beforeEach(async () => {
  store = createStore(':memory:');
  fake = await startFakeAgentqueue();
  broadcast = vi.fn();
  chat = undefined;
  // failed deliveries are logged
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await chat?.settled();
  await fake.close();
  vi.restoreAllMocks();
});

/** Page "Q1" › "Q1 hiring plan" › "Senior backend role" › chat c1. */
function createNestedChat() {
  const page = ensurePage(store, 'Q1');
  const block = (id: string, parentId: string | null, text: string): Op => ({
    type: 'create_block',
    id,
    pageId: page.id,
    parentId,
    orderKey: 'a0',
    text,
  });
  applyOps(store, [
    block('p1', null, 'Q1 hiring plan'),
    block('p2', 'p1', 'Senior backend role'),
    block('c1', 'p2', ''),
    { type: 'set_kind', id: 'c1', kind: 'chat' },
  ]);
  return page;
}

const userMessage = (id: string, text = 'hello', blockId = 'c1'): Op => ({
  type: 'add_chat_message',
  id,
  blockId,
  role: 'user',
  text,
});

/** Send ops the way a browser tab does, then wait for the deliveries. */
async function postOps(ops: Op[]) {
  const res = await api.request('/ops', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: 'tab', ops }),
  });
  expect(res.status).toBe(200);
  await chat?.settled();
}

async function post(path: string) {
  const res = await api.request(path, { method: 'POST' });
  await chat?.settled();
  return res;
}

const messagesOf = () => getChatMessages(store, 'c1')?.messages ?? [];

describe('message delivery', () => {
  it('sends a signed webhook with the context on the first message only', async () => {
    setup();
    const page = createNestedChat();
    await postOps([userMessage('m1', 'draft the job ad')]);
    await postOps([userMessage('m2', 'shorter please')]);

    expect(fake.received.map((r) => r.url)).toEqual([
      '/webhooks/taproot/taproot',
      '/webhooks/taproot/taproot',
    ]);
    expect(fake.received[0]?.body).toEqual({
      action: 'message',
      chatId: 'c1',
      messageId: 'm1',
      text: 'draft the job ad',
      page: { id: page.id, title: 'Q1' },
      ancestors: ['Q1 hiring plan', 'Senior backend role'],
      webhookTimestamp: expect.any(Number) as number,
    });
    expect(fake.received[1]?.body).toMatchObject({
      messageId: 'm2',
      text: 'shorter please',
      page: { id: page.id, title: 'Q1' },
      ancestors: null,
    });
  });

  it('sends an empty ancestor list for a top-level chat', async () => {
    setup();
    const page = ensurePage(store, 'Home');
    applyOps(store, [
      {
        type: 'create_block',
        id: 'c1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: '',
      },
      { type: 'set_kind', id: 'c1', kind: 'chat' },
    ]);
    await postOps([userMessage('m1')]);
    expect(fake.received[0]?.body.ancestors).toEqual([]);
  });

  it('sets the chat working before sending and broadcasts it', async () => {
    setup();
    createNestedChat();
    await postOps([userMessage('m1')]);
    expect(fake.received[0]?.status).toBe('working');
    expect(getChatStatus(store, 'c1')).toBe('working');
    expect(broadcast).toHaveBeenLastCalledWith({
      type: 'ops',
      clientId: 'api',
      ops: [{ type: 'update_data', id: 'c1', data: chatStatusData('working') }],
    });
  });

  it('ends idle when the run reports done before the webhook is answered', async () => {
    setup();
    createNestedChat();
    fake.hooks.beforeAnswer = async (body) => {
      await api.request(`/agent/chats/${String(body.chatId)}/activities`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'done' }),
      });
    };
    await postOps([userMessage('m1')]);
    expect(fake.received).toHaveLength(1);
    expect(getChatStatus(store, 'c1')).toBe('idle');
    // the status writes reach every tab in the order they were applied
    const statuses = broadcast.mock.calls.flatMap(([message]) =>
      (message as ServerMessage).type === 'ops'
        ? (message as OpsBroadcast).ops.flatMap((op) =>
            op.type === 'update_data' ? [op.data] : [],
          )
        : [],
    );
    expect(statuses).toEqual([
      chatStatusData('working'),
      chatStatusData('idle'),
    ]);
  });

  it('sends nothing for a replayed op', async () => {
    setup();
    createNestedChat();
    await postOps([userMessage('m1')]);
    await postOps([userMessage('m1')]);
    expect(fake.received).toHaveLength(1);
  });

  it("sends nothing for assistant messages or ops that don't store one", async () => {
    setup();
    createNestedChat();
    await postOps([
      {
        type: 'add_chat_message',
        id: 'a1',
        blockId: 'c1',
        role: 'assistant',
        text: 'hi',
      },
      userMessage('m1', 'hello', 'gone'),
      { type: 'update_text', id: 'c1', text: 'title' },
    ]);
    expect(fake.received).toEqual([]);
  });

  it("delivers one chat's messages in order", async () => {
    setup();
    createNestedChat();
    fake.answer(503);
    await postOps([userMessage('m1', 'one'), userMessage('m2', 'two')]);
    expect(fake.received.map((r) => r.body.messageId)).toEqual([
      'm1',
      'm1',
      'm2',
    ]);
  });

  it('an unsigned or wrongly signed webhook is rejected by agentqueue', async () => {
    createNestedChat();
    setup({ secret: 'wrong-secret' });
    await postOps([userMessage('m1')]);
    expect(fake.received).toEqual([]);
    expect(messagesOf().at(-1)).toMatchObject({
      role: 'error',
      text: 'Not delivered to the assistant: agentqueue answered 401 Unauthorized',
    });
  });
});

describe('delivery failures', () => {
  it('delivers on the retry after a 503', async () => {
    setup();
    createNestedChat();
    fake.answer(503);
    await postOps([userMessage('m1')]);
    expect(fake.received).toHaveLength(2);
    expect(fake.received[1]?.body).toMatchObject({ messageId: 'm1' });
    expect(messagesOf().map((m) => m.role)).toEqual(['user']);
    expect(getChatStatus(store, 'c1')).toBe('working');
  });

  it('stores one error notice and goes idle when every attempt fails', async () => {
    setup();
    createNestedChat();
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData('working') },
    ]);
    fake.answer(503, 503, 503, 503);
    await postOps([userMessage('m1')]);
    // the first attempt and three retries
    expect(fake.received).toHaveLength(4);
    expect(messagesOf()).toMatchObject([
      { role: 'user' },
      {
        role: 'error',
        text: 'Not delivered to the assistant: agentqueue answered 503 Service Unavailable',
      },
    ]);
    expect(getChatStatus(store, 'c1')).toBe('idle');
    expect(broadcast).toHaveBeenLastCalledWith({
      type: 'ops',
      clientId: 'api',
      ops: [
        expect.objectContaining({ type: 'add_chat_message', role: 'error' }),
        { type: 'update_data', id: 'c1', data: chatStatusData('idle') },
      ],
    });
  });

  it('does not retry a 4xx', async () => {
    setup();
    createNestedChat();
    fake.answer(400);
    await postOps([userMessage('m1')]);
    expect(fake.received).toHaveLength(1);
    expect(fake.received[0]?.status).toBe('working');
    expect(messagesOf().at(-1)).toMatchObject({
      role: 'error',
      text: 'Not delivered to the assistant: agentqueue answered 400 Bad Request',
    });
    expect(getChatStatus(store, 'c1')).toBe('idle');
  });

  it('retries network errors and names them in the notice', async () => {
    createNestedChat();
    await fake.close();
    const fetchSpy = vi.fn(globalThis.fetch);
    const dispatch = setup({ fetch: fetchSpy });
    applyOps(store, [userMessage('m1')]);
    await dispatch.settled();
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    expect(messagesOf().at(-1)?.text).toMatch(
      /^Not delivered to the assistant: fetch failed: .*ECONNREFUSED/,
    );
    fake = await startFakeAgentqueue(); // for afterEach
  });

  it('drops the outcome when the chat was deleted meanwhile', async () => {
    const dispatch = setup();
    createNestedChat();
    fake.answer(503);
    applyOps(store, [userMessage('m1')]);
    applyOps(store, [{ type: 'delete_block', id: 'c1' }]);
    await dispatch.settled();
    expect(getChatStatus(store, 'c1')).toBeNull();
    expect(broadcast).not.toHaveBeenCalled();
  });
});

describe('stop', () => {
  it('sends stop and leaves the outcome to agentqueue', async () => {
    setup();
    createNestedChat();
    await postOps([userMessage('m1')]);
    const res = await post('/chats/c1/stop');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.received[1]?.body).toEqual({
      action: 'stop',
      chatId: 'c1',
      webhookTimestamp: expect.any(Number) as number,
    });
    // the stopped notice comes as agentqueue's `stopped` activity
    expect(messagesOf().map((m) => m.role)).toEqual(['user']);
    expect(getChatStatus(store, 'c1')).toBe('working');
  });

  it('resets the chat itself when stop cannot be delivered', async () => {
    setup();
    createNestedChat();
    await postOps([userMessage('m1')]);
    fake.answer(404);
    await post('/chats/c1/stop');
    expect(getChatStatus(store, 'c1')).toBe('idle');
    expect(messagesOf().at(-1)).toMatchObject({
      role: 'error',
      text: 'Stop not delivered to the assistant: agentqueue answered 404 Not Found',
    });
  });

  it('404s for a missing or non-chat block', async () => {
    setup();
    createNestedChat();
    expect((await post('/chats/nope/stop')).status).toBe(404);
    expect((await post('/chats/p1/stop')).status).toBe(404);
    expect(fake.received).toEqual([]);
  });
});

describe('retry', () => {
  async function undelivered() {
    createNestedChat();
    fake.answer(400);
    await postOps([userMessage('m1', 'draft the job ad')]);
    expect(messagesOf().map((m) => m.role)).toEqual(['user', 'error']);
  }

  it('re-sends the latest user message without storing a new one', async () => {
    setup();
    await undelivered();
    const res = await post('/chats/c1/retry');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.received).toHaveLength(2);
    expect(fake.received[1]?.body).toMatchObject({
      action: 'message',
      messageId: 'm1',
      text: 'draft the job ad',
      // still the chat's first message: the context goes along
      ancestors: ['Q1 hiring plan', 'Senior backend role'],
    });
    expect(fake.received[1]?.status).toBe('working');
    expect(messagesOf().map((m) => m.role)).toEqual(['user', 'error']);
    expect(getChatStatus(store, 'c1')).toBe('working');
  });

  it('ends idle when the run reports stopped before the retry is answered', async () => {
    setup();
    await undelivered();
    fake.hooks.beforeAnswer = async (body) => {
      await api.request(`/agent/chats/${String(body.chatId)}/activities`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'stopped' }),
      });
    };
    expect((await post('/chats/c1/retry')).status).toBe(200);
    expect(getChatStatus(store, 'c1')).toBe('idle');
    expect(messagesOf().map((m) => m.role)).toEqual([
      'user',
      'error',
      'stopped',
    ]);
  });

  it('refuses a second retry while the first is in flight or the run works', async () => {
    setup();
    await undelivered();
    const retry = () => api.request('/chats/c1/retry', { method: 'POST' });
    expect((await retry()).status).toBe(200);
    expect((await retry()).status).toBe(409); // still being delivered
    await chat?.settled();
    expect(getChatStatus(store, 'c1')).toBe('working');
    expect((await post('/chats/c1/retry')).status).toBe(409);
    expect(fake.received).toHaveLength(2);
  });

  it('refuses when the last delivery did not fail', async () => {
    setup();
    createNestedChat();
    expect((await post('/chats/c1/retry')).status).toBe(409);
    await postOps([userMessage('m1')]);
    expect((await post('/chats/c1/retry')).status).toBe(409);
    expect((await post('/chats/nope/retry')).status).toBe(404);
    expect(fake.received).toHaveLength(1);
  });
});

describe('configuration', () => {
  it('reads the env, with the trigger defaulting to taproot', () => {
    expect(
      loadChatDispatchConfig({
        TAPROOT_AGENTQUEUE_URL: ' http://agentqueue:3000 ',
        TAPROOT_AGENTQUEUE_SIGNING_SECRET: 's3cret',
      }),
    ).toEqual({
      url: 'http://agentqueue:3000',
      signingSecret: 's3cret',
      trigger: 'taproot',
    });
    expect(
      loadChatDispatchConfig({
        TAPROOT_AGENTQUEUE_URL: 'http://agentqueue:3000',
        TAPROOT_AGENTQUEUE_SIGNING_SECRET: 's3cret',
        TAPROOT_AGENTQUEUE_TRIGGER: 'other',
      })?.trigger,
    ).toBe('other');
  });

  it('is off without the URL or the secret, warning when only one is set', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(loadChatDispatchConfig({})).toBeNull();
      expect(warn).not.toHaveBeenCalled();
      expect(
        loadChatDispatchConfig({ TAPROOT_AGENTQUEUE_URL: 'http://aq:3000' }),
      ).toBeNull();
      expect(
        loadChatDispatchConfig({
          TAPROOT_AGENTQUEUE_URL: 'not a url',
          TAPROOT_AGENTQUEUE_SIGNING_SECRET: 's3cret',
        }),
      ).toBeNull();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('reports configured when on', async () => {
    setup();
    const res = await api.request('/chats/config');
    expect(await res.json()).toEqual({ configured: true });
  });

  it('sends nothing with the env unset and says not configured', async () => {
    createNestedChat();
    const fetchSpy = vi.fn(globalThis.fetch);
    chat = createChatDispatch(store, loadChatDispatchConfig({}), {
      broadcast,
      fetch: fetchSpy,
    });
    api = createApi(store, broadcast, null, chat);
    await postOps([userMessage('m1')]);
    expect(await (await api.request('/chats/config')).json()).toEqual({
      configured: false,
    });
    expect((await post('/chats/c1/retry')).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fake.received).toEqual([]);
    expect(getChatStatus(store, 'c1')).toBe('idle');
  });

  it('stop still ends a stuck chat when chat is off', async () => {
    createNestedChat();
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData('working') },
    ]);
    setup({ off: true });
    expect((await post('/chats/c1/stop')).status).toBe(200);
    expect(getChatStatus(store, 'c1')).toBe('idle');
    expect(messagesOf().at(-1)).toMatchObject({
      role: 'error',
      text: "Stop not delivered to the assistant: chat isn't configured on the server",
    });
  });
});
