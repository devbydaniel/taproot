import {
  hasTextContent,
  isPinFolderOp,
  removePageReferences,
  renamePageReferences,
  type Block,
  type BlockRefCounts,
  type ChatDraft,
  type ChatMessage,
  type Op,
  type Page,
  type PinFolder,
  type PinFolderOp,
} from '@taproot/shared';
import { create } from 'zustand';
import { subtreeIds } from './lib/outline';
import { adjustRefCounts, applyOpToRefCounts } from './lib/refCounts';

export interface FocusTarget {
  blockId: string;
  /** character offset in the raw text, or 'start' / 'end' */
  cursor: number | 'start' | 'end';
  /**
   * which rendering of the block owns the editor — a block can be on screen
   * both in an outline and in a linked-references row, but only the instance
   * whose origin matches mounts CodeMirror. Unset = the outline.
   */
  origin?: string;
}

interface OutlineState {
  pages: Page[];
  /** folders in the pinned sidebar section */
  pinFolders: PinFolder[];
  blocks: Record<string, Block>;
  /**
   * how many blocks reference a block via ((id)), by block id; set from
   * server payloads and kept current by local and remote text ops
   */
  blockRefCounts: BlockRefCounts;
  /** messages of the chats loaded so far, by chat block id, oldest first */
  chatMessages: Record<string, ChatMessage[]>;
  /** temporary tool status per chat block id, from ChatBroadcast; never stored */
  chatActivity: Record<string, string>;
  /** the assistant message being written per chat, from ChatBroadcast */
  chatDrafts: Record<string, ChatDraft>;
  /**
   * the latest reply read per chat block id, from mark_chat_seen ops (local
   * and remote) — clears "needs attention" before the chats list refetches
   */
  chatSeen: Record<string, string>;
  focused: FocusTarget | null;
  /** drawing block whose fullscreen editor is open, if any */
  openDrawingId: string | null;
  /** doc block whose fullscreen markdown editor is open, if any */
  openDocId: string | null;
  /** chat whose composer should take focus as soon as it can (see useOpenChat) */
  chatComposerFocusId: string | null;
  /** bumped whenever remote ops arrive, so views can refetch derived data (linked refs, sidebar) */
  remoteEpoch: number;
  /** bumped when the synced Google calendar may have changed (server message, reconnect) */
  calendarEpoch: number;
  /** driven by the WebSocket (open/close), not navigator.onLine */
  connectivity: 'online' | 'offline';
  /** whether the server wants a login; `unknown` until it first answers */
  auth: 'unknown' | 'notRequired' | 'signedIn' | 'signedOut';
  /** queued write batches not yet confirmed by the server */
  pendingCount: number;
  setPages: (pages: Page[]) => void;
  setPinFolders: (folders: PinFolder[]) => void;
  /** replace the loaded blocks of one page with a fresh server snapshot */
  loadPageBlocks: (pageId: string, blocks: Block[]) => void;
  mergeBlocks: (blocks: Block[]) => void;
  /**
   * take the server's reference counts for the blocks `ids` (absent = 0);
   * install them after the snapshot's blocks, before replaying pending ops
   */
  setBlockRefCounts: (ids: string[], counts: BlockRefCounts) => void;
  /** replace one chat's messages with a fresh server snapshot */
  loadChatMessages: (blockId: string, messages: ChatMessage[]) => void;
  /** a chat's latest tool status; null clears it */
  /** what the chat's assistant is writing right now; null clears it */
  setChatDraft: (blockId: string, draft: ChatDraft | null) => void;
  setChatActivity: (blockId: string, activity: string | null) => void;
  applyOps: (ops: Op[]) => void;
  bumpRemoteEpoch: () => void;
  bumpCalendarEpoch: () => void;
  setConnectivity: (connectivity: 'online' | 'offline') => void;
  setAuth: (auth: OutlineState['auth']) => void;
  setPendingCount: (pendingCount: number) => void;
  /** an offline-created page turned out to exist server-side under another id */
  remapPageId: (from: string, to: string) => void;
  setFocus: (target: FocusTarget | null) => void;
  setOpenDrawing: (blockId: string | null) => void;
  setOpenDoc: (blockId: string | null) => void;
  setChatComposerFocus: (blockId: string | null) => void;
}

/** true iff `blockId` sits somewhere below `ancestorId` (not equal to it) */
function isStrictDescendant(
  blocks: Record<string, Block>,
  blockId: string,
  ancestorId: string,
): boolean {
  let current = blocks[blockId];
  while (current?.parentId) {
    if (current.parentId === ancestorId) return true;
    current = blocks[current.parentId];
  }
  return false;
}

