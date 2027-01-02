import {
  capChatMessage,
  chatStatusData,
  connectionLostNotice,
  isChatPrompt,
  isRetryableNotice,
  notDeliveredNotice,
  type ChatConfigStatus,
  type ChatDraft,
  type Op,
  type ServerMessage,
} from '@taproot/shared';
import { nanoid } from 'nanoid';
import {
  AgentHttpError,
  createAgUiClient,
  type AgentConfig,
  type AgUiClient,
} from './agUiClient.js';
import { readRun, type EventStream, type RunEnd } from './runReader.js';
import { chatContextEntries, chatHistory } from './chatContext.js';
import {
  conflict,
  notConfigured,
  notFound,
  type ChatRequestResult,
} from './chatRequests.js';
import {
  getChatContext,
  getChatMessages,
  getChatStatus,
  listWorkingChats,
} from './chatQueries.js';
import { onChatPrompts, type NewChatPrompt } from './chatOps.js';
import type { Store } from '../core/db.js';
import { applyOps } from '../core/ops.js';

// Sends chat user messages and notes to the assistant and stores its answers.
// Each one is an AG-UI run, started after the op transaction committed (the
// onChatPrompts hook in chatOps.ts). Finished messages, notices and the
// chat's status are written through applyOps and broadcast like the agent
// API's writes; the message being written and the tool status are only
// broadcast (ChatBroadcast), never stored.

const AGENT_ENV_VARS = {
  url: 'TAPROOT_AGENT_URL',
  token: 'TAPROOT_AGENT_TOKEN',
} as const;

/**
 * The agent from the environment; null = chat off. Silent when it isn't set;
 * warns about a deployment mistake and about the settings up to 0.32.
 */
export function loadAgentConfig(
  env: Record<string, string | undefined>,
): AgentConfig | null {
  const url = env[AGENT_ENV_VARS.url]?.trim() ?? '';
  if (!url) {
    if (env.TAPROOT_AGENTQUEUE_URL?.trim())
      console.warn(
        `chat off: TAPROOT_AGENTQUEUE_URL is no longer used. Set ${AGENT_ENV_VARS.url} and ${AGENT_ENV_VARS.token}; see "Set up chats" in the README`,
      );
    return null;
  }
  if (!/^https?:$/.test(URL.canParse(url) ? new URL(url).protocol : '')) {
    console.warn(`chat off: ${AGENT_ENV_VARS.url} is not an http(s) URL`);
    return null;
  }
  return { url, token: env[AGENT_ENV_VARS.token]?.trim() || null };
}

/** waits before starting a run is tried again: network errors, 5xx */
const START_RETRY_DELAYS_MS = [1_000, 4_000, 10_000];
/** waits before attaching to a run again; long enough for a restart */
const ATTACH_RETRY_DELAYS_MS = [1_000, 4_000, 10_000, 30_000];
/** a connection that held this long doesn't count as another failure */
const STABLE_CONNECTION_MS = 30_000;
/** drafts are sent whole, so not for every word */
const DRAFT_INTERVAL_MS = 100;
const MAX_REASON_LENGTH = 300;

function errorReason(error: unknown): string {
  if (error instanceof Error) {
    // fetch wraps network failures: the cause names the actual problem
    const cause =
      error.cause instanceof Error ? `: ${error.cause.message}` : '';
    return `${error.message}${cause}`.slice(0, MAX_REASON_LENGTH);
  }
  return String(error);
}

/** Whether trying again may help: no answer at all, or a server error. */
const isTemporary = (error: unknown) =>
  !(error instanceof AgentHttpError) || error.status >= 500;

interface DispatchDeps {
  broadcast: (message: ServerMessage) => void;
  fetch?: typeof fetch;
  /** waits before each retry; tests shorten them */
  startRetryDelaysMs?: readonly number[];
  attachRetryDelaysMs?: readonly number[];
}

/** One run of the assistant, from its request to its end. */
interface ActiveRun {
  id: string;
  /** aborted when the user stops the chat */
  abort: AbortController;
  /** the agent took the message, or the run ended without that */
  accepted: Promise<void>;
  markAccepted: () => void;
  ended: Promise<void>;
  draft: ChatDraft | null;
}

/** What goes on in one chat. */
interface ActiveChat {
  runs: ActiveRun[];
  /** messages and stops reach the agent one after the other */
  queue: Promise<void>;
  /** counted up by a stop: what was queued before it is dropped */
  stops: number;
  /** the tool status shown while no message is being written */
  activity: string | null;
  draftTimer: ReturnType<typeof setTimeout> | null;
}

/** how a run ended for the chat, beyond the ends of a stream */
type ChatRunEnd =
  | Exclude<RunEnd, { type: 'truncated' }>
  | { type: 'notDelivered'; reason: string }
  | { type: 'lost'; reason: string };

