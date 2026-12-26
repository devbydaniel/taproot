import type { ApiType } from '@taproot/server';
import type { Op, Page, PinFolder } from '@taproot/shared';
import { hc } from 'hono/client';
import { nanoid } from 'nanoid';
import { checkAuth } from '@/lib/auth';
import { OfflineError, RejectedError } from '@/lib/offline/queue';
import { cachedFetch } from '@/lib/offline/readCache';
import { ensurePageOffline } from '@/lib/offline/sync';

/**
 * Identifies this browser tab so it can ignore its own ops echoed over the
 * websocket. Persisted per tab (sessionStorage) so the id survives reloads —
 * ops queued offline replay under the same id; localStorage would make
 * sibling tabs suppress each other's echoes.
 */
export const clientId = getClientId();

function getClientId(): string {
  const key = 'taproot:clientId';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const fresh = nanoid();
    sessionStorage.setItem(key, fresh);
    return fresh;
  } catch {
    return nanoid();
  }
}

const client = hc<ApiType>('/api', {
  fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await fetch(input, init);
    // the session ended: this brings up the login view
    if (res.status === 401) void checkAuth();
    return res;
  },
});

class UnauthorizedError extends Error {}

type SuccessBody<R> = R extends { ok: true; json: () => Promise<infer T> }
  ? T
  : never;

/** throw on error responses, narrowing the result to the 2xx body type */
async function unwrap<
  R extends { ok: boolean; status: number; url: string } & {
    json: () => Promise<unknown>;
  },
>(promise: Promise<R>): Promise<SuccessBody<R>> {
  const res = await promise;
  if (res.status === 401) throw new UnauthorizedError(`401 ${res.url}`);
  if (!res.ok) throw new Error(`${res.status} ${res.url}`);
  return (await res.json()) as SuccessBody<R>;
}

/**
 * POST one op batch; the offline queue in lib/offline is the only caller.
 * Throws OfflineError (server unreachable — the queue retries forever) or
 * RejectedError (non-2xx — the queue isolates the poison record). A missing
 * login says nothing about the batch, so it counts as unreachable: the edits
 * wait for the next login instead of being dead-lettered.
 */
export async function postOps(ops: Op[]): Promise<void> {
  let res: Awaited<ReturnType<typeof client.ops.$post>>;
  try {
    res = await client.ops.$post({ json: { clientId, ops } });
  } catch (err) {
    throw new OfflineError(err);
  }
  // hc types only the statuses the route declares, not the login guard's
  const status: number = res.status;
  if (status === 401) throw new OfflineError(new UnauthorizedError());
  if (!res.ok) throw new RejectedError(status);
}

/** always hits the network — page-id reconciliation must not see cached data */
export function listPagesUncached(signal?: AbortSignal): Promise<Page[]> {
  return unwrap(client.pages.$get({}, { init: { signal } }));
}

export const api = {
  listPages: () => cachedFetch('pages', listPagesUncached),
  listPinFolders: () =>
    cachedFetch<PinFolder[]>('pin-folders', (signal) =>
      unwrap(client['pin-folders'].$get({}, { init: { signal } })),
    ),
  /**
   * The server auto-creates the page (ensurePage); offline, fall back to the
   * cached page and then to creating it locally via the op queue.
   */
  pageByTitle: async (title: string): Promise<Page> => {
    try {
      return await cachedFetch(`title:${title}`, (signal) =>
        unwrap(
          client.pages['by-title'][':title'].$get(
            // hc substitutes params without escaping them; titles can contain anything
            { param: { title: encodeURIComponent(title) } },
            { init: { signal } },
          ),
        ),
      );
    } catch (err) {
      if (err instanceof UnauthorizedError) throw err;
      return ensurePageOffline(title);
    }
  },
  getPage: (id: string) =>
    cachedFetch(`page:${id}`, (signal) =>
      unwrap(
        client.pages[':id'].$get(
          { param: { id: encodeURIComponent(id) } },
          { init: { signal } },
        ),
      ),
    ),
  getBlock: (id: string) =>
    cachedFetch(`block:${id}`, (signal) =>
      unwrap(
        client.blocks[':id'].$get(
          { param: { id: encodeURIComponent(id) } },
          { init: { signal } },
        ),
      ),
    ),
  /**
   * text blocks containing every word of `q`, for ((block reference))
   * completion; online only — offline, completion simply offers nothing
   */
  searchBlocks: (q: string, signal?: AbortSignal) =>
    unwrap(client.blocks.search.$get({ query: { q } }, { init: { signal } })),
  getTasks: () =>
    cachedFetch('tasks', (signal) =>
      unwrap(client.tasks.$get({}, { init: { signal } })),
    ),
  /** completed tasks dated in the daily titles [start, end) */
  getDoneTasks: (start: string, end: string) =>
    cachedFetch(`tasks-done:${start}:${end}`, (signal) =>
      unwrap(
        client.tasks.done.$get({ query: { start, end } }, { init: { signal } }),
      ),
    ),
  /** synced Google events overlapping the dates [start, end), plus sync status */
  getCalendarEvents: (start: string, end: string) =>
    cachedFetch(`calendar:${start}:${end}`, (signal) =>
      unwrap(
        client.calendar.events.$get(
          { query: { start, end } },
          { init: { signal } },
        ),
      ),
    ),
  // chats are online-only (no offline read cache): straight to the network
  /** every chat block, latest activity first */
  listChats: () => unwrap(client.chats.$get()),
  /** one chat's messages, oldest first */
  getChatMessages: (blockId: string) =>
    unwrap(
      client.chats[':blockId'].messages.$get({
        param: { blockId: encodeURIComponent(blockId) },
      }),
    ),
  /** whether the server delivers chat messages to the assistant */
  getChatConfig: () => unwrap(client.chats.config.$get()),
  /** abort the assistant's run; the stopped notice and idle status arrive as ops */
  stopChat: (blockId: string) =>
    unwrap(
      client.chats[':blockId'].stop.$post({
        param: { blockId: encodeURIComponent(blockId) },
      }),
    ),
  /** send the latest user message again after a not-delivered notice */
  retryChat: (blockId: string) =>
    unwrap(
      client.chats[':blockId'].retry.$post({
        param: { blockId: encodeURIComponent(blockId) },
      }),
    ),
};
