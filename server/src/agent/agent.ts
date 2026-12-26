import {
  buildPinTree,
  CLOSED_TASK_STATES,
  isDailyTitle,
  OPEN_TASK_STATES,
  suggestDailyTitles,
  todayTitle,
  type Block,
  type ChatListItem,
  type LinkedRefGroup,
  type Op,
  type Page,
} from '@taproot/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  DATE_VOCABULARY,
  fail,
  isFailure,
  type AgentBlockNode,
  type AgentBlockPayload,
  type AgentBlockRefsPayload,
  type AgentChatListPayload,
  type AgentChatPayload,
  type AgentFailure,
  type AgentJournalPayload,
  type AgentOverview,
  type AgentPagePayload,
  type AgentPageRefsPayload,
  type AgentPageTasksPayload,
  type AgentRefGroup,
  type AgentSearchPayload,
  type AgentTaskGroup,
  type AgentTaskStateFilter,
  type AgentWrite,
  type PageTarget,
} from './agentSchemas.js';
import { zonedIso, zonedToday } from '../core/zonedTime.js';
import { getChatTranscript, listChats } from '../chat/chatQueries.js';
import type { Store } from '../core/db.js';
import { blockRefSources } from '../core/blockRefQueries.js';
import { applyOps } from '../core/ops.js';
import {
  childrenMap,
  getJournal,
  getTaskGroups,
  getZoomPayload,
  groupByPage,
  linkedRefGroups,
  listPages,
  listPinFolders,
} from '../core/queries.js';
import { blocks, pages, refs, tasks } from '../core/schema.js';

// ---------------------------------------------------------------------------
// Read side of the agent API: high-level, title-addressed functions for AI
// agents talking plain HTTP (write side: agentWrites.ts, shapes:
// agentSchemas.ts). Every write still goes through applyOps (invariant 1);
// these functions only assemble ops (generating ids and order keys so agents
// never have to) and return them for the route layer to broadcast.
// ---------------------------------------------------------------------------

/** Code-point comparison — locale collation misorders mixed-case keys. */
const byOrderKey = (a: Block, b: Block) =>
  a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0;

/**
 * Nest a flat block list into agent trees. Roots are the given ids (in that
 * order) or, when omitted, the blocks with parentId null sorted by orderKey.
 */
function toTrees(list: Block[], rootIds?: string[]): AgentBlockNode[] {
  const byId = new Map(list.map((b) => [b.id, b]));
  const map = childrenMap(list);
  const build = (block: Block): AgentBlockNode => {
    const node: AgentBlockNode = { id: block.id, text: block.text };
    if (block.kind !== 'text') node.kind = block.kind;
    const children = (map.get(block.id) ?? []).slice().sort(byOrderKey);
    if (children.length > 0) node.children = children.map(build);
    return node;
  };
  const roots = rootIds
    ? rootIds.flatMap((id) => byId.get(id) ?? [])
    : (map.get(null) ?? []).slice().sort(byOrderKey);
  return roots.map(build);
}

/** The tasks.state condition for a page-tasks filter; undefined matches all. */
function taskStateCondition(state: AgentTaskStateFilter) {
  if (state === 'all') return undefined;
  if (state === 'open') return inArray(tasks.state, OPEN_TASK_STATES);
  if (state === 'closed') return inArray(tasks.state, CLOSED_TASK_STATES);
  return eq(tasks.state, state);
}

const toRefGroups = (groups: LinkedRefGroup[]): AgentRefGroup[] =>
  groups.map((group) => ({
    pageTitle: group.page.title,
    blocks: toTrees(group.blocks, group.rootIds),
  }));

/**
 * Time-scope a page's linked references to its timeline from `since` on:
 * drop date-titled source groups older than the YYYY-MM-DD `since` (inclusive
 * — the boundary day stays), while non-date-titled groups (which aren't part
 * of the timeline) always pass through. ISO date titles sort chronologically
 * as strings, so a lexicographic compare is the date compare.
 */
