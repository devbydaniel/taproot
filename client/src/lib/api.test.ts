import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, postOps } from './api';
import { OfflineError, RejectedError } from './offline/queue';
import { useStore } from '@/store';

// no IndexedDB in Node: an empty read cache
vi.mock('./offline/db', () => ({
  cacheGet: () => Promise.resolve(undefined),
  cachePut: () => Promise.resolve(),
}));

const respond = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status });

/** a server that wants a login: 401 everywhere but on the status route */
function signedOutServer(input: RequestInfo | URL) {
  const url = input instanceof Request ? input.url : String(input);
  return Promise.resolve(
    url.endsWith('/auth/status')
      ? respond(200, { required: true, authenticated: false })
      : respond(401),
  );
}

describe('requests after the session ended', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', { onLine: true });
    useStore.setState({ auth: 'signedIn', pages: [] });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps edits queued instead of counting them as rejected', async () => {
    vi.stubGlobal('fetch', vi.fn(signedOutServer));
    await expect(postOps([])).rejects.toBeInstanceOf(OfflineError);
    await vi.waitFor(() => expect(useStore.getState().auth).toBe('signedOut'));
  });

  it('still counts other refusals as rejected', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(respond(400)));
    await expect(postOps([])).rejects.toBeInstanceOf(RejectedError);
    expect(useStore.getState().auth).toBe('signedIn');
  });

  it('does not create a page locally when the lookup needs a login', async () => {
    vi.stubGlobal('fetch', vi.fn(signedOutServer));
    await expect(api.pageByTitle('Ideas')).rejects.toThrow();
    expect(useStore.getState().pages).toEqual([]);
  });

  it("leaves the login to a proxy whose 401 isn't Taproot's", async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(respond(401)));
    await expect(postOps([])).rejects.toBeInstanceOf(OfflineError);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(useStore.getState().auth).toBe('signedIn');
  });
});
