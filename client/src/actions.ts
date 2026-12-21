import {
  advanceRecurringTask,
  assignTaskPage,
  CHAT_USER_MESSAGE_MAX,
  chatTitleFromMessage,
  isOpenTaskState,
  parseTask,
  rescheduleTask as rescheduleTaskText,
  scheduleTask as scheduleTaskText,
  withTaskState,
  type Op,
  type TaskState,
  type TaskTime,
} from '@taproot/shared';
import { generateKeyBetween } from 'fractional-indexing';
import { nanoid } from 'nanoid';
import {
  enqueueOps,
  setPendingTextProvider,
  whenSynced,
} from '@/lib/offline/sync';
import {
  childrenOf,
  hasChildren,
  orderKeyForMove,
  siblingsOf,
  visibleOrder,
  type OutlineCtx,
} from '@/lib/outline';
import { appendPinKey, resolvePinDrop } from '@/lib/pinTree';
import { useStore } from '@/store';

/** apply ops optimistically and queue them for the server */
function dispatch(ops: Op[]) {
  void dispatchQueued(ops);
}

/** dispatch, resolving once the batch is in the queue */
function dispatchQueued(ops: Op[]): Promise<void> {
  useStore.getState().applyOps(ops);
  return enqueueOps(ops);
}

// --- text updates: applied locally per keystroke, sent to the server debounced ---

const pendingText = new Map<string, string>();
let textTimer: ReturnType<typeof setTimeout> | null = null;

export function updateText(blockId: string, text: string) {
  useStore.getState().applyOps([{ type: 'update_text', id: blockId, text }]);
  pendingText.set(blockId, text);
  if (textTimer) clearTimeout(textTimer);
  textTimer = setTimeout(flushText, 400);
}

export function flushText() {
  if (textTimer) {
    clearTimeout(textTimer);
    textTimer = null;
  }
  if (pendingText.size === 0) return;
  const ops: Op[] = [...pendingText.entries()].map(([id, text]) => ({
    type: 'update_text',
    id,
    text,
  }));
  pendingText.clear();
  void enqueueOps(ops);
}

// snapshot installs overlay the debounce buffer so a refetch that lands
// inside the 400 ms window can't clobber what's being typed
setPendingTextProvider(() =>
  [...pendingText.entries()].map(([id, text]) => ({
    type: 'update_text',
    id,
    text,
  })),
);

// flush the debounce buffer when the tab goes to the background — otherwise
// closing the tab within 400 ms of typing would drop the buffered text
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushText();
});

/**
 * State-menu pick: set the task marker (null removes it). Closing an open
 * recurring task (<every ...>) — DONE or DROP — also spawns the next instance
 * as the following sibling, its date link advanced and its open state kept.
 * Only the state menu and checkbox recur — Mod-Enter cycling stays a plain
 * text edit, so accidental cycles don't multiply tasks. Reopening does not
 * retract a spawned instance. Returns the spawned instance's id (null when
 * none), so views whose task membership comes from a fetch can show it
 * before the next refetch.
 */
export function setTaskState(
  blockId: string,
  state: TaskState | null,
): string | null {
  const { blocks } = useStore.getState();
  const block = blocks[blockId];
  if (!block) return null;
  const parsed = parseTask(block.text);
  if (parsed?.state === state) return null;
  const completing =
    parsed !== null &&
    isOpenTaskState(parsed.state) &&
    state !== null &&
    !isOpenTaskState(state);
  const text = withTaskState(block.text, state);
  flushText();
  const ops: Op[] = [{ type: 'update_text', id: blockId, text }];
  const nextText = completing ? advanceRecurringTask(block.text) : null;
  let nextId: string | null = null;
  if (nextText !== null) {
    nextId = nanoid();
    const siblings = siblingsOf(blocks, block);
    const index = siblings.findIndex((b) => b.id === blockId);
    ops.push({
      type: 'create_block',
      id: nextId,
      pageId: block.pageId,
      parentId: block.parentId,
      orderKey: generateKeyBetween(
        block.orderKey,
        siblings[index + 1]?.orderKey ?? null,
      ),
      text: nextText,
    });
  }
  dispatch(ops);
  return nextId;
}