const refGroupsSince = (
  groups: LinkedRefGroup[],
  since: string | undefined,
): LinkedRefGroup[] =>
  since === undefined
    ? groups
    : groups.filter(
        (group) => !isDailyTitle(group.page.title) || group.page.title >= since,
      );

/** Resolve a {title | date} target to an exact page title (no page lookup). */
export function resolveTargetTitle(
  target: PageTarget,
  now: Date,
): string | AgentFailure<400> {
  const title = target.title?.trim();
  const date = target.date?.trim();
  if ((title ? 1 : 0) + (date ? 1 : 0) !== 1) {
    return fail(400, "pass exactly one of 'title' or 'date'");
  }
  if (title) return title;
  const suggestion = suggestDailyTitles(date!, now)[0];
  if (!suggestion) {
    return fail(400, `cannot resolve date '${date}' — use ${DATE_VOCABULARY}`);
  }
  return suggestion.title;
}

export const getPageByTitle = (store: Store, title: string): Page | undefined =>
  store.db.select().from(pages).where(eq(pages.title, title)).get();

export const getBlock = (store: Store, id: string): Block | undefined =>
  store.db.select().from(blocks).where(eq(blocks.id, id)).get();

export const pageTitleOf = (store: Store, pageId: string): string =>
  store.db.select().from(pages).where(eq(pages.id, pageId)).get()!.title;

export const blockNotFound = (id: string): AgentFailure<404> =>
  fail(
    404,
    `block '${id}' not found — ids come from GET page, GET tasks, or GET search`,
  );

export function siblingRows(
  store: Store,
  pageId: string,
  parentId: string | null,
): { id: string; orderKey: string }[] {
  return store.db
    .select({ id: blocks.id, orderKey: blocks.orderKey })
    .from(blocks)
    .where(
      and(
        eq(blocks.pageId, pageId),
        parentId === null
          ? isNull(blocks.parentId)
          : eq(blocks.parentId, parentId),
      ),
    )
    .orderBy(asc(blocks.orderKey))
    .all();
}

const pageRef = (page: Page) => ({ id: page.id, title: page.title });

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function agentOverview(
  store: Store,
  now: Date = zonedToday(),
): AgentOverview {
  const counts = new Map(
    store.db
      .select({ pageId: blocks.pageId, count: sql<number>`count(*)` })
      .from(blocks)
      .groupBy(blocks.pageId)
      .all()
      .map((row) => [row.pageId, row.count]),
  );
  const openTasks =
    store.db
      .select({ count: sql<number>`count(*)` })
      .from(tasks)
      .where(inArray(tasks.state, OPEN_TASK_STATES))
      .get()?.count ?? 0;
  const allPages = listPages(store);
  return {
    today: todayTitle(now),
    pages: allPages.map((page) => ({
      id: page.id,
      title: page.title,
      blockCount: counts.get(page.id) ?? 0,
      pinned: page.pinnedOrderKey !== null,
    })),
    // same builder the sidebar renders from, so the two views cannot drift
    pinned: buildPinTree(allPages, listPinFolders(store)).map((node) =>
      node.type === 'folder'
        ? {
            type: 'folder' as const,
            id: node.folder.id,
            label: node.folder.name,
            pages: node.pages.map(pageRef),
          }
        : { type: 'page' as const, id: node.page.id, label: node.page.title },
    ),
    openTasks,
  };
}

const escapeLike = (term: string) => term.replace(/[\\%_]/g, (m) => '\\' + m);

