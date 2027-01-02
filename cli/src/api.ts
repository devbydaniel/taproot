import type { ApiType } from '@taproot/server';
import type { TaskState } from '@taproot/shared';
import { hc, type InferRequestType, type InferResponseType } from 'hono/client';
import { RejectedError, UnreachableError, UserError } from './errors.js';

const TIMEOUT_MS = 8000;

export interface ApiConfig {
  url: string;
  /** the server's TAPROOT_API_TOKEN; not needed when it has no password */
  token?: string;
  fetch?: typeof fetch;
}

type SuccessBody<R> = R extends { ok: true; json: () => Promise<infer T> }
  ? T
  : never;

function createClient({ url, token, fetch: send = fetch }: ApiConfig) {
  return hc<ApiType>(`${url.replace(/\/+$/, '')}/api`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    fetch: (input: string | URL | Request, init?: RequestInit) =>
      send(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
  }).agent;
}
type Client = ReturnType<typeof createClient>;

type PageRead = InferResponseType<Client['page']['$get'], 200>;
export type BlockNode = PageRead['blocks'][number];
export type RefGroup = PageRead['linkedRefs'][number];
type AppendRequest = Omit<
  InferRequestType<Client['blocks']['$post']>['json'],
  'blocks'
> & { blocks: InputNode[] };
/** A block to create. It has its id from the start, see outbox.ts. */
export interface InputNode {
  id: string;
  text: string;
  children?: InputNode[];
}
type PageTasksQuery = InferRequestType<
  Client['page']['tasks']['$get']
>['query'];
export type TaskFilter = NonNullable<PageTasksQuery['state']>;

/** Calls into the server's agent API; every failure is a UserError. */
export function createApi(config: ApiConfig) {
  const client = createClient(config);

  async function call<
    R extends {
      ok: boolean;
      status: number;
      headers: Headers;
      json: () => Promise<unknown>;
    },
  >(request: Promise<R>): Promise<SuccessBody<R>> {
    let res: R;
    let body: unknown;
    try {
      res = await request;
      const isJson = res.headers
        .get('content-type')
        ?.includes('application/json');
      body = isJson ? await res.json() : undefined;
    } catch {
      throw new UnreachableError(`Taproot can't be reached at ${config.url}.`);
    }
    if (res.status >= 500) {
      throw new UnreachableError(
        `Taproot at ${config.url} is not working (error ${res.status}).`,
      );
    }
    if (res.status === 401) {
      throw new UserError(
        config.token
          ? 'Taproot refused the token. TAPROOT_API_TOKEN has to be the same as on the server.'
          : 'Taproot needs a token. Set TAPROOT_API_TOKEN to the same value as on the server.',
      );
    }
    // a login page or a captive portal also answers, but never with JSON
    if (body === undefined) {
      throw new UserError(
        `The answer from ${config.url} is not from Taproot. Check TAPROOT_URL, or a login in front of it.`,
      );
    }
    if (!res.ok) {
      const { error } = body as { error?: string };
      throw new RejectedError(res.status, error ?? `error ${res.status}`);
    }
    return body as SuccessBody<R>;
  }

  const pageRefs = (title: string, since?: string) =>
    call(client.page.refs.$get({ query: { title, since } }));

  return {
    overview: () => call(client.overview.$get()),
    search: (q: string, limit: number) =>
      call(client.search.$get({ query: { q, limit: String(limit) } })),
    /** null when there is no such page: the server's own read would create it */
    async page(title: string) {
      const { page } = await pageRefs(title);
      return page && (await call(client.page.$get({ query: { title } })));
    },
    pageRefs,
    tasks: () => call(client.tasks.$get()),
    pageTasks: (title: string, state: TaskFilter) =>
      call(client.page.tasks.$get({ query: { title, state } })),
    block: (id: string) => call(client.block[':id'].$get({ param: { id } })),
    blockRefs: (id: string) =>
      call(client.block[':id'].refs.$get({ param: { id } })),
    chat: (id: string) => call(client.chat[':id'].$get({ param: { id } })),
    append: (json: AppendRequest) => call(client.blocks.$post({ json })),
    setTaskState: (id: string, state: TaskState) =>
      call(client.block[':id'].task.$post({ param: { id }, json: { state } })),
  };
}
export type Api = ReturnType<typeof createApi>;
