import {
  extractBlockReferences,
  extractPageReferences,
  CLOSED_TASK_STATES,
  isOpenTaskState,
  isPageOp,
  isPinFolderOp,
  parseTask,
  removePageReferences,
  renamePageReferences,
  type Op,
  type Page,
  type PageOp,
  type TaskState,
} from '@taproot/shared';
import { eq, inArray } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import type { Store } from './db.js';
import {
  applyAddChatMessage,
  applyMarkChatSeen,
  notifyUserMessages,
  type NewUserMessage,
} from '../chat/chatOps.js';
import { applyPinFolderOp } from './pinFolderOps.js';
import { blockRefs, blocks, pages, refs, tasks } from './schema.js';

export function ensurePage(store: Store, title: string): Page {
  const existing = store.db
    .select()
    .from(pages)
    .where(eq(pages.title, title))
    .get();
  if (existing) return existing;
  const page: Page = {
    id: nanoid(),
    title,
    createdAt: Date.now(),
    pinnedOrderKey: null,
    pinnedFolderId: null,
  };
  store.db.insert(pages).values(page).run();
  return page;
}

/**
 * Re-derive the refs and block_refs indexes for one block from the page and
 * block references in its text.
 */
function updateRefs(store: Store, blockId: string, text: string) {
  store.db.delete(refs).where(eq(refs.blockId, blockId)).run();
  for (const title of extractPageReferences(text)) {
    const page = ensurePage(store, title);
    store.db
      .insert(refs)
      .values({ blockId, pageId: page.id })
      .onConflictDoNothing()
      .run();
  }
  updateBlockRefIndex(store, [{ id: blockId, text }]);
}

/** Re-derive the block_refs index for a set of changed blocks. */
function updateBlockRefIndex(store: Store, textBlocks: TextBlock[]) {
  if (textBlocks.length === 0) return;
  store.db
    .delete(blockRefs)
    .where(
      inArray(
        blockRefs.sourceBlockId,
        textBlocks.map((block) => block.id),
      ),
    )
    .run();
  const rows = textBlocks.flatMap((block) =>
    extractBlockReferences(block.text).map((targetBlockId) => ({
      sourceBlockId: block.id,
      targetBlockId,
    })),
  );
  if (rows.length > 0)
    store.db.insert(blockRefs).values(rows).onConflictDoNothing().run();
}

/**
 * A closed task (DONE/DROP) keeps the time it was first closed, also across
 * DONE ↔ DROP; an open one has none.
 */
function completedAtFor(
  state: TaskState,
  existing: { state: string; completedAt: number | null } | undefined,
): number | null {
  if (isOpenTaskState(state)) return null;
  const wasClosed =
    existing !== undefined && !isOpenTaskState(existing.state as TaskState);
  return wasClosed ? existing.completedAt : Date.now();
}

/** Re-derive the task index for one block from its task marker. */
function updateTaskIndex(store: Store, blockId: string, text: string) {
  const parsed = parseTask(text);
  if (!parsed) {
    store.db.delete(tasks).where(eq(tasks.blockId, blockId)).run();
    return;
  }
  const existing = store.db
    .select()
    .from(tasks)
    .where(eq(tasks.blockId, blockId))
    .get();
  const completedAt = completedAtFor(parsed.state, existing);
  store.db
    .insert(tasks)
    .values({ blockId, state: parsed.state, completedAt })
    .onConflictDoUpdate({
      target: tasks.blockId,
      set: { state: parsed.state, completedAt },
    })
    .run();
}

type TextBlock = { id: string; text: string };

