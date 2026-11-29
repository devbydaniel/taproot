import type { ChatConfigStatus, ChatListItem } from '@taproot/shared';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import { useMediaQuery } from '@/hooks/use-media-query';
import { api } from '@/lib/api';
import { useRightPane } from '@/lib/rightPane';
import { useStore } from '@/store';

/** the chat's full-width route */
function chatHref(blockId: string): string {
  return `/chats/${blockId}`;
}

interface OpenChatOptions {
  /** put the cursor in the composer once the conversation is on screen */
  focusComposer?: boolean;
  /**
   * 'auto' (default): the right pane on md+, the route below md.
   * 'route': always the full-width route.
   */
  where?: 'auto' | 'route';
}

export type OpenChat = (blockId: string, options?: OpenChatOptions) => void;

/**
 * Open a chat's conversation. The right pane closes itself for blocks the
 * store doesn't hold, so open chats that are loaded (an outline row) there;
 * the route loads the chat itself.
 */
export function useOpenChat(): OpenChat {
  const { open } = useRightPane();
  const [, navigate] = useLocation();
  // Tailwind's md breakpoint, where the right pane shows
  const wide = useMediaQuery('(min-width: 48rem)');
  return useCallback(
    (blockId, options = {}) => {
      if (options.focusComposer)
        useStore.getState().setChatComposerFocus(blockId);
      if (wide && options.where !== 'route')
        open({ kind: 'chat', id: blockId });
      else navigate(chatHref(blockId));
    },
    [navigate, open, wide],
  );
}

/**
 * A tiny shared cache for one server read, refreshed on demand: every hook
 * instance reads the same snapshot and a burst of refresh requests costs one
 * fetch.
 */
function createSharedRead<T>(fetcher: () => Promise<T>, debounceMs: number) {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = false;
  let again = false;

  const load = () => {
    if (inflight) {
      again = true;
      return;
    }
    inflight = true;
    fetcher()
      .then((next) => {
        value = next;
        for (const listener of listeners) listener();
      })
      // keep the last snapshot; the next refresh tries again
      .catch(() => undefined)
      .finally(() => {
        inflight = false;
        if (again) {
          again = false;
          load();
        }
      });
  };

  return {
    refresh: () => {
      if (timer) clearTimeout(timer);
      // the first read goes out right away, later ones coalesce
      timer = setTimeout(load, value === null ? 0 : debounceMs);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => value,
  };
}

const chatConfig = createSharedRead<ChatConfigStatus>(api.getChatConfig, 0);

/**
 * Whether the server delivers chat messages to the assistant; null until
 * known. Re-read whenever the connection comes back.
 */
export function useChatConfigured(): boolean | null {
  const online = useStore((s) => s.connectivity === 'online');
  useEffect(() => {
    if (online) chatConfig.refresh();
  }, [online]);
  return (
    useSyncExternalStore(chatConfig.subscribe, chatConfig.get)?.configured ??
    null
  );
}

const chatList = createSharedRead(
  () => api.listChats().then((payload) => payload.chats),
  500,
);

/**
 * Every chat with its message count, status and last activity (GET
 * /api/chats), latest activity first; null until the first read. Refetched
 * when remote ops arrive, so another tab's messages and chats show up.
 */
function useChatList(): ChatListItem[] | null {
  const remoteEpoch = useStore((s) => s.remoteEpoch);
  useEffect(() => {
    chatList.refresh();
  }, [remoteEpoch]);
  return useSyncExternalStore(chatList.subscribe, chatList.get);
}

/**
 * A chat's message count: live from the store once its messages are loaded
 * (the conversation was open), otherwise from the chats list. Null while
 * unknown.
 */
export function useChatMessageCount(blockId: string): number | null {
  const loaded = useStore((s) => s.chatMessages[blockId]?.length);
  const list = useChatList();
  return (
    loaded ??
    list?.find((chat) => chat.block.id === blockId)?.messageCount ??
    null
  );
}
