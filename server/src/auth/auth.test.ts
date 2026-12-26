import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { createAuth, loadAuthConfig, type AuthConfig } from './auth.js';
import { createApi } from '../app.js';
import { createStore, type Store } from '../core/db.js';
import { listPages } from '../core/queries.js';
import { authSessions } from '../core/schema.js';

const DAY_MS = 86_400_000;
const API_TOKEN = 'agent-token-0123456789';
const PROTECTED: AuthConfig = {
  password: 'correct horse',
  apiToken: API_TOKEN,
};

let store: Store;
let now: number;

beforeEach(() => {
  store = createStore(':memory:');
  now = Date.parse('2026-12-26T10:00:00Z');
});

/** a server as index.ts assembles it, with /ws answering 200 for an upgrade */
function serve(config: AuthConfig | null, onSessionEnd?: (id: string) => void) {
  const auth = createAuth(store, config, { now: () => now, onSessionEnd });
  return new Hono()
    .get('/ws', auth.requireSameOrigin, auth.requireSession, (c) =>
      c.text('upgraded'),
    )
    .route(
      '/api',
      createApi(store, () => {}, null, undefined, auth),
    );
}

type Server = ReturnType<typeof serve>;

function login(
  server: Server,
  password = PROTECTED.password,
  headers: Record<string, string> = {},
) {
  return server.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ password }),
  });
}

async function loginCookie(server: Server): Promise<string> {
  const setCookie = (await login(server)).headers.get('set-cookie');
  return setCookie!.split(';')[0]!;
}

const statusOf = async (
  server: Server,
  path: string,
  headers: Record<string, string> = {},
) => (await server.request(path, { headers })).status;

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('without a password', () => {
  it('lets everything through and reports that no login is required', async () => {
    const server = serve(null);
    expect(await statusOf(server, '/api/pages')).toBe(200);
    expect(await statusOf(server, '/api/agent/overview')).toBe(200);
    const status = await server.request('/api/auth/status');
    expect(await status.json()).toEqual({
      required: false,
      authenticated: true,
    });
  });
});

describe('with a password', () => {
  it('refuses reads and writes without a session', async () => {
    const server = serve(PROTECTED);
    for (const path of [
      '/api/pages',
      '/api/tasks',
      '/api/chats',
      '/api/docs/x',
      '/api/agent/overview',
      '/api/agent/openapi.json',
    ]) {
      expect(await statusOf(server, path), path).toBe(401);
    }
    const ops = await server.request('/api/ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'x',
        ops: [{ type: 'create_page', id: 'p1', title: 'Intruder' }],
      }),
    });
    expect(ops.status).toBe(401);
    expect(await statusOf(server, '/api/pages/by-title/Intruder')).toBe(401);
    expect(listPages(store)).toEqual([]);
  });

  it('opens the app and the agent API to a logged-in browser', async () => {
    const server = serve(PROTECTED);
    const cookie = await loginCookie(server);
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(200);
    expect(await statusOf(server, '/api/agent/overview', { cookie })).toBe(200);
    const status = await server.request('/api/auth/status', {
      headers: { cookie },
    });
    expect(await status.json()).toEqual({
      required: true,
      authenticated: true,
    });
  });

  it('stores neither the password nor the cookie token', async () => {
    const cookie = await loginCookie(serve(PROTECTED));
    const [session] = store.db.select().from(authSessions).all();
    expect(cookie).not.toContain(session!.id);
  });

  it('marks the cookie HttpOnly and SameSite, and Secure behind https', async () => {
    const server = serve(PROTECTED);
    const cookieFor = async (headers: Record<string, string>) =>
      (await login(server, PROTECTED.password, headers)).headers.get(
        'set-cookie',
      );
    const plain = await cookieFor({ Origin: 'http://nas.local:3000' });
    expect(plain).toContain('HttpOnly');
    expect(plain).toContain('SameSite=Lax');
    expect(plain).not.toContain('Secure');
    expect(await cookieFor({ 'X-Forwarded-Proto': 'https' })).toContain(
      'Secure',
    );
    expect(await cookieFor({ Origin: 'https://notes.example' })).toContain(
      'Secure',
    );
  });

  it('ends a session on logout and reports it', async () => {
    const ended = vi.fn();
    const server = serve(PROTECTED, ended);
    const cookie = await loginCookie(server);
    await server.request('/api/auth/logout', {
      method: 'POST',
      headers: { cookie },
    });
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(401);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('ends sessions after 30 idle days, counted from the last use', async () => {
    const server = serve(PROTECTED);
    const cookie = await loginCookie(server);
    now += 29 * DAY_MS;
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(200);
    now += 29 * DAY_MS;
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(200);
    now += 30 * DAY_MS;
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(401);
  });

  it('ends every session when the password changes, not on a restart', async () => {
    const cookie = await loginCookie(serve(PROTECTED));
    expect(await statusOf(serve(PROTECTED), '/api/pages', { cookie })).toBe(
      200,
    );
    const changed = serve({ ...PROTECTED, password: 'something else' });
    expect(await statusOf(changed, '/api/pages', { cookie })).toBe(401);
  });

  it('blocks logins after ten failures, even with the right password', async () => {
    const server = serve(PROTECTED);
    const cookie = await loginCookie(server);
    for (let i = 0; i < 10; i++)
      expect((await login(server, 'guess')).status).toBe(401);
    const blocked = await login(server);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('300');
    // browsers that are logged in carry on
    expect(await statusOf(server, '/api/pages', { cookie })).toBe(200);
    now += 5 * 60_000;
    expect((await login(server)).status).toBe(200);
  });
});

