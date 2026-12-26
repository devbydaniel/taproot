import type { ApiType } from '@taproot/server';
import { hc } from 'hono/client';
import { clearReadCache } from '@/lib/offline/db';
import { useStore } from '@/store';

/**
 * The browser's side of access protection. The session itself is an HttpOnly
 * cookie this code never sees; the store only knows what the server says
 * about it (`auth`). Any 401 triggers a re-check, and `signedOut` replaces
 * the app with the login view.
 */

const client = hc<ApiType>('/api').auth;

let checking: Promise<void> | null = null;

/** Ask the server where we stand; unreachable leaves the last answer. */
export function checkAuth(): Promise<void> {
  checking ??= fetchAuth()
    .catch(() => undefined)
    .finally(() => {
      checking = null;
    });
  return checking;
}

async function fetchAuth() {
  const res = await client.status.$get();
  // hc types only the statuses the route declares, but something in front of
  // Taproot may answer instead (a proxy's own login, a 502)
  const status: number = res.status;
  if (status !== 200) return;
  const { required, authenticated } = await res.json();
  const store = useStore.getState();
  if (authenticated && store.auth === 'signedOut') {
    // logged in from another tab
    location.reload();
    return;
  }
  if (!required) store.setAuth('notRequired');
  else store.setAuth(authenticated ? 'signedIn' : 'signedOut');
}

/**
 * Log in; resolves to what went wrong. Success reloads the page, which
 * reconnects the websocket and sends whatever queued up while signed out.
 */
export async function login(password: string): Promise<string | null> {
  let res;
  try {
    res = await client.login.$post({ json: { password } });
  } catch {
    return 'Taproot can’t be reached.';
  }
  if (res.ok) {
    location.reload();
    return null;
  }
  // hc types only the statuses the route declares, not e.g. a proxy's 502
  const status: number = res.status;
  if (status === 401) return 'Wrong password.';
  if (status === 429) {
    const minutes = Math.ceil(Number(res.headers.get('Retry-After')) / 60) || 1;
    return `Too many failed logins. Try again in ${minutes} min.`;
  }
  return `Login failed (${status}).`;
}

/**
 * End the session and drop the notes cached on this device. Edits that
 * haven't synced stay queued and are sent after the next login.
 */
export async function logout(): Promise<void> {
  const res = await client.logout.$post();
  const status: number = res.status;
  if (status !== 200) throw new Error(`logout failed with status ${status}`);
  // failing means IndexedDB is unavailable, so nothing was cached either
  await clearReadCache().catch(() => undefined);
  location.reload();
}
