import type { ServerMessage } from '@taproot/shared';
import { clientId } from './api';
import { checkAuth } from './auth';
import { kickDrain } from './offline/sync';
import { useStore } from '@/store';

let started = false;

export function startWs() {
  if (started) return;
  started = true;
  connect();
}

function connect() {
  // logging in reloads the page, which starts over
  if (useStore.getState().auth === 'signedOut') return;
  let opened = false;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    opened = true;
    useStore.getState().setConnectivity('online');
    // replay whatever queued while offline, then refetch: the epoch bump
    // makes every mounted view pull post-replay server state, and ops we
    // missed while disconnected (broadcasts are fire-and-forget) come with
    // it. Bump even if the drain didn't finish — snapshot installs overlay
    // still-pending ops, so a refetch can't clobber unsynced edits.
    void kickDrain().finally(() => useStore.getState().bumpRemoteEpoch());
    // calendar broadcasts missed while disconnected: refetch the events too
    useStore.getState().bumpCalendarEpoch();
    // a tool status or draft whose clearing broadcast was missed must not linger
    useStore.setState({ chatActivity: {}, chatDrafts: {} });
  };
  ws.onmessage = (event) => {
    try {
      // unvalidated wire JSON: the cast is an assumption, so unknown types
      // match no case and are ignored
      const message = JSON.parse(event.data as string) as ServerMessage;
      switch (message.type) {
        case 'ops':
          if (message.clientId === clientId) return;
          useStore.getState().applyOps(message.ops);
          useStore.getState().bumpRemoteEpoch();
          break;
        case 'calendar':
          // the status it carries is refetched along with the events
          useStore.getState().bumpCalendarEpoch();
          break;
        case 'chat':
          useStore
            .getState()
            .setChatActivity(message.blockId, message.activity);
          useStore.getState().setChatDraft(message.blockId, message.draft);
          break;
      }
    } catch {
      // ignore malformed messages
    }
  };
  ws.onclose = () => {
    useStore.getState().setConnectivity('offline');
    // a refused connection doesn't say why; it may be a missing login
    if (!opened) void checkAuth();
    setTimeout(connect, 2000);
  };
}