describe('API token', () => {
  it('opens the agent API and nothing else', async () => {
    const server = serve(PROTECTED);
    const headers = bearer(API_TOKEN);
    expect(await statusOf(server, '/api/agent/overview', headers)).toBe(200);
    expect(await statusOf(server, '/api/agent/typo', headers)).toBe(404);
    expect(await statusOf(server, '/api/pages', headers)).toBe(401);
    expect(await statusOf(server, '/ws', headers)).toBe(403);
  });

  it('is refused when wrong, or when none is configured', async () => {
    expect(
      await statusOf(serve(PROTECTED), '/api/agent/overview', bearer('nope')),
    ).toBe(401);
    const withoutToken = serve({ ...PROTECTED, apiToken: null });
    for (const token of ['null', 'undefined', API_TOKEN]) {
      expect(
        await statusOf(withoutToken, '/api/agent/overview', bearer(token)),
      ).toBe(401);
    }
  });
});

describe('websocket', () => {
  const host = 'notes.example';
  const origin = 'https://notes.example';

  it('refuses other websites, with and without a password', async () => {
    const evil = { host, origin: 'https://evil.example' };
    expect(await statusOf(serve(null), '/ws', evil)).toBe(403);
    expect(await statusOf(serve(null), '/ws', { host })).toBe(403);
    expect(await statusOf(serve(null), '/ws', { host, origin: 'null' })).toBe(
      403,
    );
    const server = serve(PROTECTED);
    const cookie = await loginCookie(server);
    expect(await statusOf(server, '/ws', { ...evil, cookie })).toBe(403);
  });

  it('needs a session when there is a password', async () => {
    expect(await statusOf(serve(null), '/ws', { host, origin })).toBe(200);
    const server = serve(PROTECTED);
    expect(await statusOf(server, '/ws', { host, origin })).toBe(401);
    const cookie = await loginCookie(server);
    expect(await statusOf(server, '/ws', { host, origin, cookie })).toBe(200);
  });

  it('recognises its own origin behind a proxy and with explicit ports', async () => {
    const server = serve(null);
    expect(
      await statusOf(server, '/ws', {
        host: 'taproot:3000',
        'x-forwarded-host': host,
        origin,
      }),
    ).toBe(200);
    expect(
      await statusOf(server, '/ws', { host: 'notes.example:443', origin }),
    ).toBe(200);
    expect(
      await statusOf(server, '/ws', {
        host: 'nas.local:3000',
        origin: 'http://nas.local:8080',
      }),
    ).toBe(403);
  });
});

describe('loadAuthConfig', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is off without a password, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(loadAuthConfig({})).toBeNull();
    expect(loadAuthConfig({ TAPROOT_PASSWORD: '' })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(loadAuthConfig({ TAPROOT_API_TOKEN: API_TOKEN })).toBeNull();
    expect(warn.mock.lastCall?.[0]).toContain('has no effect');
  });

  it('drops the trailing newline of a mounted secret', () => {
    expect(
      loadAuthConfig({
        TAPROOT_PASSWORD: ' pass word \n',
        TAPROOT_API_TOKEN: `${API_TOKEN}\n`,
      }),
    ).toEqual({ password: ' pass word ', apiToken: API_TOKEN });
  });

  it('refuses a guessable token', () => {
    expect(() =>
      loadAuthConfig({ TAPROOT_PASSWORD: 'x', TAPROOT_API_TOKEN: 'short' }),
    ).toThrow('too short');
  });
});
