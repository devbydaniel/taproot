import { eq, lt } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { authSessions } from '../core/schema.js';
import type { Store } from '../core/db.js';

// Access protection for a single-user server: one password for the browser
// (session cookie), one bearer token for agents. Off without a password.

const AUTH_ENV_VARS = {
  password: 'TAPROOT_PASSWORD',
  apiToken: 'TAPROOT_API_TOKEN',
} as const;

const MIN_API_TOKEN_LENGTH = 16;

export interface AuthConfig {
  password: string;
  /** bearer token for /api/agent; null = agents have no access */
  apiToken: string | null;
}

/**
 * Auth config from the environment; null = no access protection. Throws on a
 * token short enough to guess, because token attempts are not rate limited.
 */
export function loadAuthConfig(
  env: Record<string, string | undefined>,
): AuthConfig | null {
  // secrets mounted from files often end in a newline nobody can type
  const password = env[AUTH_ENV_VARS.password]?.replace(/[\r\n]+$/, '') ?? '';
  const apiToken = env[AUTH_ENV_VARS.apiToken]?.trim() ?? '';
  if (apiToken && apiToken.length < MIN_API_TOKEN_LENGTH) {
    throw new Error(
      `${AUTH_ENV_VARS.apiToken} is too short: use at least ${MIN_API_TOKEN_LENGTH} characters, e.g. from \`openssl rand -hex 32\``,
    );
  }
  if (!password) {
    console.warn(
      `WARNING: no access protection. Anyone who can reach this server can read and change everything; set ${AUTH_ENV_VARS.password} to require a login.` +
        (apiToken
          ? ` ${AUTH_ENV_VARS.apiToken} has no effect without it.`
          : ''),
    );
    return null;
  }
  if (!apiToken) {
    console.log(
      `agent API: closed to agents, ${AUTH_ENV_VARS.apiToken} is not set`,
    );
  }
  return { password, apiToken: apiToken || null };
}

const SESSION_COOKIE = 'taproot_session';
const DAY_MS = 86_400_000;
/** a session ends after this long without use */
const SESSION_IDLE_MS = 30 * DAY_MS;
/** the server decides when a session ends; browsers cap cookies at 400 days */
const COOKIE_MAX_AGE_S = 400 * 86_400;

const MAX_FAILED_LOGINS = 10;
const FAILED_LOGIN_WINDOW_MS = 5 * 60_000;