/**
 * Checkbox click and the Tasks-page X/D keys: complete an open task, reopen
 * a closed one as TODO (only defined for blocks that are tasks).
 */
export function toggleTaskCheckbox(blockId: string): string | null {
  const block = useStore.getState().blocks[blockId];
  const state = block ? parseTask(block.text)?.state : undefined;
  if (state === undefined) return null;
  return setTaskState(blockId, isOpenTaskState(state) ? 'DONE' : 'TODO');
}

/**
 * Date-pill pick: rewrite the task's due-date link to `title` (null removes
 * it). A plain update_text op, so refs/tasks indexes follow automatically.
 */
export function rescheduleTask(blockId: string, title: string | null) {
  const block = useStore.getState().blocks[blockId];
  if (!block) return;
  const text = rescheduleTaskText(block.text, title);
  if (text === block.text) return;
  flushText();
  dispatch([{ type: 'update_text', id: blockId, text }]);
}

/**
 * Calendar move/resize: put the task on `title` at `time` (null = date-only).
 * One update_text op; false when the text is already scheduled that way.
 */
export function scheduleTask(
  blockId: string,
  title: string,
  time: TaskTime | null,
): boolean {
  const block = useStore.getState().blocks[blockId];
  if (!block) return false;
  const text = scheduleTaskText(block.text, title, time);
  if (text === block.text) return false;
  flushText();
  dispatch([{ type: 'update_text', id: blockId, text }]);
  return true;
}

/**
 * Triage: file the task under a page by appending a wikilink. The server
 * auto-creates the referenced page when the op lands (ensurePage).
 */
export function assignTaskToPage(blockId: string, title: string) {
  const block = useStore.getState().blocks[blockId];
  if (!block) return;
  const text = assignTaskPage(block.text, title);
  if (text === block.text) return;
  flushText();
  dispatch([{ type: 'update_text', id: blockId, text }]);
}

/** Rename the page and every exact wikilink/tag that refers to it. */
export function renamePage(pageId: string, title: string): boolean {
  const trimmed = title.trim();
  const { pages } = useStore.getState();
  const page = pages.find((item) => item.id === pageId);
  if (
    !page ||
    !trimmed ||
    trimmed === page.title ||
    pages.some((item) => item.id !== pageId && item.title === trimmed)
  ) {
    return false;
  }
  flushText();
  dispatch([
    {
      type: 'rename_page',
      id: pageId,
      oldTitle: page.title,
      title: trimmed,
    },
  ]);
  return true;
}

/** Delete a page, its blocks, and convert incoming references to plain text. */
export function deletePage(pageId: string): boolean {
  const page = useStore.getState().pages.find((item) => item.id === pageId);
  if (!page) return false;
  flushText();
  dispatch([{ type: 'delete_page', id: pageId, title: page.title }]);
  return true;
}

/** Pin appends at the end of the top level; unpin clears the key and the folder. */
export function togglePagePinned(pageId: string) {
  const { pages, pinFolders } = useStore.getState();
  const page = pages.find((p) => p.id === pageId);
  if (!page) return;
  if (page.pinnedOrderKey !== null) {
    dispatch([{ type: 'set_page_pinned', id: pageId, orderKey: null }]);
    return;
  }
  dispatch([
    {
      type: 'set_page_pinned',
      id: pageId,
      orderKey: appendPinKey(pages, pinFolders, null),
      folderId: null,
    },
  ]);
}

/** Drag reorder inside the pinned tree: `overId` is the row the drag ended on. */
export function movePinnedItem(activeId: string, overId: string) {
  const { pages, pinFolders } = useStore.getState();
  const ops = resolvePinDrop(pages, pinFolders, activeId, overId);
  if (ops.length > 0) dispatch(ops);
}

/** Pin a page at this location, or move an existing pin there. */
export function pinPageToFolder(pageId: string, folderId: string | null) {
  const { pages, pinFolders } = useStore.getState();
  const page = pages.find((p) => p.id === pageId);
  if (!page) return;
  if (
    page.pinnedOrderKey !== null &&
    (page.pinnedFolderId ?? null) === folderId
  )
    return;
  dispatch([
    {
      type: 'set_page_pinned',
      id: pageId,
      orderKey: appendPinKey(pages, pinFolders, folderId),
      folderId,
    },
  ]);
}

