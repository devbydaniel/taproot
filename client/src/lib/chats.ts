import {
  chatStatus,
  lastChatReply,
  todayTitle,
  type Block,
  type ChatConfigStatus,
  type ChatListItem,
} from '@taproot/shared';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useLocation } from 'wouter';
import { useShallow } from 'zustand/react/shallow';
import { appendChat, markChatSeen } from '@/actions';
import { useDocumentVisible } from '@/hooks/use-document-visible';
import { useMediaQuery } from '@/hooks/use-media-query';
import { api } from '@/lib/api';
import { installPageSnapshot } from '@/lib/offline/sync';
import { useRightPane } from '@/lib/rightPane';
import { useStore } from '@/store';

/** the chat's full-width route */
export function chatHref(blockId: string): string {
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
 * "New chat": append a chat to today's daily page (created when missing, as
 * the journal does), then open it full-width with the composer focused.
 * `busy` from the click until the chat is open.
 */
export function useNewChat(): { start: () => void; busy: boolean } {
  const openChat = useOpenChat();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const start = useCallback(() => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const create = async () => {
      const page = await api.pageByTitle(todayTitle());
      // the chat goes after the page's last block, so load them first
      const { blocks } = await api.getPage(page.id);
      installPageSnapshot(page.id, blocks);
      const id = await appendChat(page.id);
      openChat(id, { focusComposer: true, where: 'route' });
    };
    create()
      .catch((err: unknown) => console.error('failed to start a chat', err))
      .finally(() => {
        busyRef.current = false;
        setBusy(false);
      });
  }, [openChat]);
  return { start, busy };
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
export function useChatList(): ChatListItem[] | null {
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

/**
 * What a chat wants from the user: 'working' while the assistant runs,
 * 'attention' when a reply (assistant or error message) came in that they
 * haven't read yet, otherwise 'idle'. Working wins over attention.
 */
export type ChatState = 'working' | 'attention' | 'idle';

/**
 * A listed chat's state. The store's copy of the block (when it holds one)
 * has the fresher status, and a local or remote mark_chat_seen clears the
 * attention before the list refetches.
 */
function chatStateOf(
  item: ChatListItem,
  live: Block | undefined,
  seenReplyId: string | undefined,
): ChatState {
  const working = live
    ? chatStatus(live.data) === 'working'
    : item.status === 'working';
  if (working) return 'working';
  if (item.attention && item.lastReplyId !== seenReplyId) return 'attention';
  return 'idle';
}

/** One listed chat's state (see ChatState). */
export function useChatState(item: ChatListItem): ChatState {
  return useStore((s) =>
    chatStateOf(item, s.blocks[item.block.id], s.chatSeen[item.block.id]),
  );
}

/** The state of each chat in `items`, in the same order. */
export function useChatStates(items: readonly ChatListItem[]): ChatState[] {
  return useStore(
    useShallow((s) =>
      items.map((item) =>
        chatStateOf(item, s.blocks[item.block.id], s.chatSeen[item.block.id]),
      ),
    ),
  );
}

/**
 * Mark a chat read while its conversation is on screen: once its messages
 * are loaded and the tab is visible, and again for every new reply. Sends
 * nothing when the chats list already shows that reply as read, so opening
 * a chat that needs no attention costs no op.
 */
export function useMarkChatSeen(blockId: string) {
  const visible = useDocumentVisible();
  const lastReplyId = useStore((s) => {
    const messages = s.chatMessages[blockId];
    return messages ? (lastChatReply(messages)?.id ?? null) : null;
  });
  const seenLocally = useStore((s) => s.chatSeen[blockId]);
  const list = useChatList();
  const item = list?.find((chat) => chat.block.id === blockId);
  const listed = list !== null;
  const readPerList =
    item !== undefined && !item.attention && item.lastReplyId === lastReplyId;
  useEffect(() => {
    if (!visible || !listed || lastReplyId === null) return;
    if (seenLocally === lastReplyId || readPerList) return;
    markChatSeen(blockId, lastReplyId);
  }, [blockId, lastReplyId, listed, readPerList, seenLocally, visible]);
}
