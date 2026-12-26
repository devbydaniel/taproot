import { CHAT_MESSAGE_MAX, chatStatusData, type Op } from '@taproot/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentChats,
  agentGetBlock,
  agentGetChat,
  agentGetPage,
} from '../agent/agent.js';
import { createApi } from '../app.js';
import { createStore, type Store } from '../core/db.js';
import { applyOps, ensurePage, reindexTasks } from '../core/ops.js';
import {
  getChatMessages,
  getChatTranscript,
  listChats,
} from './chatQueries.js';
import { getTaskGroups, linkedRefGroups, listPages } from '../core/queries.js';

// read once, when zonedTime.ts loads
vi.hoisted(() => {
  process.env.TAPROOT_TIME_ZONE = 'Europe/Berlin';
});

let store: Store;

beforeEach(() => {
  store = createStore(':memory:');
});

/** A chat block (created as the client converts one: create, then set_kind). */
function createChat(id: string, title = '', pageTitle = 'Home') {
  const page = ensurePage(store, pageTitle);
  applyOps(store, [
    {
      type: 'create_block',
      id,
      pageId: page.id,
      parentId: null,
      orderKey: `a${id}`,
      text: title,
    },
    { type: 'set_kind', id, kind: 'chat' },
  ]);
  return page;
}

const userMessage = (id: string, blockId: string, text = 'hello'): Op => ({
  type: 'add_chat_message',
  id,
  blockId,
  role: 'user',
  text,
});

const getChatTranscriptOf = (blockId: string) =>
  getChatTranscript(store, blockId);

const messagesOf = (blockId: string) =>
  getChatMessages(store, blockId)?.messages ?? [];

describe('add_chat_message', () => {
  it('stores a replayed message once', () => {
    createChat('c1');
    applyOps(store, [userMessage('m1', 'c1')]);
    applyOps(store, [userMessage('m1', 'c1')]);
    expect(messagesOf('c1')).toMatchObject([
      { id: 'm1', blockId: 'c1', role: 'user', text: 'hello' },
    ]);
  });

  it('keeps messages in the order they were stored', () => {
    createChat('c1');
    applyOps(store, [
      userMessage('m2', 'c1', 'first'),
      userMessage('m1', 'c1', 'second'),
    ]);
    expect(messagesOf('c1').map((m) => m.text)).toEqual(['first', 'second']);
  });

  it('deletes the messages with the chat block', () => {
    const page = createChat('c1');
    applyOps(store, [userMessage('m1', 'c1')]);
    applyOps(store, [{ type: 'delete_block', id: 'c1' }]);
    expect(getChatMessages(store, 'c1')).toBeNull();
    expect(
      store.sqlite.prepare('SELECT count(*) AS n FROM chat_messages').get(),
    ).toEqual({ n: 0 });

    // also when the chat goes down with its page
    createChat('c2', '', 'Other');
    applyOps(store, [userMessage('m2', 'c2')]);
    applyOps(store, [{ type: 'delete_page', id: page.id, title: page.title }]);
    const other = ensurePage(store, 'Other');
    applyOps(store, [
      { type: 'delete_page', id: other.id, title: other.title },
    ]);
    expect(
      store.sqlite.prepare('SELECT count(*) AS n FROM chat_messages').get(),
    ).toEqual({ n: 0 });
  });

  it('creates no refs or tasks from message text', () => {
    const page = createChat('c1');
    applyOps(store, [
      userMessage('m1', 'c1', 'TODO ask about [[Ghost]] #tag'),
      {
        type: 'add_chat_message',
        id: 'm2',
        blockId: 'c1',
        role: 'assistant',
        text: 'TODO see [[Phantom]]',
      },
    ]);
    reindexTasks(store);
    const titles = listPages(store).map((p) => p.title);
    expect(titles).not.toContain('Ghost');
    expect(titles).not.toContain('tag');
    expect(titles).not.toContain('Phantom');
    expect(getTaskGroups(store)).toHaveLength(0);
    expect(linkedRefGroups(store, page.id)).toHaveLength(0);
  });

  it('drops a message for a missing or non-chat block without failing the batch', () => {
    const page = ensurePage(store, 'Home');
    applyOps(store, [
      userMessage('m1', 'gone'),
      {
        type: 'create_block',
        id: 't1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: 'plain',
      },
      userMessage('m2', 't1'),
    ]);
    expect(getChatMessages(store, 't1')).toBeNull();
    expect(
      store.sqlite.prepare('SELECT count(*) AS n FROM chat_messages').get(),
    ).toEqual({ n: 0 });
  });

  it('rejects blank or over-long user messages at the boundary', async () => {
    createChat('c1');
    const api = createApi(store, vi.fn());
    const post = (text: string) =>
      api.request('/ops', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clientId: 'tab',
          ops: [userMessage('m1', 'c1', text)],
        }),
      });
    expect((await post('   ')).status).toBe(400);
    expect((await post('x'.repeat(20_001))).status).toBe(400);
    expect((await post('x'.repeat(20_000))).status).toBe(200);
  });
});

