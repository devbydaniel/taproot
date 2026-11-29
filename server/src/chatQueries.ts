import {
  chatStatus,
  type ChatListPayload,
  type ChatMessagesPayload,
  type ChatStatus,
} from '@taproot/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Store } from './db.js';
import { ancestorChain } from './queries.js';
import { blocks, chatMessages, pages } from './schema.js';

// Read side of chats, returning payload types from shared/ like queries.ts.
// Write side: chatOps.ts.

/** A chat's messages, oldest first; null when the block is missing or not a chat. */
export function getChatMessages(
  store: Store,
  blockId: string,
): ChatMessagesPayload | null {
  const block = store.db
    .select({ kind: blocks.kind })
    .from(blocks)
    .where(eq(blocks.id, blockId))
    .get();
  if (block?.kind !== 'chat') return null;
  const messages = store.db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.blockId, blockId))
    // rowid breaks ties between messages stored in the same millisecond
    .orderBy(asc(chatMessages.createdAt), sql`rowid`)
    .all();
  return { messages };
}

/** A chat's status; null when the block is missing or not a chat. */
export function getChatStatus(
  store: Store,
  blockId: string,
): ChatStatus | null {
  const block = store.db
    .select({ kind: blocks.kind, data: blocks.data })
    .from(blocks)
    .where(eq(blocks.id, blockId))
    .get();
  return block?.kind === 'chat' ? chatStatus(block.data) : null;
}

/** Where a chat sits: the context the assistant gets with the first message. */
export interface ChatContext {
  page: { id: string; title: string };
  /** ancestor block texts, outermost first (top-level block … direct parent) */
  ancestors: string[];
}

/** A chat's page and ancestors; null when the block is missing or not a chat. */
export function getChatContext(
  store: Store,
  blockId: string,
): ChatContext | null {
  const chat = store.db
    .select({
      kind: blocks.kind,
      parentId: blocks.parentId,
      pageId: pages.id,
      pageTitle: pages.title,
    })
    .from(blocks)
    .innerJoin(pages, eq(blocks.pageId, pages.id))
    .where(eq(blocks.id, blockId))
    .get();
  if (chat?.kind !== 'chat') return null;
  // the page's tree without block data: a doc's markdown can be megabytes
  const pageBlocks = store.db
    .select({ id: blocks.id, parentId: blocks.parentId, text: blocks.text })
    .from(blocks)
    .where(eq(blocks.pageId, chat.pageId))
    .all();
  const byId = new Map(pageBlocks.map((block) => [block.id, block]));
  return {
    page: { id: chat.pageId, title: chat.pageTitle },
    ancestors: ancestorChain(byId, chat).map((block) => block.text),
  };
}

/** The id of a chat's first user message; null when it has none. */
export function firstUserMessageId(
  store: Store,
  blockId: string,
): string | null {
  const first = store.db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(
      and(eq(chatMessages.blockId, blockId), eq(chatMessages.role, 'user')),
    )
    // the order getChatMessages lists them in
    .orderBy(asc(chatMessages.createdAt), sql`rowid`)
    .limit(1)
    .get();
  return first?.id ?? null;
}

/**
 * Every chat block with its page, message count and last activity (latest
 * message, otherwise the block's creation time), latest activity first. One
 * query however many chats there are (invariant 8).
 */
export function listChats(store: Store): ChatListPayload {
  const stats = store.db
    .select({
      blockId: chatMessages.blockId,
      // nullable: drizzle can't tell the left join below makes them so
      count: sql<number | null>`count(*)`.as('count'),
      lastAt: sql<number | null>`max(${chatMessages.createdAt})`.as('last_at'),
    })
    .from(chatMessages)
    .groupBy(chatMessages.blockId)
    .as('stats');
  const rows = store.db
    .select({
      block: blocks,
      page: pages,
      count: stats.count,
      lastAt: stats.lastAt,
    })
    .from(blocks)
    .innerJoin(pages, eq(blocks.pageId, pages.id))
    .leftJoin(stats, eq(stats.blockId, blocks.id))
    .where(eq(blocks.kind, 'chat'))
    .all();
  const chats = rows.map(({ block, page, count, lastAt }) => ({
    block,
    page,
    lastActivityAt: lastAt ?? block.createdAt,
    messageCount: count ?? 0,
    status: chatStatus(block.data),
  }));
  // newest first; id keeps equal timestamps in a stable order
  chats.sort(
    (a, b) =>
      b.lastActivityAt - a.lastActivityAt ||
      (a.block.id < b.block.id ? -1 : a.block.id > b.block.id ? 1 : 0),
  );
  return { chats };
}