/** constant-time comparison; hashing first hides the length too */
function sameSecret(a: string, b: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const header = (c: Context, name: string) => c.req.header(name);

function isHttps(c: Context): boolean {
  // a TLS-terminating proxy that sends no X-Forwarded-Proto still passes on
  // the browser's Origin
  return (
    header(c, 'x-forwarded-proto')?.split(',')[0]?.trim() === 'https' ||
    header(c, 'origin')?.startsWith('https://') === true ||
    new URL(c.req.url).protocol === 'https:'
  );
}

/**
 * Whether the request comes from a page this server served. Browsers don't
 * apply the same-origin policy to WebSockets, so /ws has to check. Proxies
 * that rewrite Host name the original one in X-Forwarded-Host, which a
 * browser page cannot set on a WebSocket.
 */
function isSameOrigin(c: Context): boolean {
  const origin = header(c, 'origin');
  if (!origin || !URL.canParse(origin)) return false;
  const { host, protocol } = new URL(origin);
  const candidates = [
    header(c, 'host'),
    ...(header(c, 'x-forwarded-host')?.split(',') ?? []),
  ];
  return candidates.some((candidate) => {
    const url = `${protocol}//${candidate?.trim()}`;
    // parsing drops default ports, which Origin omits and Host may carry
    return candidate && URL.canParse(url) && new URL(url).host === host;
  });
}

type LoginResult =
  | { ok: true }
  | { ok: false; status: 401; error: string }
  | { ok: false; status: 429; error: string; retryAfterS: number };

export type Auth = ReturnType<typeof createAuth>;

/** With a null config every request is let through. */
export function createAuth(
  store: Store,
  config: AuthConfig | null,
  deps: {
    now?: () => number;
    /** a session was logged out: drop its live connections */
    onSessionEnd?: (sessionId: string) => void;
  } = {},
) {
  const now = deps.now ?? Date.now;
  /**
   * Failed logins in the current window, across all clients: behind a proxy
   * they share one address anyway, and an attacker with many addresses can't
   * get around it. Signed-in browsers are unaffected while logins are blocked.
   */
  let failures = { count: 0, windowEndsAt: 0 };

  /**
   * What the DB stores in place of the cookie's token. Keyed with the
   * password, so changing the password ends every session.
   */
  const sessionIdOf = (token: string, { password }: AuthConfig) =>
    createHmac('sha256', password).update(token).digest('hex');

  /** the request's valid session, null without one; extends it at most daily */
  function sessionId(c: Context): string | null {
    const token = getCookie(c, SESSION_COOKIE);
    if (!config || !token) return null;
    const id = sessionIdOf(token, config);
    const session = store.db
      .select()
      .from(authSessions)
      .where(eq(authSessions.id, id))
      .get();
    if (!session || session.expiresAt <= now()) return null;
    const expiresAt = now() + SESSION_IDLE_MS;
    if (expiresAt - session.expiresAt >= DAY_MS) {
      store.db
        .update(authSessions)
        .set({ expiresAt })
        .where(eq(authSessions.id, id))
        .run();
    }
    return id;
  }

  function hasApiToken(c: Context): boolean {
    const token = /^Bearer +(\S+)$/i.exec(
      header(c, 'authorization') ?? '',
    )?.[1];
    return !!config?.apiToken && !!token && sameSecret(token, config.apiToken);
  }

  const requireSession: MiddlewareHandler = async (c, next) => {
    if (config && !sessionId(c)) return c.json({ error: 'not logged in' }, 401);
    await next();
  };

  const requireAgent: MiddlewareHandler = async (c, next) => {
    if (config && !hasApiToken(c) && !sessionId(c)) {
      return c.json(
        {
          error: `not authorized: send the server's ${AUTH_ENV_VARS.apiToken} as 'Authorization: Bearer <token>'`,
        },
        401,
      );
    }
    await next();
  };

  /** also without a password: other websites must not read the live updates */
  const requireSameOrigin: MiddlewareHandler = async (c, next) => {
    if (!isSameOrigin(c)) return c.json({ error: 'foreign origin' }, 403);
    await next();
  };

  function login(c: Context, password: string): LoginResult {
    if (!config) return { ok: true };
    if (now() >= failures.windowEndsAt) {
      failures = { count: 0, windowEndsAt: now() + FAILED_LOGIN_WINDOW_MS };
    }
    if (failures.count >= MAX_FAILED_LOGINS) {
      return {
        ok: false,
        status: 429,
        error: 'too many failed logins',
        retryAfterS: Math.ceil((failures.windowEndsAt - now()) / 1000),
      };
    }
    if (!sameSecret(password, config.password)) {
      failures.count += 1;
      return { ok: false, status: 401, error: 'wrong password' };
    }
    store.db
      .delete(authSessions)
      .where(lt(authSessions.expiresAt, now()))
      .run();
    const token = randomBytes(32).toString('base64url');
    store.db
      .insert(authSessions)
      .values({
        id: sessionIdOf(token, config),
        createdAt: now(),
        expiresAt: now() + SESSION_IDLE_MS,
      })
      .run();
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttps(c),
      path: '/',
      maxAge: COOKIE_MAX_AGE_S,
    });
    return { ok: true };
  }

  function logout(c: Context) {
    const id = sessionId(c);
    if (id) {
      store.db.delete(authSessions).where(eq(authSessions.id, id)).run();
      deps.onSessionEnd?.(id);
    }
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
  }

  return {
    status: (c: Context) => ({
      required: config !== null,
      authenticated: config === null || sessionId(c) !== null,
    }),
    login,
    logout,
    sessionId,
    requireSession,
    requireAgent,
    requireSameOrigin,
  };
}