describe('chat titles', () => {
  it('index links and tasks like any block text, also after a restart', () => {
    createChat('c1', 'plan for [[Hiring]]');
    const hiring = ensurePage(store, 'Hiring');
    expect(linkedRefGroups(store, hiring.id)[0]?.rootIds).toEqual(['c1']);
    reindexTasks(store);
    expect(linkedRefGroups(store, hiring.id)[0]?.rootIds).toEqual(['c1']);
  });
});

describe('listChats', () => {
  it('sorts by last activity: latest message, otherwise creation time', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000);
      createChat('old', 'old chat');
      vi.setSystemTime(2_000);
      createChat('quiet', 'never messaged');
      vi.setSystemTime(3_000);
      createChat('busy', 'busy chat');
      applyOps(store, [{ type: 'update_data', id: 'busy', data: null }]);
      vi.setSystemTime(4_000);
      applyOps(store, [userMessage('m1', 'old'), userMessage('m2', 'old')]);
      vi.setSystemTime(5_000);
      applyOps(store, [
        { type: 'update_data', id: 'busy', data: chatStatusData('working') },
      ]);
    } finally {
      vi.useRealTimers();
    }

    const { chats } = listChats(store);
    expect(
      chats.map((chat) => [
        chat.block.id,
        chat.lastActivityAt,
        chat.messageCount,
        chat.status,
      ]),
    ).toEqual([
      ['old', 4_000, 2, 'idle'],
      ['busy', 3_000, 0, 'working'],
      ['quiet', 2_000, 0, 'idle'],
    ]);
    expect(chats[0]?.page.title).toBe('Home');
  });

  it('only lists chat blocks', () => {
    const page = createChat('c1');
    applyOps(store, [
      {
        type: 'create_block',
        id: 't1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: 'plain',
      },
    ]);
    expect(listChats(store).chats.map((chat) => chat.block.id)).toEqual(['c1']);
  });

  it('runs a fixed number of queries however many chats there are', () => {
    const countQueries = () => {
      const spy = vi.spyOn(store.sqlite, 'prepare');
      listChats(store);
      const count = spy.mock.calls.length;
      spy.mockRestore();
      return count;
    };
    createChat('c1');
    applyOps(store, [userMessage('m1', 'c1')]);
    const one = countQueries();
    for (let i = 2; i <= 6; i++) {
      createChat(`c${i}`, '', `Page ${i}`);
      applyOps(store, [userMessage(`m${i}`, `c${i}`)]);
    }
    expect(listChats(store).chats).toHaveLength(6);
    expect(one).toBeGreaterThan(0);
    expect(countQueries()).toBe(one);
  });
});