// --- pin folders ---

/** Creates an empty folder at the end of the pinned section; returns its id. */
export function createPinFolder(name: string): string {
  const { pages, pinFolders } = useStore.getState();
  const id = nanoid();
  dispatch([
    {
      type: 'create_pin_folder',
      id,
      name,
      orderKey: appendPinKey(pages, pinFolders, null),
    },
  ]);
  return id;
}

export function renamePinFolder(folderId: string, name: string) {
  const trimmed = name.trim();
  const folder = useStore.getState().pinFolders.find((f) => f.id === folderId);
  if (!folder || !trimmed || folder.name === trimmed) return;
  dispatch([{ type: 'rename_pin_folder', id: folderId, name: trimmed }]);
}

/** Unpins the pages inside; the folder holds no content of its own. */
export function deletePinFolder(folderId: string) {
  dispatch([{ type: 'delete_pin_folder', id: folderId }]);
}

export function setPinFolderCollapsed(folderId: string, collapsed: boolean) {
  const folder = useStore.getState().pinFolders.find((f) => f.id === folderId);
  if (!folder || folder.collapsed === collapsed) return;
  dispatch([{ type: 'set_pin_folder_collapsed', id: folderId, collapsed }]);
}

/** Chevron click / Mod-ArrowUp / Mod-ArrowDown: hide or show a block's children. */
export function setCollapsed(blockId: string, collapsed: boolean) {
  const { blocks } = useStore.getState();
  const block = blocks[blockId];
  if (!block || block.collapsed === collapsed) return;
  if (collapsed && !hasChildren(blocks, blockId)) return;
  flushText();
  dispatch([{ type: 'set_collapsed', id: blockId, collapsed }]);
}

// --- structural edits ---

/** Enter: split the block at the cursor; text after the cursor moves to the new block. */
export function splitBlock(blockId: string, cursor: number, _ctx: OutlineCtx) {
  const { blocks, setFocus } = useStore.getState();
  const block = blocks[blockId];
  if (!block) return;

  const before = block.text.slice(0, cursor);
  const after = block.text.slice(cursor);
  const newId = nanoid();

  let parentId: string | null;
  let orderKey: string;
  if (hasChildren(blocks, blockId) && !block.collapsed) {
    // keep children attached to their text: new block becomes the first child
    // (unless collapsed — then it becomes a visible next sibling instead)
    parentId = blockId;
    const kids = childrenOf(blocks, block.pageId, blockId);
    orderKey = generateKeyBetween(null, kids[0]?.orderKey ?? null);
  } else {
    parentId = block.parentId;
    const siblings = siblingsOf(blocks, block);
    const index = siblings.findIndex((b) => b.id === blockId);
    orderKey = generateKeyBetween(
      block.orderKey,
      siblings[index + 1]?.orderKey ?? null,
    );
  }

  pendingText.delete(blockId);
  flushText();
  dispatch([
    { type: 'update_text', id: blockId, text: before },
    {
      type: 'create_block',
      id: newId,
      pageId: block.pageId,
      parentId,
      orderKey,
      text: after,
    },
  ]);
  setFocus({ blockId: newId, cursor: 'start', origin: _ctx.origin });
}

/** Tab: become the last child of the previous sibling. */
export function indentBlock(blockId: string, cursor: number, _ctx: OutlineCtx) {
  const { blocks, setFocus } = useStore.getState();
  const block = blocks[blockId];
  if (!block) return;
  const siblings = siblingsOf(blocks, block);
  const index = siblings.findIndex((b) => b.id === blockId);
  const prev = siblings[index - 1];
  if (!prev) return;

  const newSiblings = childrenOf(blocks, block.pageId, prev.id);
  const orderKey = generateKeyBetween(
    newSiblings[newSiblings.length - 1]?.orderKey ?? null,
    null,
  );
  flushText();
  dispatch([
    // auto-expand a collapsed new parent so the indented block stays visible
    ...(prev.collapsed
      ? [{ type: 'set_collapsed', id: prev.id, collapsed: false } as const]
      : []),
    { type: 'move_block', id: blockId, parentId: prev.id, orderKey },
  ]);
  setFocus({ blockId, cursor, origin: _ctx.origin });
}