export type ChatDispatch = ReturnType<typeof createChatDispatch>;

/**
 * The chat dispatcher; with a null config chat is off: nothing is sent, and
 * stop resets a chat locally so it can't stay stuck in `working`.
 */
export function createChatDispatch(
  store: Store,
  config: AgentConfig | null,
  deps: DispatchDeps,
) {
  const startRetryDelays = deps.startRetryDelaysMs ?? START_RETRY_DELAYS_MS;
  const attachRetryDelays = deps.attachRetryDelaysMs ?? ATTACH_RETRY_DELAYS_MS;
  const chats = new Map<string, ActiveChat>();
  /** ids of user messages and notes queued or being delivered */
  const pendingMessages = new Set<string>();
  const running = new Set<Promise<void>>();

  function track(task: Promise<void>) {
    const settled = task
      .catch((error: unknown) => {
        console.error(`chat dispatch: ${errorReason(error)}`);
      })
      .finally(() => running.delete(settled));
    running.add(settled);
  }

  function chatOf(blockId: string): ActiveChat {
    let chat = chats.get(blockId);
    if (!chat) {
      chat = {
        runs: [],
        queue: Promise.resolve(),
        stops: 0,
        activity: null,
        draftTimer: null,
      };
      chats.set(blockId, chat);
    }
    return chat;
  }

  /** Add to the chat's queue, whether or not what came before it worked. */
  function enqueue(blockId: string, task: () => Promise<void>) {
    const chat = chatOf(blockId);
    const next = chat.queue.then(task, task);
    chat.queue = next;
    track(next);
  }

  /** Apply and broadcast ops for a chat, unless it was deleted meanwhile. */
  function write(blockId: string, ops: Op[]) {
    if (getChatStatus(store, blockId) === null) return;
    applyOps(store, ops);
    // fixed sentinel id, as for the agent API: every tab applies it
    deps.broadcast({ type: 'ops', clientId: 'api', ops });
  }

  const messageOp = (
    blockId: string,
    role: 'assistant' | 'error' | 'stopped',
    text: string,
    id: string = nanoid(),
  ): Op => ({
    type: 'add_chat_message',
    id,
    blockId,
    role,
    text: capChatMessage(text),
  });

  /** Working while a run is; its ids are stored to find it after a restart. */
  const statusOp = (blockId: string): Op => ({
    type: 'update_data',
    id: blockId,
    data: chatStatusData(chatOf(blockId).runs.map((run) => run.id)),
  });

  // --- what the chat shows while the assistant works ---

  function broadcastLive(blockId: string) {
    const chat = chatOf(blockId);
    if (chat.draftTimer) clearTimeout(chat.draftTimer);
    chat.draftTimer = null;
    deps.broadcast({
      type: 'chat',
      blockId,
      activity: chat.activity,
      draft: chat.runs.find((run) => run.draft)?.draft ?? null,
    });
  }

  function showDraft(blockId: string, run: ActiveRun, draft: ChatDraft) {
    const chat = chatOf(blockId);
    run.draft = draft;
    chat.activity = null;
    chat.draftTimer ??= setTimeout(
      () => broadcastLive(blockId),
      DRAFT_INTERVAL_MS,
    );
  }

  /** Store the message a run was writing when it was cut off. */
  function takeDraft(blockId: string, run: ActiveRun): Op[] {
    const { draft } = run;
    run.draft = null;
    return draft ? [messageOp(blockId, 'assistant', draft.text, draft.id)] : [];
  }

  // --- a run ---

  function createRun(id: string = nanoid()): ActiveRun {
    let markAccepted = () => {};
    const accepted = new Promise<void>((resolve) => (markAccepted = resolve));
    return {
      id,
      abort: new AbortController(),
      accepted,
      markAccepted,
      ended: Promise.resolve(),
      draft: null,
    };
  }

  /** `sleep` that a stop cuts short. */
  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done);
    });

  /** Try until it works, the error is final, or the delays run out. */
  async function withRetries<T>(
    delays: readonly number[],
    signal: AbortSignal,
    attempt: () => Promise<T>,
  ): Promise<T> {
    for (const delay of delays) {
      try {
        return await attempt();
      } catch (error) {
        if (signal.aborted || !isTemporary(error)) throw error;
      }
      await wait(delay, signal);
    }
    return attempt();
  }

  /**
   * Read the run from `open` to its end. When the connection breaks, attach
   * again: the agent replays the run, and messages that are already stored
   * are skipped by their id.
   */
  async function follow(
    client: AgUiClient,
    blockId: string,
    run: ActiveRun,
    open: () => Promise<EventStream>,
  ): Promise<RunEnd> {
    // ids are only unique within the agent's thread, or not even there
    const idOf = (messageId: string) => `${run.id}:${messageId}`;
    // events that arrived before a stop closed the connection come after it
    const unlessStopped =
      <A extends unknown[]>(handle: (...args: A) => void) =>
      (...args: A) => {
        if (!run.abort.signal.aborted) handle(...args);
      };
    let failures = 0;
    for (;;) {
      const body = await open();
      run.markAccepted();
      const openedAt = Date.now();
      const stored = new Set(
        getChatMessages(store, blockId)?.messages.map(({ id }) => id),
      );
      const end = await readRun(
        body,
        run.id,
        {
          onDraft: unlessStopped((messageId, text) => {
            const id = idOf(messageId);
            if (!stored.has(id))
              showDraft(blockId, run, { id, text: capChatMessage(text) });
          }),
          onMessage: unlessStopped((messageId, text) => {
            const id = idOf(messageId);
            run.draft = null;
            if (stored.has(id)) return;
            write(blockId, [messageOp(blockId, 'assistant', text, id)]);
            chatOf(blockId).activity = null;
            broadcastLive(blockId);
          }),
          onToolCall: unlessStopped((status) => {
            chatOf(blockId).activity = status;
            broadcastLive(blockId);
          }),
        },
        (messageId) => stored.has(messageId) || stored.has(idOf(messageId)),
      );
      if (end.type !== 'truncated') return end;
      if (Date.now() - openedAt >= STABLE_CONNECTION_MS) failures = 0;
      const delay = attachRetryDelays[failures++];
      if (delay === undefined) return end;
      await wait(delay, run.abort.signal);
      // a stop closed the connection: opening another one throws
      open = () => attach(client, blockId, run);
    }
  }

  const attach = (client: AgUiClient, blockId: string, run: ActiveRun) =>
    withRetries(attachRetryDelays, run.abort.signal, () =>
      client.attach(blockId, run.id, run.abort.signal),
    );

  /** Run it to its end and record how it ended. */
  async function complete(
    blockId: string,
    run: ActiveRun,
    follow: () => Promise<RunEnd>,
    /** whether the agent may have the message although the run broke off */
    started: () => boolean,
  ) {
    let end: ChatRunEnd;
    try {
      const streamEnd = await follow();
      end =
        streamEnd.type === 'truncated'
          ? { type: 'lost', reason: 'the connection keeps breaking' }
          : streamEnd;
    } catch (error) {
      end = !started()
        ? { type: 'notDelivered', reason: errorReason(error) }
        : {
            type: 'lost',
            // the agent forgot the run (a restart), or can't attach to one
            reason: isTemporary(error)
              ? errorReason(error)
              : 'the run can’t be picked up again',
          };
    }
    run.markAccepted();
    const chat = chatOf(blockId);
    // the user stopped it: the stop already wrote the outcome
    if (run.abort.signal.aborted) return;
    chat.runs = chat.runs.filter((other) => other !== run);
    chat.activity = null;
    write(blockId, [
      ...takeDraft(blockId, run),
      ...noticeOps(blockId, end, chat),
      statusOp(blockId),
    ]);
    broadcastLive(blockId);
  }

  function noticeOps(blockId: string, end: ChatRunEnd, chat: ActiveChat): Op[] {
    const error = (text: string) => {
      console.error(`chat ${blockId}: ${text}`);
      return [messageOp(blockId, 'error', text)];
    };
    switch (end.type) {
      case 'success':
        return [];
      case 'cancelled':
        // cancelled because a later message took over: nothing was stopped
        return chat.runs.length > 0
          ? []
          : [messageOp(blockId, 'stopped', 'Stopped')];
      case 'interrupt':
        return error(
          `The agent asks for a decision that chats here can’t give: ${end.message}`,
        );
      case 'error':
        return error(end.message.trim() || 'The run failed');
      case 'notDelivered':
        return error(notDeliveredNotice(end.reason));
      case 'lost':
        return error(connectionLostNotice(end.reason));
    }
  }

  /**
   * Start a run for the message. Returns once the agent took it, so that the
   * chat's next message comes after it.
   */
  async function deliver(client: AgUiClient, message: NewChatPrompt) {
    const { blockId } = message;
    const chat = chatOf(blockId);
    const { stops } = chat;
    if (chat.runs.length > 0 && !(await client.canSteer()))
      await Promise.all(chat.runs.map((run) => run.ended));
    const context = getChatContext(store, blockId);
    // stopped, or deleted, before it was its turn
    if (chat.stops !== stops || !context) return;

    const run = createRun();
    chat.runs.push(run);
    // working before the request goes out, and findable after a restart
    write(blockId, [statusOp(blockId)]);
    const request = {
      threadId: blockId,
      runId: run.id,
      messages: chatHistory(
        getChatMessages(store, blockId)?.messages ?? [],
        message.id,
        pendingMessages,
      ),
      context: chatContextEntries(context, blockId),
    };
    let isStarted = false;
    run.ended = complete(
      blockId,
      run,
      () =>
        follow(client, blockId, run, async () => {
          const body = await withRetries(
            startRetryDelays,
            run.abort.signal,
            () => client.run(request, run.abort.signal),
          );
          isStarted = true;
          return body;
        }),
      () => isStarted,
    );
    track(run.ended);
    await run.accepted;
  }

  function send(client: AgUiClient, message: NewChatPrompt) {
    pendingMessages.add(message.id);
    const { stops } = chatOf(message.blockId);
    enqueue(message.blockId, async () => {
      try {
        if (chatOf(message.blockId).stops === stops)
          await deliver(client, message);
      } finally {
        pendingMessages.delete(message.id);
      }
    });
  }

  const client = config && createAgUiClient(config, deps.fetch ?? fetch);

  if (client) {
    onChatPrompts(store, (messages) => {
      for (const message of messages) send(client, message);
    });
  }

  /** Have the agent stop too; closing the connection may not be enough. */
  async function stopAgent(client: AgUiClient, blockId: string) {
    try {
      await withRetries(startRetryDelays, new AbortController().signal, () =>
        client.stop(blockId),
      );
    } catch (error) {
      // an agent without this call; for it, the closed connection is the stop
      if (
        error instanceof AgentHttpError &&
        [400, 404, 405, 501].includes(error.status)
      )
        return;
      const reason = errorReason(error);
      console.error(`chat ${blockId}: stop not delivered: ${reason}`);
      write(blockId, [
        messageOp(
          blockId,
          'error',
          `Stop not delivered to the assistant, it may still be working: ${reason}`,
        ),
      ]);
    }
  }

  return {
    status: { configured: config !== null } satisfies ChatConfigStatus,

    /** End the chat's runs. What was written so far stays. */
    stop(blockId: string): ChatRequestResult {
      if (getChatStatus(store, blockId) === null) return notFound(blockId);
      const chat = chatOf(blockId);
      const { runs } = chat;
      chat.stops += 1;
      chat.runs = [];
      chat.activity = null;
      for (const run of runs) run.abort.abort();
      write(blockId, [
        ...runs.flatMap((run) => takeDraft(blockId, run)),
        messageOp(blockId, 'stopped', 'Stopped'),
        statusOp(blockId),
      ]);
      broadcastLive(blockId);
      // queued, so that it can't hit the run of the user's next message
      if (client) enqueue(blockId, () => stopAgent(client, blockId));
      return { ok: true };
    },

    /**
     * Send the latest user message or note again after a failed delivery, without
     * storing a new message. Only while the chat's last message is the
     * notice about it and nothing is running, so a double click can't start
     * a second run.
     */
    retry(blockId: string): ChatRequestResult {
      const status = getChatStatus(store, blockId);
      if (status === null) return notFound(blockId);
      if (!client) return notConfigured;
      const { messages } = getChatMessages(store, blockId)!;
      const last = messages.at(-1);
      const latest = messages.filter(isChatPrompt).at(-1);
      if (!last || !isRetryableNotice(last) || !latest) {
        return conflict('nothing to retry: the last delivery did not fail');
      }
      if (status === 'working' || pendingMessages.has(latest.id)) {
        return conflict('the message is already being delivered');
      }
      send(client, latest);
      return { ok: true };
    },

    /**
     * Whether a note may be added to the chat to wake it. Not while the
     * assistant works there or is about to: the note would end up in that
     * run, and a run could keep waking its own chat.
     */
    checkWake(blockId: string): ChatRequestResult {
      const status = getChatStatus(store, blockId);
      if (status === null) return notFound(blockId);
      if (!client) return notConfigured;
      const isDelivering = getChatMessages(store, blockId)!.messages.some(
        ({ id }) => pendingMessages.has(id),
      );
      return status === 'working' || isDelivering
        ? conflict('the assistant is working in this chat — try again later')
        : { ok: true };
    },

    /**
     * Pick up the runs that were working when the server stopped: the agent
     * kept going. Call once at startup.
     */
    resume() {
      if (!client) return;
      for (const { blockId, runIds } of listWorkingChats(store)) {
        const chat = chatOf(blockId);
        if (runIds.length === 0) {
          write(blockId, [
            messageOp(
              blockId,
              'error',
              connectionLostNotice('Taproot was restarted'),
            ),
            statusOp(blockId),
          ]);
        }
        for (const run of runIds.map(createRun)) {
          chat.runs.push(run);
          run.ended = complete(
            blockId,
            run,
            () =>
              follow(client, blockId, run, () => attach(client, blockId, run)),
            () => true,
          );
          track(run.ended);
        }
      }
    },

    /** Resolves once every delivery, run and stop has finished. */
    async settled(): Promise<void> {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}