/** Recompute refs and tasks for a set of changed blocks without N+1 reads. */
function updateDerivedIndexes(store: Store, textBlocks: TextBlock[]) {
  if (textBlocks.length === 0) return;
  const blockIds = textBlocks.map((block) => block.id);

  const pageIds = new Map(
    store.db
      .select({ id: pages.id, title: pages.title })
      .from(pages)
      .all()
      .map((page) => [page.title, page.id]),
  );
  const references = textBlocks.flatMap((block) =>
    extractPageReferences(block.text).map((title) => ({
      blockId: block.id,
      title,
    })),
  );
  const missingTitles = [
    ...new Set(
      references
        .map((reference) => reference.title)
        .filter((title) => !pageIds.has(title)),
    ),
  ];
  if (missingTitles.length > 0) {
    const missingPages = missingTitles.map((title) => ({
      id: nanoid(),
      title,
      createdAt: Date.now(),
    }));
    store.db.insert(pages).values(missingPages).run();
    for (const page of missingPages) pageIds.set(page.title, page.id);
  }

  store.db.delete(refs).where(inArray(refs.blockId, blockIds)).run();
  if (references.length > 0) {
    store.db
      .insert(refs)
      .values(
        references.map(({ blockId, title }) => ({
          blockId,
          pageId: pageIds.get(title)!,
        })),
      )
      .onConflictDoNothing()
      .run();
  }

  const existingTasks = new Map(
    store.db
      .select()
      .from(tasks)
      .where(inArray(tasks.blockId, blockIds))
      .all()
      .map((task) => [task.blockId, task]),
  );
  const indexedTasks = textBlocks.flatMap((block) => {
    const parsed = parseTask(block.text);
    if (!parsed) return [];
    const existing = existingTasks.get(block.id);
    return [
      {
        blockId: block.id,
        state: parsed.state,
        completedAt: completedAtFor(parsed.state, existing),
      },
    ];
  });
  store.db.delete(tasks).where(inArray(tasks.blockId, blockIds)).run();
  if (indexedTasks.length > 0) {
    store.db.insert(tasks).values(indexedTasks).run();
  }
  updateBlockRefIndex(store, textBlocks);
}

/**
 * Rebuild refs (creating missing target pages without an N+1 page lookup)
 * and block_refs.
 */
function reindexRefs(store: Store, textBlocks: TextBlock[]) {
  const pageIds = new Map(
    (
      store.sqlite.prepare('SELECT id, title FROM pages').all() as {
        id: string;
        title: string;
      }[]
    ).map((page) => [page.title, page.id]),
  );
  const references = textBlocks.flatMap((block) =>
    extractPageReferences(block.text).map((title) => ({
      blockId: block.id,
      title,
    })),
  );
  const insertPage = store.sqlite.prepare(
    'INSERT INTO pages (id, title, created_at) VALUES (?, ?, ?)',
  );
  for (const { title } of references) {
    if (pageIds.has(title)) continue;
    const id = nanoid();
    insertPage.run(id, title, Date.now());
    pageIds.set(title, id);
  }

  store.sqlite.prepare('DELETE FROM refs').run();
  const insertRef = store.sqlite.prepare(
    'INSERT INTO refs (block_id, page_id) VALUES (?, ?)',
  );
  for (const { blockId, title } of references) {
    insertRef.run(blockId, pageIds.get(title)!);
  }

  store.sqlite.prepare('DELETE FROM block_refs').run();
  const insertBlockRef = store.sqlite.prepare(
    'INSERT INTO block_refs (source_block_id, target_block_id) VALUES (?, ?)',
  );
  for (const block of textBlocks) {
    for (const targetId of extractBlockReferences(block.text)) {
      insertBlockRef.run(block.id, targetId);
    }
  }
}

/**
 * Reconcile the derived indexes with text blocks at startup. Refs can be
 * rebuilt wholesale; tasks are diffed so completedAt survives restarts.
 * The exported name is retained for callers from before refs needed backfill.
 */
export function reindexTasks(store: Store) {
  store.sqlite.transaction(() => {
    const textBlocks = store.sqlite
      // the kinds hasTextContent() accepts: text blocks and chat titles
      .prepare("SELECT id, text FROM blocks WHERE kind IN ('text', 'chat')")
      .all() as TextBlock[];
    reindexRefs(store, textBlocks);

    const parsed = new Map<string, TaskState>();
    for (const { id, text } of textBlocks) {
      const task = parseTask(text);
      if (task) parsed.set(id, task.state);
    }

    const indexed = store.sqlite
      .prepare('SELECT block_id AS blockId FROM tasks')
      .all() as { blockId: string }[];
    const deleteStale = store.sqlite.prepare(
      'DELETE FROM tasks WHERE block_id = ?',
    );
    for (const { blockId } of indexed) {
      if (!parsed.has(blockId)) deleteStale.run(blockId);
    }

    const closed = CLOSED_TASK_STATES.map((state) => `'${state}'`).join(', ');
    const upsert = store.sqlite.prepare(`
      INSERT INTO tasks (block_id, state, completed_at)
      VALUES (@blockId, @state, @completedAt)
      ON CONFLICT(block_id) DO UPDATE SET
        state = excluded.state,
        completed_at = CASE
          WHEN excluded.state NOT IN (${closed}) THEN NULL
          WHEN tasks.state IN (${closed}) THEN tasks.completed_at
          ELSE excluded.completed_at
        END
    `);
    const now = Date.now();
    for (const [blockId, state] of parsed) {
      upsert.run({
        blockId,
        state,
        completedAt: isOpenTaskState(state) ? null : now,
      });
    }
  })();
}