describe('chat attention', () => {
  const reply = (
    id: string,
    blockId: string,
    role: 'assistant' | 'error' | 'stopped' = 'assistant',
  ): Op => ({ type: 'add_chat_message', id, blockId, role, text: 'reply' });
  const seen = (blockId: string, messageId: string): Op => ({
    type: 'mark_chat_seen',
    blockId,
    messageId,
  });
  const stateOf = (id: string) => {
    const chat = listChats(store).chats.find((item) => item.block.id === id);
    return chat && { attention: chat.attention, lastReplyId: chat.lastReplyId };
  };

  /** apply each batch a millisecond after the previous one */
  function atTicks(...batches: Op[][]) {
    vi.useFakeTimers();
    try {
      batches.forEach((ops, i) => {
        vi.setSystemTime(1_000 + i);
        applyOps(store, ops);
      });
    } finally {
      vi.useRealTimers();
    }
  }

  it('a reply after the last user message needs attention until seen', () => {
    createChat('c1');
    atTicks([userMessage('u1', 'c1')], [reply('a1', 'c1')]);
    expect(stateOf('c1')).toEqual({ attention: true, lastReplyId: 'a1' });

    applyOps(store, [seen('c1', 'a1')]);
    expect(stateOf('c1')).toEqual({ attention: false, lastReplyId: 'a1' });
    expect(getChatTranscriptOf('c1')).toMatchObject({
      attention: false,
      lastReplyId: 'a1',
    });
  });

  it('error notices need attention, stopped notices do not', () => {
    createChat('c1');
    createChat('c2', '', 'Other');
    atTicks(
      [userMessage('u1', 'c1'), userMessage('u2', 'c2')],
      [reply('e1', 'c1', 'error'), reply('s2', 'c2', 'stopped')],
    );
    expect(stateOf('c1')).toEqual({ attention: true, lastReplyId: 'e1' });
    expect(stateOf('c2')).toEqual({ attention: false, lastReplyId: null });
  });

  it('sending a message reads the chat', () => {
    createChat('c1');
    atTicks(
      [userMessage('u1', 'c1')],
      [reply('a1', 'c1')],
      [userMessage('u2', 'c1')],
    );
    expect(stateOf('c1')?.attention).toBe(false);
  });

  it('a seen mark never moves back, and ignores non-replies', () => {
    createChat('c1');
    createChat('c2', '', 'Other');
    atTicks(
      [userMessage('u1', 'c1'), userMessage('u2', 'c2')],
      [reply('a1', 'c1'), reply('b1', 'c2')],
      [reply('a2', 'c1')],
    );
    applyOps(store, [seen('c1', 'a2'), seen('c1', 'a1')]);
    expect(stateOf('c1')?.attention).toBe(false);

    // a user message, another chat's reply, an unknown id: no effect
    applyOps(store, [seen('c2', 'u2'), seen('c2', 'a2'), seen('c2', 'nope')]);
    expect(stateOf('c2')?.attention).toBe(true);
  });

  it('a chat without a read mark (from before them) needs no attention', () => {
    createChat('c1');
    atTicks([userMessage('u1', 'c1')], [reply('a1', 'c1')]);
    store.sqlite.prepare('DELETE FROM chat_reads').run();
    expect(stateOf('c1')).toEqual({ attention: false, lastReplyId: 'a1' });
  });

  it('drops the read mark with the chat', () => {
    createChat('c1');
    applyOps(store, [userMessage('u1', 'c1')]);
    applyOps(store, [{ type: 'delete_block', id: 'c1' }]);
    expect(
      store.sqlite.prepare('SELECT count(*) AS n FROM chat_reads').get(),
    ).toEqual({ n: 0 });
  });
});

describe('chat routes', () => {
  it('serve the messages, the list and the config status', async () => {
    createChat('c1', 'title');
    applyOps(store, [userMessage('m1', 'c1')]);
    const api = createApi(store, vi.fn());

    const messages = await api.request('/chats/c1/messages');
    expect(messages.status).toBe(200);
    expect(await messages.json()).toMatchObject({
      messages: [{ id: 'm1', text: 'hello' }],
    });
    expect((await api.request('/chats/nope/messages')).status).toBe(404);

    const list = await api.request('/chats');
    expect(await list.json()).toMatchObject({
      chats: [{ block: { id: 'c1' }, messageCount: 1, status: 'idle' }],
    });

    const config = await api.request('/chats/config');
    expect(await config.json()).toEqual({ configured: false });
  });
});