export function agentSearch(
  store: Store,
  opts: { q: string; limit?: number; offset?: number },
): AgentSearchPayload {
  const terms = opts.q.trim().split(/\s+/).filter(Boolean);
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  if (terms.length === 0) {
    return { results: [], pageMatches: [], hasMore: false };
  }
  const likeAll = (column: typeof blocks.text | typeof pages.title) =>
    and(
      ...terms.map(
        (term) =>
          sql`${column} LIKE ${'%' + escapeLike(term) + '%'} ESCAPE '\\'`,
      ),
    );

  const matched = store.db
    .select()
    .from(blocks)
    .where(likeAll(blocks.text))
    .orderBy(desc(blocks.updatedAt))
    .limit(limit + 1)
    .offset(offset)
    .all();
  const hasMore = matched.length > limit;
  const window = matched.slice(0, limit);

  const { titleById, blockById } = fetchSearchContext(store, window);
  const breadcrumb = (block: Block): string[] => {
    const texts: string[] = [];
    let parentId = block.parentId;
    while (parentId) {
      const parent = blockById.get(parentId);
      if (!parent) break;
      texts.unshift(parent.text);
      parentId = parent.parentId;
    }
    return texts;
  };

  const pageMatches = store.db
    .select({ title: pages.title })
    .from(pages)
    .where(likeAll(pages.title))
    .orderBy(asc(pages.title))
    .limit(10)
    .all()
    .map((row) => row.title);

  return {
    results: window.map((block) => ({
      blockId: block.id,
      pageTitle: titleById.get(block.pageId) ?? '',
      text: block.text,
      breadcrumb: breadcrumb(block),
    })),
    pageMatches,
    hasMore,
  };
}

/**
 * Breadcrumb context: one batched fetch of the matched blocks' pages, then
 * ancestors are walked in memory (invariant 8 — no per-result queries).
 */
function fetchSearchContext(store: Store, window: Block[]) {
  const titleById = new Map<string, string>();
  const blockById = new Map<string, Block>();
  const sourcePageIds = [...new Set(window.map((b) => b.pageId))];
  if (sourcePageIds.length === 0) return { titleById, blockById };
  for (const page of store.db
    .select()
    .from(pages)
    .where(inArray(pages.id, sourcePageIds))
    .all()) {
    titleById.set(page.id, page.title);
  }
  for (const block of store.db
    .select()
    .from(blocks)
    .where(inArray(blocks.pageId, sourcePageIds))
    .all()) {
    blockById.set(block.id, block);
  }
  return { titleById, blockById };
}

/**
 * Get-or-create: reading a page by title/date brings it into existence.
 * `since` time-scopes the linkedRefs only (see refGroupsSince); the page's own
 * blocks are always returned in full.
 */
export function agentGetPage(
  store: Store,
  target: PageTarget,
  since?: string,
  now: Date = zonedToday(),
): AgentWrite<AgentPagePayload> | AgentFailure<400> {
  const title = resolveTargetTitle(target, now);
  if (isFailure(title)) return title;
  const ops: Op[] = [];
  let page = getPageByTitle(store, title);
  if (!page) {
    ops.push({ type: 'create_page', id: nanoid(), title });
    applyOps(store, ops);
    page = getPageByTitle(store, title)!;
  }
  const pageBlocks = store.db
    .select()
    .from(blocks)
    .where(eq(blocks.pageId, page.id))
    .orderBy(asc(blocks.orderKey))
    .all();
  return {
    ops,
    result: {
      page: pageRef(page),
      blocks: toTrees(pageBlocks),
      linkedRefs: toRefGroups(
        refGroupsSince(linkedRefGroups(store, page.id), since),
      ),
    },
  };
}

export function agentGetBlock(
  store: Store,
  id: string,
): AgentBlockPayload | AgentFailure<404> {
  const payload = getZoomPayload(store, id);
  if (!payload) return blockNotFound(id);
  return {
    pageTitle: payload.page.title,
    breadcrumb: payload.ancestors.map((b) => ({ id: b.id, text: b.text })),
    block: toTrees(payload.blocks, [id])[0]!,
  };
}

/** The blocks referencing a block via ((id)) — its linked references. */
export function agentBlockRefs(
  store: Store,
  id: string,
): AgentBlockRefsPayload | AgentFailure<404> {
  const block = getBlock(store, id);
  if (!block) return blockNotFound(id);
  return {
    block: {
      id: block.id,
      text: block.text,
      pageTitle: pageTitleOf(store, block.pageId),
    },
    groups: toRefGroups(groupByPage(store, blockRefSources(store, id))),
  };
}