function wouldCreateCycle(
  store: Store,
  blockId: string,
  newParentId: string | null,
): boolean {
  let current = newParentId;
  while (current) {
    if (current === blockId) return true;
    const row = store.db
      .select({ parentId: blocks.parentId })
      .from(blocks)
      .where(eq(blocks.id, current))
      .get();
    current = row?.parentId ?? null;
  }
  return false;
}

function applyRenamePage(
  store: Store,
  op: Extract<Op, { type: 'rename_page' }>,
  now: number,
) {
  const currentPage = store.db
    .select()
    .from(pages)
    .where(eq(pages.id, op.id))
    .get();
  // oldTitle makes the op idempotent and prevents a stale offline replay from
  // undoing a rename that reached the server first.
  if (!currentPage || currentPage.title !== op.oldTitle) return;
  const titleOwner = store.db
    .select({ id: pages.id })
    .from(pages)
    .where(eq(pages.title, op.title))
    .get();
  if (titleOwner && titleOwner.id !== op.id) return;

  const referencingBlocks = store.db
    .select({ id: blocks.id, text: blocks.text })
    .from(refs)
    .innerJoin(blocks, eq(refs.blockId, blocks.id))
    .where(eq(refs.pageId, op.id))
    .all();
  const renamedBlocks = referencingBlocks.flatMap((block) => {
    const text = renamePageReferences(block.text, currentPage.title, op.title);
    return text === block.text ? [] : [{ id: block.id, text }];
  });

  store.db
    .update(pages)
    .set({ title: op.title })
    .where(eq(pages.id, op.id))
    .run();
  const updateBlock = store.sqlite.prepare(
    'UPDATE blocks SET text = ?, updated_at = ? WHERE id = ?',
  );
  for (const block of renamedBlocks) {
    updateBlock.run(block.text, now, block.id);
  }
  updateDerivedIndexes(store, renamedBlocks);
}

function applyDeletePage(
  store: Store,
  op: Extract<Op, { type: 'delete_page' }>,
  now: number,
) {
  const currentPage = store.db
    .select({ title: pages.title })
    .from(pages)
    .where(eq(pages.id, op.id))
    .get();
  if (!currentPage || currentPage.title !== op.title) return;

  const referencingBlocks = store.db
    .select({ id: blocks.id, pageId: blocks.pageId, text: blocks.text })
    .from(refs)
    .innerJoin(blocks, eq(refs.blockId, blocks.id))
    .where(eq(refs.pageId, op.id))
    .all();
  const changedBlocks = referencingBlocks.flatMap((block) => {
    if (block.pageId === op.id) return [];
    const text = removePageReferences(block.text, currentPage.title);
    return text === block.text ? [] : [{ id: block.id, text }];
  });

  const updateBlock = store.sqlite.prepare(
    'UPDATE blocks SET text = ?, updated_at = ? WHERE id = ?',
  );
  for (const block of changedBlocks) {
    updateBlock.run(block.text, now, block.id);
  }
  updateDerivedIndexes(store, changedBlocks);
  store.db.delete(pages).where(eq(pages.id, op.id)).run();
}

function applyPageOp(store: Store, op: PageOp, now: number) {
  switch (op.type) {
    case 'create_page':
      store.db
        .insert(pages)
        .values({ id: op.id, title: op.title, createdAt: now })
        .onConflictDoNothing()
        .run();
      break;
    case 'rename_page':
      applyRenamePage(store, op, now);
      break;
    case 'delete_page':
      applyDeletePage(store, op, now);
      break;
    case 'set_page_pinned':
      store.db
        .update(pages)
        .set({
          pinnedOrderKey: op.orderKey,
          // an unpinned page never keeps a stale folder; absent folderId
          // (ops queued before folders existed) means top level
          pinnedFolderId: op.orderKey === null ? null : (op.folderId ?? null),
        })
        .where(eq(pages.id, op.id))
        .run();
      break;
    default:
      op satisfies never;
  }
}