/** Shift-Tab: become the sibling right after the current parent. */
export function outdentBlock(
  blockId: string,
  cursor: number,
  ctx: OutlineCtx,
): boolean {
  const { blocks, setFocus } = useStore.getState();
  const block = blocks[blockId];
  if (!block) return false;
  // already top-level of the current view (page root or zoom root)
  if (block.parentId === null || block.parentId === ctx.rootParentId)
    return false;
  const parent = blocks[block.parentId];
  if (!parent) return false;

  const parentSiblings = siblingsOf(blocks, parent);
  const parentIndex = parentSiblings.findIndex((b) => b.id === parent.id);
  const orderKey = generateKeyBetween(
    parent.orderKey,
    parentSiblings[parentIndex + 1]?.orderKey ?? null,
  );
  flushText();
  dispatch([
    { type: 'move_block', id: blockId, parentId: parent.parentId, orderKey },
  ]);
  setFocus({ blockId, cursor, origin: ctx.origin });
  return true;
}

/** Drag and drop: move a block (with its subtree) after `afterId` under `parentId` (null afterId = first child). */
export function moveBlockTo(
  blockId: string,
  parentId: string | null,
  afterId: string | null,
) {
  const orderKey = orderKeyForMove(
    useStore.getState().blocks,
    blockId,
    parentId,
    afterId,
  );
  if (orderKey === null) return;
  flushText();
  dispatch([{ type: 'move_block', id: blockId, parentId, orderKey }]);
}

/** Delete a block (subtree cascades), focusing the previous visible block. */
export function deleteBlock(blockId: string, ctx: OutlineCtx) {
  const { blocks, setFocus } = useStore.getState();
  const order = visibleOrder(blocks, ctx);
  const index = order.findIndex((b) => b.id === blockId);
  const prev = index > 0 ? order[index - 1] : null;

  pendingText.delete(blockId);
  flushText();
  dispatch([{ type: 'delete_block', id: blockId }]);
  setFocus(
    prev ? { blockId: prev.id, cursor: 'end', origin: ctx.origin } : null,
  );
}

/** Backspace at position 0: delete the block if it is empty and childless. */
export function deleteEmptyBlock(blockId: string, ctx: OutlineCtx): boolean {
  const { blocks } = useStore.getState();
  const block = blocks[blockId];
  if (!block) return false;
  if (block.text !== '' || hasChildren(blocks, blockId)) return false;
  deleteBlock(blockId, ctx);
  return true;
}

// --- drawing blocks ---

/** '/draw' + Enter: turn the block into a drawing and start drawing. */
export function convertToDrawing(blockId: string, origin?: string) {
  const { blocks, setFocus, setOpenDrawing } = useStore.getState();
  if (!blocks[blockId]) return;
  pendingText.delete(blockId);
  flushText();
  dispatch([
    { type: 'update_text', id: blockId, text: '' },
    { type: 'set_kind', id: blockId, kind: 'drawing' },
  ]);
  setFocus({ blockId, cursor: 'end', origin });
  setOpenDrawing(blockId);
}

/** Persist a drawing's scene JSON (the editor debounces its calls). */
export function saveDrawing(blockId: string, data: string) {
  dispatch([{ type: 'update_data', id: blockId, data }]);
}

// --- doc blocks ---

/** '/write' + Enter: turn the block into a markdown doc and start writing. */
export function convertToDoc(blockId: string, origin?: string) {
  const { blocks, setFocus, setOpenDoc } = useStore.getState();
  if (!blocks[blockId]) return;
  pendingText.delete(blockId);
  flushText();
  dispatch([
    { type: 'update_text', id: blockId, text: '' },
    { type: 'set_kind', id: blockId, kind: 'doc' },
  ]);
  setFocus({ blockId, cursor: 'end', origin });
  setOpenDoc(blockId);
}