export function agentTasks(store: Store): { groups: AgentTaskGroup[] } {
  return {
    groups: getTaskGroups(store).map((group) => ({
      pageTitle: group.page.title,
      tasks: toTrees(group.blocks, group.rootIds),
    })),
  };
}

/**
 * Linked references of a page. Read-only: a miss does not create the page.
 * `since` (a YYYY-MM-DD title) time-scopes the groups — see refGroupsSince.
 */
export function agentPageRefs(
  store: Store,
  target: PageTarget,
  since?: string,
  now: Date = zonedToday(),
): AgentPageRefsPayload | AgentFailure<400> {
  const title = resolveTargetTitle(target, now);
  if (isFailure(title)) return title;
  const page = getPageByTitle(store, title);
  if (!page) return { page: null, groups: [] };
  return {
    page: pageRef(page),
    groups: toRefGroups(refGroupsSince(linkedRefGroups(store, page.id), since)),
  };
}

/** Tasks whose text links to the page ("what's open for [[X]]"). Read-only. */
export function agentPageTasks(
  store: Store,
  target: PageTarget,
  state: AgentTaskStateFilter = 'open',
  now: Date = zonedToday(),
): AgentPageTasksPayload | AgentFailure<400> {
  const title = resolveTargetTitle(target, now);
  if (isFailure(title)) return title;
  const page = getPageByTitle(store, title);
  if (!page) return { page: null, groups: [] };
  const matching = store.db
    .select({ block: blocks })
    .from(refs)
    .innerJoin(tasks, eq(refs.blockId, tasks.blockId))
    .innerJoin(blocks, eq(refs.blockId, blocks.id))
    .where(and(eq(refs.pageId, page.id), taskStateCondition(state)))
    .all()
    .map((row) => row.block);
  return {
    page: pageRef(page),
    groups: groupByPage(store, matching).map((group) => ({
      pageTitle: group.page.title,
      tasks: toTrees(group.blocks, group.rootIds),
    })),
  };
}

export function agentJournal(
  store: Store,
  opts: { before?: string; limit?: number } = {},
): AgentJournalPayload {
  const journal = getJournal(store, {
    before: opts.before,
    limit: opts.limit ?? 5,
  });
  return {
    days: journal.days.map((day) => ({
      date: day.page.title,
      blocks: toTrees(day.blocks),
      linkedRefs: toRefGroups(day.linkedRefs),
    })),
    hasMore: journal.hasMore,
  };
}

/** The fields the chat list and the transcript share. */
const chatSummary = (chat: ChatListItem) => ({
  id: chat.block.id,
  title: chat.block.text,
  page: pageRef(chat.page),
  status: chat.status,
  messageCount: chat.messageCount,
  lastActivityAt: zonedIso(chat.lastActivityAt),
});

/** Every chat, newest activity first, cut to `limit` (1-200, default 50). */
export function agentChats(
  store: Store,
  opts: { limit?: number } = {},
): AgentChatListPayload {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  return { chats: listChats(store).chats.slice(0, limit).map(chatSummary) };
}

/** One chat's transcript with the context its assistant got. */
export function agentGetChat(
  store: Store,
  id: string,
): AgentChatPayload | AgentFailure<404> {
  const chat = getChatTranscript(store, id);
  if (!chat) {
    return getBlock(store, id)
      ? fail(
          404,
          `block '${id}' is not a chat — chat ids are blocks with kind 'chat', or come from GET /chats`,
        )
      : fail(404, `chat '${id}' not found — chat ids come from GET /chats`);
  }
  return {
    ...chatSummary(chat),
    ancestors: chat.ancestors,
    messages: chat.messages.map((message) => ({
      role: message.role,
      text: message.text,
      at: zonedIso(message.createdAt),
    })),
  };
}