function applyOp(store: Store, op: Op, newUserMessages: NewUserMessage[]) {
  const now = Date.now();
  if (isPinFolderOp(op)) {
    applyPinFolderOp(store, op);
    return;
  }
  if (isPageOp(op)) {
    applyPageOp(store, op, now);
    return;
  }
  switch (op.type) {
    case 'create_block': {
      store.db
        .insert(blocks)
        .values({
          id: op.id,
          pageId: op.pageId,
          parentId: op.parentId,
          orderKey: op.orderKey,
          text: op.text,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();
      updateRefs(store, op.id, op.text);
      updateTaskIndex(store, op.id, op.text);
      break;
    }
    case 'update_text': {
      const { changes } = store.db
        .update(blocks)
        .set({ text: op.text, updatedAt: now })
        .where(eq(blocks.id, op.id))
        .run();
      // The block is gone (deleted here or on another client while this op sat
      // in an offline queue). The edit is dropped, and so are its derived rows
      // — writing refs/tasks for a missing block violates their foreign keys
      // and would fail the whole batch.
      if (changes === 0) break;
      updateRefs(store, op.id, op.text);
      updateTaskIndex(store, op.id, op.text);
      break;
    }
    case 'move_block': {
      if (wouldCreateCycle(store, op.id, op.parentId)) break;
      store.db
        .update(blocks)
        .set({ parentId: op.parentId, orderKey: op.orderKey, updatedAt: now })
        .where(eq(blocks.id, op.id))
        .run();
      break;
    }
    case 'delete_block': {
      // children and refs cascade via foreign keys
      store.db.delete(blocks).where(eq(blocks.id, op.id)).run();
      break;
    }
    case 'set_collapsed': {
      // presentation state, not content: updatedAt stays untouched
      store.db
        .update(blocks)
        .set({ collapsed: op.collapsed })
        .where(eq(blocks.id, op.id))
        .run();
      break;
    }
    case 'set_kind': {
      store.db
        .update(blocks)
        .set({ kind: op.kind, updatedAt: now })
        .where(eq(blocks.id, op.id))
        .run();
      break;
    }
    case 'update_data': {
      // data is an opaque payload — deliberately no updateRefs/updateTaskIndex:
      // a drawing whose scene JSON contains "[[foo]]" or "TODO" must not
      // pollute the derived indexes
      store.db
        .update(blocks)
        .set({ data: op.data, updatedAt: now })
        .where(eq(blocks.id, op.id))
        .run();
      break;
    }
    case 'add_chat_message': {
      applyAddChatMessage(store, op, now, newUserMessages);
      break;
    }
    case 'mark_chat_seen': {
      applyMarkChatSeen(store, op);
      break;
    }
    default: {
      // exhaustiveness: adding an Op variant is a compile error here until handled
      op satisfies never;
      break;
    }
  }
}

export function applyOps(store: Store, ops: Op[]) {
  const newUserMessages: NewUserMessage[] = [];
  store.sqlite.transaction(() => {
    for (const op of ops) applyOp(store, op, newUserMessages);
  })();
  // after the commit: listeners only ever see stored messages
  notifyUserMessages(store, newUserMessages);
}

/**
 * Replace a doc block's markdown from the HTTP API. Refuses blocks that are
 * missing or not kind 'doc' (returns null → 404) so the endpoint can never
 * stomp a drawing scene or a text block's data. Returns the applied ops for
 * the route layer to broadcast.
 */
export function saveDocMarkdown(
  store: Store,
  blockId: string,
  markdown: string,
): Op[] | null {
  const block = store.db
    .select({ kind: blocks.kind })
    .from(blocks)
    .where(eq(blocks.id, blockId))
    .get();
  if (!block || block.kind !== 'doc') return null;
  const ops: Op[] = [{ type: 'update_data', id: blockId, data: markdown }];
  applyOps(store, ops);
  return ops;
}
