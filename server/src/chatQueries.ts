import {
  chatStatus,
  type ChatListPayload,
  type ChatMessagesPayload,
} from '@taproot/shared';
import { asc, eq, sql } from 'drizzle-orm';
import type { Store } from './db.js';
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