/** patch one block, or pass through unchanged if it isn't loaded */
function patchBlock(
  blocks: Record<string, Block>,
  id: string,
  patch: Partial<Block>,
): Record<string, Block> {
  const block = blocks[id];
  if (!block) return blocks;
  return { ...blocks, [id]: { ...block, ...patch } };
}

function renameReferencesInBlocks(
  blocks: Record<string, Block>,
  op: Extract<Op, { type: 'rename_page' }>,
): Record<string, Block> {
  let changed = false;
  const next: Record<string, Block> = {};
  for (const block of Object.values(blocks)) {
    const text = hasTextContent(block.kind)
      ? renamePageReferences(block.text, op.oldTitle, op.title)
      : block.text;
    if (text !== block.text) changed = true;
    next[block.id] =
      text === block.text ? block : { ...block, text, updatedAt: Date.now() };
  }
  return changed ? next : blocks;
}

function deletePageFromBlocks(
  blocks: Record<string, Block>,
  op: Extract<Op, { type: 'delete_page' }>,
): Record<string, Block> {
  const next: Record<string, Block> = {};
  for (const block of Object.values(blocks)) {
    if (block.pageId === op.id) continue;
    const text = hasTextContent(block.kind)
      ? removePageReferences(block.text, op.title)
      : block.text;
    next[block.id] =
      text === block.text ? block : { ...block, text, updatedAt: Date.now() };
  }
  return next;
}

type BlocklessOp =
  | PinFolderOp
  | Extract<
      Op,
      {
        type:
          | 'create_page'
          | 'set_page_pinned'
          | 'add_chat_message'
          | 'mark_chat_seen';
      }
    >;

/**
 * ops that leave the blocks alone; chat messages: applyOpToChatMessages,
 * read marks: applyOps
 */
function isBlocklessOp(op: Op): op is BlocklessOp {
  return (
    isPinFolderOp(op) ||
    op.type === 'create_page' ||
    op.type === 'set_page_pinned' ||
    op.type === 'add_chat_message' ||
    op.type === 'mark_chat_seen'
  );
}

