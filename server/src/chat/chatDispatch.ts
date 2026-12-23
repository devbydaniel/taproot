import {
  chatStatusData,
  isNotDeliveredNotice,
  notDeliveredNotice,
  type ChatConfigStatus,
  type Op,
  type ServerMessage,
} from '@taproot/shared';
import { nanoid } from 'nanoid';
import { createHmac } from 'node:crypto';
import {
  firstUserMessageId,
  getChatContext,
  getChatMessages,
  getChatStatus,
} from './chatQueries.js';
import { onUserMessages, type NewUserMessage } from './chatOps.js';
import type { Store } from '../core/db.js';
import { applyOps } from '../core/ops.js';

// Delivers chat user messages to the assistant: a signed webhook to
// agentqueue's taproot trigger, sent after the op transaction committed (the
// onUserMessages hook in chatOps.ts). agentqueue reports back through
// POST /api/agent/chats/:chatId/activities (agentChatActivity). Everything
// this module writes — the working status, not-delivered notices — goes
// through applyOps and is broadcast like the agent API's writes.

const CHAT_ENV_VARS = {
  url: 'TAPROOT_AGENTQUEUE_URL',
  signingSecret: 'TAPROOT_AGENTQUEUE_SIGNING_SECRET',
  trigger: 'TAPROOT_AGENTQUEUE_TRIGGER',
} as const;

export interface ChatDispatchConfig {
  /** agentqueue's base URL, e.g. http://agentqueue:3000 */
  url: string;
  signingSecret: string;
  /** the taproot trigger's name in agentqueue */
  trigger: string;
}

/**
 * Dispatch config from the environment; null = chat off. Silent when neither
 * the URL nor the secret is set; warns when only one is, or the URL is
 * unusable, since that is a deployment mistake.
 */
export function loadChatDispatchConfig(
  env: Record<string, string | undefined>,
): ChatDispatchConfig | null {
  const read = (name: string) => env[name]?.trim() ?? '';
  const url = read(CHAT_ENV_VARS.url);
  const signingSecret = read(CHAT_ENV_VARS.signingSecret);
  if (!url && !signingSecret) return null;
  if (!url || !signingSecret) {
    const missing = url ? CHAT_ENV_VARS.signingSecret : CHAT_ENV_VARS.url;
    console.warn(`chat off: ${missing} not set`);
    return null;
  }
  if (!URL.canParse(url)) {
    console.warn(`chat off: ${CHAT_ENV_VARS.url} is not a URL`);
    return null;
  }
  return {
    url,
    signingSecret,
    trigger: read(CHAT_ENV_VARS.trigger) || 'taproot',
  };
}

/**
 * Waits before each retry. A delivery is retried on network errors and 5xx
 * (not on 4xx) three times, about 15 s in all — long enough for agentqueue's
 * pod to restart.
 */
const RETRY_DELAYS_MS = [1_000, 4_000, 10_000];
// agentqueue answers right after dispatch, without waiting for the run
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_REASON_LENGTH = 300;

type WebhookBody =
  | {
      action: 'message';
      chatId: string;
      messageId: string;
      text: string;
      page: { id: string; title: string };
      /** only on the chat's first user message */
      ancestors: string[] | null;
      webhookTimestamp: number;
    }
  | { action: 'stop'; chatId: string; webhookTimestamp: number };

/** stop/retry outcome for the route layer */
export type ChatRequestResult =
  { ok: true } | { ok: false; status: 404 | 409 | 503; error: string };

const notFound = (blockId: string): ChatRequestResult => ({
  ok: false,
  status: 404,
  error: `chat '${blockId}' not found — the block is missing or not a chat`,
});

const conflict = (error: string): ChatRequestResult => ({
  ok: false,
  status: 409,
  error,
});