describe('chat activities', () => {
  const post = (
    api: ReturnType<typeof createApi>,
    chatId: string,
    body: unknown,
  ) =>
    api.request(`/agent/chats/${chatId}/activities`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const statusOf = (id: string) =>
    listChats(store).chats.find((chat) => chat.block.id === id)?.status;

  function workingChat() {
    createChat('c1', 'title');
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData('working') },
    ]);
  }

  it('message stores an assistant message and broadcasts the op', async () => {
    workingChat();
    const broadcast = vi.fn();
    const res = await post(createApi(store, broadcast), 'c1', {
      type: 'message',
      text: 'Here is the **draft**',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const [stored] = messagesOf('c1');
    expect(stored).toMatchObject({
      role: 'assistant',
      text: 'Here is the **draft**',
    });
    expect(broadcast).toHaveBeenCalledWith({
      type: 'ops',
      clientId: 'api',
      ops: [
        {
          type: 'add_chat_message',
          id: stored!.id,
          blockId: 'c1',
          role: 'assistant',
          text: 'Here is the **draft**',
        },
      ],
    });
    // the run goes on: the tool status is cleared, the status stays
    expect(broadcast).toHaveBeenCalledWith({
      type: 'chat',
      blockId: 'c1',
      activity: null,
    });
    expect(statusOf('c1')).toBe('working');
  });

  it('action broadcasts a chat message and stores nothing', async () => {
    workingChat();
    const broadcast = vi.fn();
    const res = await post(createApi(store, broadcast), 'c1', {
      type: 'action',
      text: 'bash `ls`',
    });
    expect(res.status).toBe(200);
    expect(broadcast).toHaveBeenCalledOnce();
    expect(broadcast).toHaveBeenCalledWith({
      type: 'chat',
      blockId: 'c1',
      activity: 'bash `ls`',
    });
    expect(messagesOf('c1')).toEqual([]);
    expect(statusOf('c1')).toBe('working');
  });

  it('done sets the status idle without storing a message', async () => {
    workingChat();
    const broadcast = vi.fn();
    const res = await post(createApi(store, broadcast), 'c1', {
      type: 'done',
    });
    expect(res.status).toBe(200);
    expect(statusOf('c1')).toBe('idle');
    expect(messagesOf('c1')).toEqual([]);
    expect(broadcast).toHaveBeenCalledWith({
      type: 'ops',
      clientId: 'api',
      ops: [{ type: 'update_data', id: 'c1', data: chatStatusData('idle') }],
    });
  });

  it('error stores its notice and sets the status idle', async () => {
    workingChat();
    const res = await post(createApi(store, vi.fn()), 'c1', {
      type: 'error',
      text: 'model overloaded',
    });
    expect(res.status).toBe(200);
    expect(messagesOf('c1')).toMatchObject([
      { role: 'error', text: 'model overloaded' },
    ]);
    expect(statusOf('c1')).toBe('idle');
  });

  it('stopped stores its notice and sets the status idle', async () => {
    workingChat();
    const broadcast = vi.fn();
    const res = await post(createApi(store, broadcast), 'c1', {
      type: 'stopped',
    });
    expect(res.status).toBe(200);
    expect(messagesOf('c1')).toMatchObject([{ role: 'stopped' }]);
    expect(statusOf('c1')).toBe('idle');
    expect(broadcast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'chat', activity: null }),
    );
  });

  it('404s for an unknown block and a non-chat block', async () => {
    const page = ensurePage(store, 'Home');
    applyOps(store, [
      {
        type: 'create_block',
        id: 't1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: 'plain',
      },
    ]);
    const broadcast = vi.fn();
    const api = createApi(store, broadcast);
    const message = { type: 'message', text: 'hi' };
    expect((await post(api, 'nope', message)).status).toBe(404);
    expect((await post(api, 't1', message)).status).toBe(404);
    expect((await post(api, 't1', { type: 'action', text: 'x' })).status).toBe(
      404,
    );
    expect(broadcast).not.toHaveBeenCalled();
    expect(
      store.sqlite.prepare('SELECT count(*) AS n FROM chat_messages').get(),
    ).toEqual({ n: 0 });
  });

  it('400s for an invalid body', async () => {
    createChat('c1');
    const api = createApi(store, vi.fn());
    expect((await post(api, 'c1', { type: 'nope' })).status).toBe(400);
    expect((await post(api, 'c1', { type: 'message' })).status).toBe(400);
    expect((await post(api, 'c1', { type: 'message', text: '' })).status).toBe(
      400,
    );
  });

  it('cuts an assistant message over 100,000 characters with …', async () => {
    createChat('c1');
    const res = await post(createApi(store, vi.fn()), 'c1', {
      type: 'message',
      text: 'x'.repeat(CHAT_MESSAGE_MAX + 50),
    });
    expect(res.status).toBe(200);
    const text = messagesOf('c1')[0]!.text;
    expect(text).toHaveLength(CHAT_MESSAGE_MAX);
    expect(text.endsWith('x…')).toBe(true);

    await post(createApi(store, vi.fn()), 'c1', {
      type: 'message',
      text: 'y'.repeat(CHAT_MESSAGE_MAX),
    });
    expect(messagesOf('c1')[1]!.text).toBe('y'.repeat(CHAT_MESSAGE_MAX));
  });
});