/** Persist a doc's raw markdown (the editor debounces its calls). */
export function saveDoc(blockId: string, markdown: string) {
  dispatch([{ type: 'update_data', id: blockId, data: markdown }]);
}

// --- chat blocks ---

/**
 * '/chat': turn the block into a chat. `title` is what the block keeps once
 * the command text is gone (usually nothing: the first message names it).
 * Opening the chat is the caller's job — where depends on the viewport.
 */
export function convertToChat(blockId: string, title: string) {
  const { blocks, setFocus } = useStore.getState();
  if (!blocks[blockId]) return;
  pendingText.delete(blockId);
  flushText();
  dispatch([
    { type: 'update_text', id: blockId, text: title },
    { type: 'set_kind', id: blockId, kind: 'chat' },
  ]);
  // the chat's composer takes focus, not the outline row
  setFocus(null);
}

/**
 * "New chat": an untitled chat as the last top-level block of a page whose
 * blocks are loaded. Resolves with its id once the server has stored it, so
 * views that load the chat from the server (its route) find it.
 */
export async function appendChat(pageId: string): Promise<string> {
  const { blocks } = useStore.getState();
  const existing = childrenOf(blocks, pageId, null);
  const orderKey = generateKeyBetween(
    existing[existing.length - 1]?.orderKey ?? null,
    null,
  );
  const id = nanoid();
  flushText();
  await dispatchQueued([
    { type: 'create_block', id, pageId, parentId: null, orderKey, text: '' },
    { type: 'set_kind', id, kind: 'chat' },
  ]);
  await whenSynced();
  return id;
}

/**
 * Send a user message. An untitled chat takes its title from the message.
 * The server delivers it to the assistant once the op is stored (and marks
 * the chat working), so there's nothing else to do here. False when the
 * message is blank or over the limit.
 */
export function sendChatMessage(blockId: string, text: string): boolean {
  const message = text.trim();
  const block = useStore.getState().blocks[blockId];
  if (block?.kind !== 'chat') return false;
  if (message === '' || message.length > CHAT_USER_MESSAGE_MAX) return false;
  flushText();
  const ops: Op[] = [];
  if (block.text.trim() === '') {
    const title = chatTitleFromMessage(message);
    if (title !== '')
      ops.push({ type: 'update_text', id: blockId, text: title });
  }
  ops.push({
    type: 'add_chat_message',
    id: nanoid(),
    blockId,
    role: 'user',
    text: message,
  });
  dispatch(ops);
  return true;
}

/**
 * The user has read a chat up to this reply, which clears its "needs
 * attention" everywhere. Touches no block text, so no flushText().
 */
export function markChatSeen(blockId: string, messageId: string) {
  dispatch([{ type: 'mark_chat_seen', blockId, messageId }]);
}

/** Arrow navigation across blocks. dir -1 = previous, 1 = next in visible order. */
export function focusNeighbor(
  blockId: string,
  dir: -1 | 1,
  ctx: OutlineCtx,
  cursor: 'start' | 'end',
): boolean {
  const { blocks, setFocus } = useStore.getState();
  const order = visibleOrder(blocks, ctx);
  const index = order.findIndex((b) => b.id === blockId);
  const target = order[index + dir];
  if (!target) return false;
  setFocus({ blockId: target.id, cursor, origin: ctx.origin });
  return true;
}

/** Append an empty block at the end of the current view's top level and focus it. */
export function appendBlock(ctx: OutlineCtx) {
  const { blocks, setFocus } = useStore.getState();
  const existing = childrenOf(blocks, ctx.pageId, ctx.rootParentId);
  const orderKey = generateKeyBetween(
    existing[existing.length - 1]?.orderKey ?? null,
    null,
  );
  const id = nanoid();
  flushText();
  dispatch([
    {
      type: 'create_block',
      id,
      pageId: ctx.pageId,
      parentId: ctx.rootParentId,
      orderKey,
      text: '',
    },
  ]);
  setFocus({ blockId: id, cursor: 'start', origin: ctx.origin });
}