function errorReason(error: unknown): string {
  if (error instanceof Error) {
    // fetch wraps network failures: the cause names the actual problem
    const cause =
      error.cause instanceof Error ? `: ${error.cause.message}` : '';
    return `${error.message}${cause}`;
  }
  return String(error);
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

interface DispatchDeps {
  broadcast: (message: ServerMessage) => void;
  fetch?: typeof fetch;
  now?: () => number;
  /** waits before each retry; tests shorten them */
  retryDelaysMs?: readonly number[];
}

export type ChatDispatch = ReturnType<typeof createChatDispatch>;

/**
 * The chat dispatcher; with a null config chat is off: nothing is sent, and
 * stop resets a chat locally so it can't stay stuck in `working`.
 */
export function createChatDispatch(
  store: Store,
  config: ChatDispatchConfig | null,
  deps: DispatchDeps,
) {
  const fetchFn = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const retryDelays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
  /** per chat, the tail of its deliveries: messages reach agentqueue in order */
  const chatQueues = new Map<string, Promise<void>>();
  /** user message ids queued or being delivered */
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

  /** Apply and broadcast ops for a chat, unless it was deleted meanwhile. */
  function write(blockId: string, ops: Op[]) {
    if (getChatStatus(store, blockId) === null) return;
    applyOps(store, ops);
    // fixed sentinel id, as for the agent API: every tab applies it
    deps.broadcast({ type: 'ops', clientId: 'api', ops });
  }

  function failed(blockId: string, text: string) {
    write(blockId, [
      {
        type: 'add_chat_message',
        id: nanoid(),
        blockId,
        role: 'error',
        text,
      },
      { type: 'update_data', id: blockId, data: chatStatusData('idle') },
    ]);
  }

  /**
   * POST one webhook, retrying network errors and 5xx. Resolves to null when
   * delivered, otherwise to the reason of the last failure. Each attempt is
   * signed afresh: the timestamp in the body is the attempt's.
   */
  async function deliver(
    { url, signingSecret, trigger }: ChatDispatchConfig,
    body: () => WebhookBody,
  ): Promise<string | null> {
    const endpoint = new URL(
      `webhooks/taproot/${encodeURIComponent(trigger)}`,
      url.endsWith('/') ? url : `${url}/`,
    );
    let reason = '';
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (attempt > 0) await sleep(retryDelays[attempt - 1]!);
      const raw = JSON.stringify(body());
      try {
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Taproot-Signature': createHmac('sha256', signingSecret)
              .update(raw)
              .digest('hex'),
          },
          body: raw,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        await res.body?.cancel();
        if (res.ok) return null;
        reason = `agentqueue answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
        if (res.status < 500) break;
      } catch (error) {
        reason = errorReason(error);
      }
    }
    return reason.slice(0, MAX_REASON_LENGTH);
  }

  async function deliverMessage(
    config: ChatDispatchConfig,
    message: NewUserMessage,
  ) {
    const { blockId } = message;
    const context = getChatContext(store, blockId);
    if (!context) return; // deleted before it was sent
    const first = firstUserMessageId(store, blockId) === message.id;
    // working before the webhook goes out: agentqueue may report done, error
    // or stopped before its 2xx reaches us, and those must end in idle
    write(blockId, [
      { type: 'update_data', id: blockId, data: chatStatusData('working') },
    ]);
    const reason = await deliver(config, () => ({
      action: 'message',
      chatId: blockId,
      messageId: message.id,
      text: message.text,
      page: context.page,
      ancestors: first ? context.ancestors : null,
      webhookTimestamp: now(),
    }));
    if (reason === null) return;
    console.error(`chat ${blockId}: message not delivered: ${reason}`);
    failed(blockId, notDeliveredNotice(reason));
  }

  function send(config: ChatDispatchConfig, message: NewUserMessage) {
    pendingMessages.add(message.id);
    const previous = chatQueues.get(message.blockId) ?? Promise.resolve();
    const run = () => deliverMessage(config, message);
    // after the previous delivery, also when that one threw
    const delivery = previous.then(run, run).finally(() => {
      pendingMessages.delete(message.id);
      if (chatQueues.get(message.blockId) === delivery) {
        chatQueues.delete(message.blockId);
      }
    });
    chatQueues.set(message.blockId, delivery);
    track(delivery);
  }

  if (config) {
    onUserMessages(store, (messages) => {
      for (const message of messages) send(config, message);
    });
  }

  async function sendStop(blockId: string) {
    const reason = config
      ? await deliver(config, () => ({
          action: 'stop',
          chatId: blockId,
          webhookTimestamp: now(),
        }))
      : "chat isn't configured on the server";
    // agentqueue answers a delivered stop with a `stopped` activity; an
    // undelivered one must still end `working`, or the chat stays stuck
    if (reason === null) return;
    console.error(`chat ${blockId}: stop not delivered: ${reason}`);
    failed(blockId, `Stop not delivered to the assistant: ${reason}`);
  }

  return {
    status: { configured: config !== null } satisfies ChatConfigStatus,

    /** Abort the chat's run; the outcome arrives as ops (async). */
    stop(blockId: string): ChatRequestResult {
      if (getChatStatus(store, blockId) === null) return notFound(blockId);
      track(sendStop(blockId));
      return { ok: true };
    },

    /**
     * Send the latest user message again after a failed delivery, without
     * storing a new message. Only while the chat's last message is the
     * not-delivered notice and nothing is running, so a double click can't
     * start a second run.
     */
    retry(blockId: string): ChatRequestResult {
      const status = getChatStatus(store, blockId);
      if (status === null) return notFound(blockId);
      if (!config) {
        return { ok: false, status: 503, error: 'chat is not configured' };
      }
      const { messages } = getChatMessages(store, blockId)!;
      const last = messages.at(-1);
      const latest = messages
        .filter((message) => message.role === 'user')
        .at(-1);
      if (!last || !isNotDeliveredNotice(last) || !latest) {
        return conflict('nothing to retry: the last delivery did not fail');
      }
      if (status === 'working' || pendingMessages.has(latest.id)) {
        return conflict('the message is already being delivered');
      }
      send(config, latest);
      return { ok: true };
    },

    /** Resolves once every delivery and stop started so far has finished. */
    async settled(): Promise<void> {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}