function applyOpToBlocks(
  blocks: Record<string, Block>,
  op: Op,
): Record<string, Block> {
  if (isBlocklessOp(op)) return blocks;
  if (op.type === 'rename_page') return renameReferencesInBlocks(blocks, op);
  if (op.type === 'delete_page') return deletePageFromBlocks(blocks, op);
  switch (op.type) {
    case 'create_block':
      return {
        ...blocks,
        [op.id]: {
          id: op.id,
          pageId: op.pageId,
          parentId: op.parentId,
          orderKey: op.orderKey,
          text: op.text,
          kind: 'text',
          data: null,
          collapsed: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      };
    case 'update_text':
      return patchBlock(blocks, op.id, {
        text: op.text,
        updatedAt: Date.now(),
      });
    case 'move_block':
      return patchBlock(blocks, op.id, {
        parentId: op.parentId,
        orderKey: op.orderKey,
        updatedAt: Date.now(),
      });
    case 'set_collapsed':
      // presentation state, not content: updatedAt stays untouched
      return patchBlock(blocks, op.id, { collapsed: op.collapsed });
    case 'set_kind':
      return patchBlock(blocks, op.id, {
        kind: op.kind,
        updatedAt: Date.now(),
      });
    case 'update_data':
      return patchBlock(blocks, op.id, {
        data: op.data,
        updatedAt: Date.now(),
      });
    case 'delete_block': {
      // mirror the server's cascade: drop the block and all descendants
      const doomed = subtreeIds(blocks, op.id);
      const next: Record<string, Block> = {};
      for (const block of Object.values(blocks)) {
        if (!doomed.has(block.id)) next[block.id] = block;
      }
      return next;
    }
    default: {
      // exhaustiveness: adding an Op variant is a compile error here until handled
      op satisfies never;
      return blocks;
    }
  }
}

/**
 * Chat-message counterpart of applyOpToBlocks; `blocks` is the state before
 * the op. Only chats whose messages are loaded are kept: a message for any
 * other chat arrives with its snapshot.
 */
function applyOpToChatMessages(
  messages: Record<string, ChatMessage[]>,
  blocks: Record<string, Block>,
  op: Op,
): Record<string, ChatMessage[]> {
  if (op.type === 'add_chat_message') {
    const list = messages[op.blockId];
    // idempotent like the server insert: replays and echoes store it once
    if (!list || list.some((message) => message.id === op.id)) return messages;
    const message: ChatMessage = {
      id: op.id,
      blockId: op.blockId,
      role: op.role,
      text: op.text,
      createdAt: Date.now(),
    };
    return { ...messages, [op.blockId]: [...list, message] };
  }
  // mirror the server's cascade: deleted chat blocks take their messages
  let doomed: Set<string>;
  if (op.type === 'delete_block') doomed = subtreeIds(blocks, op.id);
  else if (op.type === 'delete_page')
    doomed = new Set(
      Object.values(blocks)
        .filter((block) => block.pageId === op.id)
        .map((block) => block.id),
    );
  else return messages;
  if (!Object.keys(messages).some((id) => doomed.has(id))) return messages;
  return Object.fromEntries(
    Object.entries(messages).filter(([id]) => !doomed.has(id)),
  );
}

/**
 * Page-level counterpart of applyOpToBlocks. Deliberately not exhaustive —
 * most ops don't touch pages, so unknown ops pass through unchanged.
 */
function applyOpToPages(pages: Page[], op: Op): Page[] {
  if (op.type === 'delete_page') {
    return pages.filter((page) => page.id !== op.id);
  }
  if (op.type === 'rename_page') {
    return pages.map((page) =>
      page.id === op.id ? { ...page, title: op.title } : page,
    );
  }
  if (op.type === 'set_page_pinned') {
    return pages.map((page) =>
      page.id === op.id
        ? {
            ...page,
            pinnedOrderKey: op.orderKey,
            // unpinning clears the folder too; absent folderId means top level
            pinnedFolderId: op.orderKey === null ? null : (op.folderId ?? null),
          }
        : page,
    );
  }
  if (op.type === 'delete_pin_folder') {
    // mirror the server: the pages inside are unpinned, not deleted
    return pages.map((page) =>
      page.pinnedFolderId === op.id
        ? { ...page, pinnedOrderKey: null, pinnedFolderId: null }
        : page,
    );
  }
  if (op.type === 'create_page') {
    // emitted when a page is created offline; online, pages arrive via fetch
    if (pages.some((page) => page.id === op.id)) return pages;
    return [
      ...pages,
      {
        id: op.id,
        title: op.title,
        createdAt: Date.now(),
        pinnedOrderKey: null,
        pinnedFolderId: null,
      },
    ];
  }
  return pages;
}

/** Pin-folder counterpart of applyOpToPages, over the folder ops only. */
function applyOpToPinFolders(
  folders: PinFolder[],
  op: PinFolderOp,
): PinFolder[] {
  switch (op.type) {
    case 'create_pin_folder':
      // idempotent like the server insert: the offline queue replays ops
      if (folders.some((folder) => folder.id === op.id)) return folders;
      return [
        ...folders,
        {
          id: op.id,
          name: op.name,
          orderKey: op.orderKey,
          collapsed: false,
          createdAt: Date.now(),
        },
      ];
    case 'rename_pin_folder':
      return folders.map((folder) =>
        folder.id === op.id ? { ...folder, name: op.name } : folder,
      );
    case 'move_pin_folder':
      return folders.map((folder) =>
        folder.id === op.id ? { ...folder, orderKey: op.orderKey } : folder,
      );
    case 'set_pin_folder_collapsed':
      return folders.map((folder) =>
        folder.id === op.id ? { ...folder, collapsed: op.collapsed } : folder,
      );
    case 'delete_pin_folder':
      return folders.filter((folder) => folder.id !== op.id);
    default:
      op satisfies never;
      return folders;
  }
}

function shouldApplyPageLifecycleOp(
  pages: Page[],
  op: Extract<Op, { type: 'rename_page' | 'delete_page' }>,
): boolean {
  const page = pages.find((item) => item.id === op.id);
  if (!page) return false;
  if (op.type === 'delete_page') return page.title === op.title;
  const titleConflict = pages.some(
    (item) => item.id !== op.id && item.title === op.title,
  );
  return (
    !titleConflict && (page.title === op.oldTitle || page.title === op.title)
  );
}

export const useStore = create<OutlineState>((set) => ({
  pages: [],
  pinFolders: [],
  blocks: {},
  blockRefCounts: {},
  chatMessages: {},
  chatActivity: {},
  chatDrafts: {},
  chatSeen: {},
  focused: null,
  openDrawingId: null,
  openDocId: null,
  chatComposerFocusId: null,
  remoteEpoch: 0,
  calendarEpoch: 0,
  connectivity: 'online',
  auth: 'unknown',
  pendingCount: 0,
  setPages: (pages) => set({ pages }),
  setPinFolders: (pinFolders) => set({ pinFolders }),
  loadPageBlocks: (pageId, incoming) =>
    set((state) => {
      const next: Record<string, Block> = {};
      const replaced: string[] = [];
      for (const block of Object.values(state.blocks)) {
        if (block.pageId !== pageId) next[block.id] = block;
        else replaced.push(block.id);
      }
      for (const block of incoming) next[block.id] = block;
      return {
        blocks: next,
        blockRefCounts: adjustRefCounts(
          state.blockRefCounts,
          state.blocks,
          next,
          [...replaced, ...incoming.map((block) => block.id)],
        ),
      };
    }),
  mergeBlocks: (incoming) =>
    set((state) => {
      const next = { ...state.blocks };
      for (const block of incoming) next[block.id] = block;
      return {
        blocks: next,
        blockRefCounts: adjustRefCounts(
          state.blockRefCounts,
          state.blocks,
          next,
          incoming.map((block) => block.id),
        ),
      };
    }),
  setBlockRefCounts: (ids, counts) =>
    set((state) => {
      const next = { ...state.blockRefCounts };
      for (const id of ids) {
        const count = counts[id];
        if (count) next[id] = count;
        else delete next[id];
      }
      return { blockRefCounts: next };
    }),
  loadChatMessages: (blockId, messages) =>
    set((state) => ({
      chatMessages: { ...state.chatMessages, [blockId]: messages },
    })),
  setChatDraft: (blockId, draft) =>
    set((state) => {
      const { [blockId]: _previous, ...rest } = state.chatDrafts;
      return {
        chatDrafts: draft === null ? rest : { ...rest, [blockId]: draft },
      };
    }),
  setChatActivity: (blockId, activity) =>
    set((state) => {
      const { [blockId]: _previous, ...rest } = state.chatActivity;
      return {
        chatActivity:
          activity === null ? rest : { ...rest, [blockId]: activity },
      };
    }),
  applyOps: (ops) =>
    set((state) => {
      let blocks = state.blocks;
      let blockRefCounts = state.blockRefCounts;
      let chatMessages = state.chatMessages;
      let chatSeen = state.chatSeen;
      let pages = state.pages;
      let pinFolders = state.pinFolders;
      for (const op of ops) {
        // Match the server's stale/conflicting-op no-op behavior. If the page
        // is not local yet, the following epoch refetch is authoritative.
        if (
          (op.type === 'rename_page' || op.type === 'delete_page') &&
          !shouldApplyPageLifecycleOp(pages, op)
        ) {
          continue;
        }
        chatMessages = applyOpToChatMessages(chatMessages, blocks, op);
        if (op.type === 'mark_chat_seen')
          chatSeen = { ...chatSeen, [op.blockId]: op.messageId };
        const before = blocks;
        blocks = applyOpToBlocks(blocks, op);
        blockRefCounts = applyOpToRefCounts(blockRefCounts, before, blocks, op);
        pages = applyOpToPages(pages, op);
        if (isPinFolderOp(op)) {
          pinFolders = applyOpToPinFolders(pinFolders, op);
        }
      }
      // a collapse that hides the focused block moves focus to the collapsed
      // ancestor (Roam behavior); covers both local and remote collapses
      let focused = state.focused;
      for (const op of ops) {
        if (op.type !== 'set_collapsed' || !op.collapsed || !focused) continue;
        if (isStrictDescendant(blocks, focused.blockId, op.id))
          focused = {
            blockId: op.id,
            cursor: 'end',
            origin: focused.origin,
          };
      }
      return {
        blocks,
        blockRefCounts,
        chatMessages,
        chatSeen,
        pages,
        pinFolders,
        focused,
      };
    }),
  bumpRemoteEpoch: () =>
    set((state) => ({ remoteEpoch: state.remoteEpoch + 1 })),
  bumpCalendarEpoch: () =>
    set((state) => ({ calendarEpoch: state.calendarEpoch + 1 })),
  setConnectivity: (connectivity) => set({ connectivity }),
  setAuth: (auth) => set({ auth }),
  setPendingCount: (pendingCount) => set({ pendingCount }),
  remapPageId: (from, to) =>
    set((state) => ({
      pages: state.pages.map((page) =>
        page.id === from ? { ...page, id: to } : page,
      ),
      blocks: Object.fromEntries(
        Object.values(state.blocks).map((block) => [
          block.id,
          block.pageId === from ? { ...block, pageId: to } : block,
        ]),
      ),
    })),
  setFocus: (focused) => set({ focused }),
  setOpenDrawing: (openDrawingId) => set({ openDrawingId }),
  setOpenDoc: (openDocId) => set({ openDocId }),
  setChatComposerFocus: (chatComposerFocusId) => set({ chatComposerFocusId }),
}));
