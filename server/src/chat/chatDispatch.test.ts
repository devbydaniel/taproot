import type { RunAgentInput } from '@ag-ui/core';
import {
  CHAT_MESSAGE_MAX,
  chatStatusData,
  type ChatBroadcast,
  type Op,
  type ServerMessage,
} from '@taproot/shared';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../app.js';
import {
  createChatDispatch,
  loadAgentConfig,
  type ChatDispatch,
} from './chatDispatch.js';
import { getChatMessages, getChatStatus } from './chatQueries.js';
import { createStore, type Store } from '../core/db.js';
import { applyOps, ensurePage } from '../core/ops.js';

const TOKEN = 'test-token';

/** One run's stream, which the test writes to. */
class FakeStream {
  constructor(
    readonly input: RunAgentInput,
    private readonly res: ServerResponse,
  ) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    this.send({
      type: 'RUN_STARTED',
      threadId: input.threadId,
      runId: input.runId,
    });
  }

  /** the client closed the connection */
  get isClosed() {
    return this.res.destroyed;
  }

  send(...events: object[]) {
    for (const event of events)
      this.res.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  message(messageId: string, ...deltas: string[]) {
    this.send(
      { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' },
      ...deltas.map((delta) => ({
        type: 'TEXT_MESSAGE_CONTENT',
        messageId,
        delta,
      })),
      { type: 'TEXT_MESSAGE_END', messageId },
    );
  }

  finish(outcome?: object) {
    const { threadId, runId } = this.input;
    this.send({ type: 'RUN_FINISHED', threadId, runId, outcome });
    this.res.end();
  }

  /** the connection breaks mid-run */
  cut() {
    this.res.destroy();
  }
}

/**
 * A fake AG-UI agent. `runs` are the runs it was asked for; `extras` turns on
 * agentqueue's additions. Requests get the next scripted status, if any.
 */
async function startFakeAgent() {
  const agent = {
    url: '',
    runs: [] as FakeStream[],
    requests: [] as string[],
    extras: false,
    script: [] as number[],
    /** answers a request to attach to a run; null = 404 */
    onAttach: (() => null) as (res: ServerResponse) => FakeStream | null,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  const answer = (req: IncomingMessage, res: ServerResponse, body: string) => {
    const path = req.url ?? '';
    agent.requests.push(`${req.method} ${path}`);
    if (req.headers.authorization !== `Bearer ${TOKEN}`)
      return res.writeHead(401).end();
    const status = agent.script.shift();
    if (status !== undefined) return res.writeHead(status).end();
    if (path === '/agent')
      return agent.runs.push(
        new FakeStream(JSON.parse(body) as RunAgentInput, res),
      );
    if (!agent.extras) return res.writeHead(404).end();
    if (path === '/agent/capabilities')
      return res.end(
        JSON.stringify({ custom: { threadControl: { steer: true } } }),
      );
    if (path.endsWith('/stop')) return res.end('{}');
    return agent.onAttach(res) ?? res.writeHead(404).end();
  };
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => answer(req, res, body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  agent.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/agent`;
  return agent;
}

let store: Store;
let agent: Awaited<ReturnType<typeof startFakeAgent>>;
let broadcast: ReturnType<typeof vi.fn<(message: ServerMessage) => void>>;
let chat: ChatDispatch;
let api: ReturnType<typeof createApi>;

/**
 * The dispatcher under test. Once per store: a dispatcher delivers every user
 * message its store commits.
 */
function setup({ token = TOKEN, off = false } = {}) {
  chat = createChatDispatch(store, off ? null : { url: agent.url, token }, {
    broadcast,
    startRetryDelaysMs: [1, 1, 1],
    attachRetryDelaysMs: [1, 1, 1],
  });
  api = createApi(store, broadcast, null, chat);
}

beforeEach(async () => {
  store = createStore(':memory:');
  agent = await startFakeAgent();
  broadcast = vi.fn();
  // failed runs are logged
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await agent.close();
  await chat.settled();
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

/** Send a user message the way a browser tab does. */
async function say(id: string, text = 'hello') {
  const res = await api.request('/ops', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      clientId: 'tab',
      ops: [
        { type: 'add_chat_message', id, blockId: 'c1', role: 'user', text },
      ],
    }),
  });
  expect(res.status).toBe(200);
}

const post = (path: string) => api.request(path, { method: 'POST' });

/** The nth run the agent got, once it is there. */
async function runAt(index: number): Promise<FakeStream> {
  await vi.waitFor(() => expect(agent.runs[index]).toBeDefined());
  return agent.runs[index]!;
}

/** The chat as [role, text] pairs. */
const transcript = () =>
  (getChatMessages(store, 'c1')?.messages ?? []).map(({ role, text }) => [
    role,
    text,
  ]);
const status = () => getChatStatus(store, 'c1');
const live = () =>
  broadcast.mock.calls
    .map(([message]) => message)
    .filter((message): message is ChatBroadcast => message.type === 'chat');
/** The messages of a run's input as [role, content] pairs. */
const sent = (run: FakeStream) =>
  run.input.messages.map((message) => [
    message.role,
    'content' in message ? message.content : null,
  ]);

describe('a run', () => {
  it('gets the message and where the chat sits', async () => {
    setup();
    const page = createNestedChat();
    await say('m1', 'draft the job ad');
    const { input } = await runAt(0);
    expect(input).toMatchObject({
      threadId: 'c1',
      protocolVersion: '1.0',
      messages: [{ id: 'm1', role: 'user', content: 'draft the job ad' }],
      tools: [],
    });
    expect(input.context.map(({ value }) => value)).toEqual([
      `Q1 (page id ${page.id})`,
      '- Q1 hiring plan\n  - Senior backend role',
      'c1',
    ]);
  });

  it('gets the current place of a chat that was moved', async () => {
    setup();
    createNestedChat();
    await say('m1');
    (await runAt(0)).finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    applyOps(store, [
      { type: 'move_block', id: 'c1', parentId: null, orderKey: 'a1' },
    ]);
    await say('m2');
    expect((await runAt(1)).input.context[1]?.value).toContain('top level');
  });

  it('stores finished messages, shows the one being written, ends idle', async () => {
    setup();
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    expect(status()).toBe('working');
    run.send(
      { type: 'TEXT_MESSAGE_START', messageId: 'a', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'Let me ' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'look.' },
    );
    await vi.waitFor(() =>
      expect(live().at(-1)?.draft?.text).toBe('Let me look.'),
    );
    expect(transcript()).toEqual([['user', 'hello']]);
    const draftId = live().at(-1)!.draft!.id;
    run.send({ type: 'TEXT_MESSAGE_END', messageId: 'a' });
    await vi.waitFor(() => expect(live().at(-1)?.draft).toBeNull());
    // the draft and the stored message are the same one to the client
    expect(getChatMessages(store, 'c1')?.messages[1]).toMatchObject({
      id: draftId,
      text: 'Let me look.',
    });

    run.send(
      { type: 'TOOL_CALL_START', toolCallId: 't', toolCallName: 'bash' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 't', delta: '{"command":' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 't', delta: '"ls"}' },
      { type: 'TOOL_CALL_END', toolCallId: 't' },
    );
    await vi.waitFor(() => expect(live().at(-1)?.activity).toBe('bash `ls`'));
    run.message('b', 'Done.');
    run.finish({ type: 'success' });
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript()).toEqual([
      ['user', 'hello'],
      ['assistant', 'Let me look.'],
      ['assistant', 'Done.'],
    ]);
    expect(live().at(-1)).toMatchObject({ activity: null, draft: null });
  });

  it('understands chunks, snapshots and ids that repeat in every run', async () => {
    setup();
    createNestedChat();
    await say('m1', 'one');
    const first = await runAt(0);
    first.send(
      { type: 'TEXT_MESSAGE_CHUNK', messageId: '1', delta: 'Hel' },
      { type: 'TEXT_MESSAGE_CHUNK', delta: 'lo.' },
      { type: 'STATE_SNAPSHOT', snapshot: {} },
      {
        type: 'MESSAGES_SNAPSHOT',
        messages: [
          { id: 'm1', role: 'user', content: 'one' },
          { id: '1', role: 'assistant', content: 'Hello.' },
          { id: '2', role: 'assistant', content: 'More.' },
        ],
      },
    );
    first.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    await say('m2', 'two');
    const second = await runAt(1);
    second.message('1', 'Again.');
    second.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript()).toEqual([
      ['user', 'one'],
      ['assistant', 'Hello.'],
      ['assistant', 'More.'],
      ['user', 'two'],
      ['assistant', 'Again.'],
    ]);
    expect(sent(second)).toEqual([
      ['user', 'one'],
      ['assistant', 'Hello.'],
      ['assistant', 'More.'],
      ['user', 'two'],
    ]);
  });

  it('stores what failed, and what was written before', async () => {
    setup();
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    run.send(
      { type: 'TEXT_MESSAGE_START', messageId: 'a', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'Half' },
      { type: 'RUN_ERROR', message: 'model overloaded' },
    );
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript().slice(1)).toEqual([
      ['assistant', 'Half'],
      ['error', 'model overloaded'],
    ]);
  });

  it('cuts a message that is too long to store', async () => {
    setup();
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    run.message('a', 'x'.repeat(CHAT_MESSAGE_MAX + 10));
    run.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    const text = transcript()[1]?.[1];
    expect(text).toHaveLength(CHAT_MESSAGE_MAX);
    expect(text?.endsWith('…')).toBe(true);
  });

  it('says when the agent stopped by itself or wants a decision', async () => {
    setup();
    createNestedChat();
    await say('m1');
    (await runAt(0)).finish({ type: 'cancelled' });
    await vi.waitFor(() => expect(transcript().at(-1)?.[0]).toBe('stopped'));
    await say('m2');
    (await runAt(1)).finish({
      type: 'interrupt',
      interrupts: [{ id: 'i', reason: 'confirmation', message: 'Delete it?' }],
    });
    await vi.waitFor(() =>
      expect(transcript().at(-1)?.[1]).toContain('Delete it?'),
    );
    expect(status()).toBe('idle');
  });

  it('starts none for a replayed op or a deleted chat', async () => {
    setup();
    createNestedChat();
    await say('m1');
    await say('m1');
    (await runAt(0)).finish();
    await chat.settled();
    applyOps(store, [{ type: 'delete_block', id: 'c1' }]);
    await say('m2');
    await chat.settled();
    expect(agent.runs).toHaveLength(1);
  });
});

describe('a message sent while the agent works', () => {
  it('waits for the run to end with a plain AG-UI agent', async () => {
    setup();
    createNestedChat();
    await say('m1', 'one');
    const first = await runAt(0);
    await say('m2', 'two');
    await say('m3', 'three');
    first.message('a', 'First.');
    await vi.waitFor(() => expect(transcript()).toHaveLength(4));
    expect(agent.runs).toHaveLength(1);
    first.finish();
    const second = await runAt(1);
    // in the order of the conversation, and without the one still waiting
    expect(sent(second)).toEqual([
      ['user', 'one'],
      ['assistant', 'First.'],
      ['user', 'two'],
    ]);
    second.finish();
    expect(sent(await runAt(2)).at(-1)).toEqual(['user', 'three']);
    (await runAt(2)).finish();
  });

  it('goes out at once when the agent can take it', async () => {
    setup();
    agent.extras = true;
    createNestedChat();
    await say('m1', 'one');
    const first = await runAt(0);
    await say('m2', 'two');
    const second = await runAt(1);
    // the agent read it: the first run ends, the answer goes on in the second
    first.message('a', 'Working on one.');
    first.finish({ type: 'cancelled' });
    second.message('b', 'Both done.');
    second.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript()).toEqual([
      ['user', 'one'],
      ['user', 'two'],
      ['assistant', 'Working on one.'],
      ['assistant', 'Both done.'],
    ]);
  });
});

describe('stop', () => {
  it('keeps what was written, closes the connection and tells the agent', async () => {
    setup();
    agent.extras = true;
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    run.send(
      { type: 'TEXT_MESSAGE_START', messageId: 'a', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'a', delta: 'Half a' },
    );
    await vi.waitFor(() => expect(live().at(-1)?.draft?.text).toBe('Half a'));
    expect((await post('/chats/c1/stop')).status).toBe(200);
    expect(status()).toBe('idle');
    await chat.settled();
    expect(transcript().slice(1)).toEqual([
      ['assistant', 'Half a'],
      ['stopped', 'Stopped'],
    ]);
    expect(live().at(-1)).toMatchObject({ activity: null, draft: null });
    await vi.waitFor(() => expect(run.isClosed).toBe(true));
    expect(agent.requests.at(-1)).toBe('POST /agent/threads/c1/stop');
  });

  it('needs nothing but the closed connection from other agents', async () => {
    setup();
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    await post('/chats/c1/stop');
    await chat.settled();
    await vi.waitFor(() => expect(run.isClosed).toBe(true));
    expect(transcript().at(-1)).toEqual(['stopped', 'Stopped']);
  });

  it('drops waiting messages, and reaches the agent before the next one', async () => {
    setup();
    createNestedChat();
    await say('m1');
    await runAt(0);
    await say('m2', 'never sent');
    agent.extras = true;
    await post('/chats/c1/stop');
    await say('m3', 'next');
    const next = await runAt(1);
    expect(sent(next).at(-1)).toEqual(['user', 'next']);
    expect(agent.requests.slice(-2)).toEqual([
      'POST /agent/threads/c1/stop',
      'POST /agent',
    ]);
    next.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
  });

  it('warns when the agent could not be told', async () => {
    setup();
    agent.extras = true;
    createNestedChat();
    await say('m1');
    await runAt(0);
    agent.script = [503, 503, 503, 503];
    await post('/chats/c1/stop');
    await chat.settled();
    expect(transcript().at(-1)?.[1]).toMatch(/may still be working: .*503/);
    expect(status()).toBe('idle');
  });

  it('404s for a missing or non-chat block', async () => {
    setup();
    createNestedChat();
    expect((await post('/chats/nope/stop')).status).toBe(404);
    expect((await post('/chats/p1/stop')).status).toBe(404);
  });
});

describe('a broken connection', () => {
  it('is picked up again without storing anything twice', async () => {
    setup();
    agent.extras = true;
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    run.message('a', 'First.');
    await vi.waitFor(() => expect(transcript()).toHaveLength(2));
    agent.onAttach = (res) => {
      const again = new FakeStream(run.input, res);
      again.message('a', 'First.');
      again.message('b', 'Second.');
      again.finish();
      return again;
    };
    run.cut();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript().slice(1)).toEqual([
      ['assistant', 'First.'],
      ['assistant', 'Second.'],
    ]);
    expect(agent.requests.at(-1)).toBe(
      `GET /agent/threads/c1/runs/${run.input.runId}`,
    );
    expect(agent.runs).toHaveLength(1);
  });

  it('ends the run when it cannot be picked up, and offers Retry', async () => {
    setup();
    createNestedChat();
    await say('m1', 'the question');
    (await runAt(0)).cut();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript().at(-1)).toEqual([
      'error',
      'The connection to the assistant was lost: the run can’t be picked up again',
    ]);
    expect((await post('/chats/c1/retry')).status).toBe(200);
    const again = await runAt(1);
    expect(sent(again)).toEqual([['user', 'the question']]);
    again.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
  });

  it('gives up when it keeps breaking', async () => {
    setup();
    agent.extras = true;
    createNestedChat();
    await say('m1');
    const run = await runAt(0);
    agent.onAttach = (res) => {
      const again = new FakeStream(run.input, res);
      setTimeout(() => again.cut(), 1);
      return again;
    };
    run.cut();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript().at(-1)?.[1]).toContain('keeps breaking');
  });
});

describe('a restart of Taproot', () => {
  it('picks up the run that was working', async () => {
    createNestedChat();
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData(['r1']) },
    ]);
    agent.extras = true;
    agent.onAttach = (res) => {
      const run = new FakeStream(
        { threadId: 'c1', runId: 'r1' } as RunAgentInput,
        res,
      );
      run.message('a', 'Finished meanwhile.');
      run.finish();
      return run;
    };
    setup();
    chat.resume();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript()).toEqual([['assistant', 'Finished meanwhile.']]);
  });

  it('stores the id of the run it would pick up', async () => {
    setup();
    createNestedChat();
    await say('m1');
    const { input } = await runAt(0);
    expect(broadcast).toHaveBeenCalledWith({
      type: 'ops',
      clientId: 'api',
      ops: [
        {
          type: 'update_data',
          id: 'c1',
          data: chatStatusData([input.runId]),
        },
      ],
    });
  });

  it('frees a chat left working by a version without run ids', async () => {
    createNestedChat();
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: '{"status":"working"}' },
    ]);
    setup();
    chat.resume();
    await chat.settled();
    expect(status()).toBe('idle');
    expect(transcript().at(-1)?.[1]).toContain('Taproot was restarted');
  });
});

describe('delivery', () => {
  it('tries again after a server error', async () => {
    setup();
    createNestedChat();
    agent.script = [503, 502];
    await say('m1');
    (await runAt(0)).finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect(transcript()).toEqual([['user', 'hello']]);
  });

  it('gives up with a notice, and Retry sends the message again', async () => {
    setup();
    createNestedChat();
    agent.script = [503, 503, 503, 503];
    await say('m1', 'draft the job ad');
    await chat.settled();
    expect(transcript().at(-1)).toEqual([
      'error',
      'Not delivered to the assistant: the agent answered 503 Service Unavailable',
    ]);
    expect(status()).toBe('idle');

    expect((await post('/chats/c1/retry')).status).toBe(200);
    expect((await post('/chats/c1/retry')).status).toBe(409);
    const run = await runAt(0);
    expect((await post('/chats/c1/retry')).status).toBe(409);
    expect(sent(run)).toEqual([['user', 'draft the job ad']]);
    run.finish();
    await vi.waitFor(() => expect(status()).toBe('idle'));
    expect((await post('/chats/c1/retry')).status).toBe(200);
    (await runAt(1)).finish();
  });

  it('does not repeat a refused request', async () => {
    setup({ token: 'wrong' });
    createNestedChat();
    await say('m1');
    await chat.settled();
    expect(agent.requests).toEqual(['POST /agent']);
    expect(transcript().at(-1)?.[1]).toContain('401 Unauthorized');
  });

  it('names what is wrong with the network', async () => {
    setup();
    createNestedChat();
    await agent.close();
    await say('m1');
    await chat.settled();
    expect(transcript().at(-1)?.[1]).toMatch(
      /^Not delivered to the assistant: fetch failed: .*ECONNREFUSED/,
    );
    agent = await startFakeAgent(); // for afterEach
  });

  it('refuses a retry when nothing failed', async () => {
    setup();
    createNestedChat();
    expect((await post('/chats/c1/retry')).status).toBe(409);
    expect((await post('/chats/nope/retry')).status).toBe(404);
  });
});

describe('configuration', () => {
  it('reads the URL and the optional token', () => {
    expect(
      loadAgentConfig({
        TAPROOT_AGENT_URL: ' http://agentqueue:3000/ag-ui/assistant ',
        TAPROOT_AGENT_TOKEN: 's3cret\n',
      }),
    ).toEqual({
      url: 'http://agentqueue:3000/ag-ui/assistant',
      token: 's3cret',
    });
    expect(
      loadAgentConfig({ TAPROOT_AGENT_URL: 'https://agent.example' })?.token,
    ).toBeNull();
  });

  it('is off without a URL, warning about mistakes and old settings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setup({ off: true });
    expect(loadAgentConfig({})).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(loadAgentConfig({ TAPROOT_AGENT_URL: 'agent:3000' })).toBeNull();
    expect(
      loadAgentConfig({ TAPROOT_AGENTQUEUE_URL: 'http://aq:3000' }),
    ).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.lastCall?.[0]).toContain('TAPROOT_AGENT_URL');
  });

  it('sends nothing when off, and stop still frees a stuck chat', async () => {
    setup({ off: true });
    createNestedChat();
    applyOps(store, [
      { type: 'update_data', id: 'c1', data: chatStatusData(['r1']) },
    ]);
    await say('m1');
    expect(await (await api.request('/chats/config')).json()).toEqual({
      configured: false,
    });
    expect((await post('/chats/c1/retry')).status).toBe(503);
    expect((await post('/chats/c1/stop')).status).toBe(200);
    expect(status()).toBe('idle');
    expect(agent.requests).toEqual([]);
  });
});