describe('agent API', () => {
  it("reports a chat block with kind 'chat' and withholds its data", () => {
    const page = createChat('c1', 'Senior backend role');
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData('working') },
      userMessage('m1', 'c1', 'secret question'),
    ]);
    const result = agentGetPage(store, { title: page.title });
    expect(result).toMatchObject({
      result: {
        blocks: [{ id: 'c1', kind: 'chat', text: 'Senior backend role' }],
      },
    });
    const serialized = JSON.stringify([result, agentGetBlock(store, 'c1')]);
    expect(serialized).not.toContain('working');
    expect(serialized).not.toContain('secret');
  });
});

describe('agent chat reads', () => {
  const get = async (path: string) => {
    const res = await createApi(store, vi.fn()).request(`/agent${path}`);
    return { status: res.status, body: await res.json() };
  };

  it('lists chats by last activity, cut to limit', async () => {
    let trips, home;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse('2026-07-01T10:00:00Z'));
      trips = createChat('summer', 'Summer plans', 'Trips');
      vi.setSystemTime(Date.parse('2026-11-28T09:00:00Z'));
      home = createChat('quiet');
      vi.setSystemTime(Date.parse('2026-11-29T13:05:09.500Z'));
      applyOps(store, [
        userMessage('m1', 'summer'),
        { type: 'update_data', id: 'summer', data: chatStatusData('working') },
      ]);
    } finally {
      vi.useRealTimers();
    }

    const all = await get('/chats');
    expect(all.status).toBe(200);
    expect(all.body).toEqual({
      chats: [
        {
          id: 'summer',
          title: 'Summer plans',
          page: { id: trips.id, title: 'Trips' },
          status: 'working',
          messageCount: 1,
          lastActivityAt: '2026-11-29T14:05:09+01:00',
        },
        {
          id: 'quiet',
          // untitled
          title: '',
          page: { id: home.id, title: 'Home' },
          status: 'idle',
          messageCount: 0,
          lastActivityAt: '2026-11-28T10:00:00+01:00',
        },
      ],
    });

    const one = await get('/chats?limit=1');
    expect(one.body).toMatchObject({ chats: [{ id: 'summer' }] });
    expect((one.body as { chats: unknown[] }).chats).toHaveLength(1);
    expect((await get('/chats?limit=many')).status).toBe(400);
  });

  it('caps the list at 200 chats', () => {
    for (let i = 0; i < 201; i++) createChat(`c${i}`);
    expect(agentChats(store, { limit: 500 }).chats).toHaveLength(200);
    expect(agentChats(store).chats).toHaveLength(50);
  });

  it('returns a transcript oldest first, with the ancestors outermost first', async () => {
    const page = ensurePage(store, 'Q1 hiring plan');
    applyOps(store, [
      {
        type: 'create_block',
        id: 'p1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: 'Hiring',
      },
      {
        type: 'create_block',
        id: 'p2',
        pageId: page.id,
        parentId: 'p1',
        orderKey: 'a0',
        text: 'Senior backend role',
      },
      {
        type: 'create_block',
        id: 'c1',
        pageId: page.id,
        parentId: 'p2',
        orderKey: 'a0',
        text: 'Job ad',
      },
      { type: 'set_kind', id: 'c1', kind: 'chat' },
    ]);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse('2026-07-01T10:00:00Z'));
      applyOps(store, [userMessage('m2', 'c1', 'draft the job ad')]);
      vi.setSystemTime(Date.parse('2026-07-01T10:00:30Z'));
      applyOps(store, [
        {
          type: 'add_chat_message',
          id: 'm1',
          blockId: 'c1',
          role: 'assistant',
          text: '**Senior backend engineer**',
        },
        {
          type: 'add_chat_message',
          id: 'm0',
          blockId: 'c1',
          role: 'stopped',
          text: 'Stopped',
        },
      ]);
    } finally {
      vi.useRealTimers();
    }

    const chat = await get('/chat/c1');
    expect(chat.status).toBe(200);
    expect(chat.body).toEqual({
      id: 'c1',
      title: 'Job ad',
      page: { id: page.id, title: 'Q1 hiring plan' },
      status: 'idle',
      messageCount: 3,
      lastActivityAt: '2026-07-01T12:00:30+02:00',
      ancestors: ['Hiring', 'Senior backend role'],
      messages: [
        {
          role: 'user',
          text: 'draft the job ad',
          at: '2026-07-01T12:00:00+02:00',
        },
        {
          role: 'assistant',
          text: '**Senior backend engineer**',
          at: '2026-07-01T12:00:30+02:00',
        },
        { role: 'stopped', text: 'Stopped', at: '2026-07-01T12:00:30+02:00' },
      ],
    });
  });

  it('gives an untitled chat without messages an empty transcript', () => {
    createChat('c1');
    expect(agentGetChat(store, 'c1')).toMatchObject({
      title: '',
      ancestors: [],
      messages: [],
      messageCount: 0,
    });
  });

  it('answers 404 for a missing block and a non-chat block', async () => {
    const page = ensurePage(store, 'Home');
    applyOps(store, [
      {
        type: 'create_block',
        id: 't1',
        pageId: page.id,
        parentId: null,
        orderKey: 'a0',
        text: 'plain',
      },
    ]);
    const missing = await get('/chat/nope');
    expect(missing.status).toBe(404);
    expect(JSON.stringify(missing.body)).toMatch(/not found/);
    const plain = await get('/chat/t1');
    expect(plain.status).toBe(404);
    expect(JSON.stringify(plain.body)).toMatch(/not a chat/);
  });

  it('reads a transcript in a fixed number of queries', () => {
    const countQueries = () => {
      const spy = vi.spyOn(store.sqlite, 'prepare');
      agentGetChat(store, 'c1');
      const count = spy.mock.calls.length;
      spy.mockRestore();
      return count;
    };
    createChat('c1');
    applyOps(store, [userMessage('m1', 'c1')]);
    const one = countQueries();
    applyOps(
      store,
      Array.from({ length: 5 }, (_, i) => userMessage(`n${i}`, 'c1')),
    );
    expect(one).toBeGreaterThan(0);
    expect(countQueries()).toBe(one);
  });

  it('documents both reads in openapi.json', async () => {
    const doc = (await get('/openapi.json')).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(doc.paths['/chats']?.get).toBeDefined();
    expect(doc.paths['/chat/{id}']?.get).toBeDefined();
  });
});
