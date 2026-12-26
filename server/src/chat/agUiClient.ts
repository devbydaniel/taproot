import {
  PROTOCOL_VERSION,
  type Context,
  type Message,
  type RunAgentInput,
} from '@ag-ui/core';
import type { EventStream } from './runReader.js';

// Talks to the assistant over AG-UI (https://docs.ag-ui.com), protocol 1.0:
// one POST per run, answered with the run as an SSE stream (runReader.ts).
//
// Three calls go beyond the protocol. agentqueue offers them (its README, "AG-UI
// Triggers"); with any other agent they fail and the caller does without.

/** for the calls that aren't streams; a run may take its time to answer */
const REQUEST_TIMEOUT_MS = 10_000;

export interface AgentConfig {
  /** the agent's AG-UI endpoint */
  url: string;
  /** sent as a bearer token; null = none */
  token: string | null;
}

export interface RunRequest {
  threadId: string;
  runId: string;
  messages: Message[];
  context: Context[];
}

/** The agent answered, but not with a run. */
export class AgentHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AgentHttpError';
  }
}

export type AgUiClient = ReturnType<typeof createAgUiClient>;

export function createAgUiClient(
  { url, token }: AgentConfig,
  fetchFn: typeof fetch,
) {
  const base = url.replace(/\/+$/, '');
  const threadUrl = (threadId: string, path: string) =>
    `${base}/threads/${encodeURIComponent(threadId)}/${path}`;

  async function request(
    target: string,
    init: RequestInit & { signal: AbortSignal },
  ): Promise<Response> {
    const res = await fetchFn(target, {
      ...init,
      headers: {
        ...(init.body == null ? {} : { 'Content-Type': 'application/json' }),
        ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
        ...init.headers,
      },
    });
    if (res.ok) return res;
    await res.body?.cancel();
    throw new AgentHttpError(
      res.status,
      `the agent answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
    );
  }

  async function stream(
    target: string,
    init: RequestInit & { signal: AbortSignal },
  ): Promise<EventStream> {
    const res = await request(target, {
      ...init,
      headers: { Accept: 'text/event-stream' },
    });
    const type = res.headers.get('content-type') ?? '';
    if (res.body && type.startsWith('text/event-stream')) return res.body;
    await res.body?.cancel();
    throw new AgentHttpError(res.status, 'the agent sent no event stream');
  }

  return {
    /** Start a run. Throws AgentHttpError, or what fetch throws. */
    run(run: RunRequest, signal: AbortSignal) {
      const input: RunAgentInput = {
        ...run,
        protocolVersion: PROTOCOL_VERSION,
        // required by agents from before 1.0
        tools: [],
        state: {},
        forwardedProps: {},
      };
      return stream(url, {
        method: 'POST',
        body: JSON.stringify(input),
        signal,
      });
    },

    /** Beyond the protocol: the stream of a started run, from its beginning. */
    attach(threadId: string, runId: string, signal: AbortSignal) {
      return stream(threadUrl(threadId, `runs/${encodeURIComponent(runId)}`), {
        signal,
      });
    },

    /** Beyond the protocol: end the thread's runs. */
    async stop(threadId: string) {
      const res = await request(threadUrl(threadId, 'stop'), {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await res.body?.cancel();
    },

    /**
     * Beyond the protocol: whether a run may start while another one works on
     * the thread. False when the agent doesn't say so.
     */
    async canSteer(): Promise<boolean> {
      try {
        const res = await request(`${base}/capabilities`, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const capabilities = (await res.json()) as {
          custom?: { threadControl?: { steer?: unknown } };
        } | null;
        return capabilities?.custom?.threadControl?.steer === true;
      } catch {
        return false;
      }
    },
  };
}
