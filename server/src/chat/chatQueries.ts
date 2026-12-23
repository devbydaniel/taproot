import {
  CHAT_REPLY_ROLES,
  chatStatus,
  lastChatReply,
  type Block,
  type ChatListItem,
  type ChatListPayload,
  type ChatMessage,
  type ChatMessagesPayload,
  type ChatStatus,
  type Page,
} from '@taproot/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Store } from '../core/db.js';
import { ancestorChain } from '../core/queries.js';
import { blocks, chatMessages, chatReads, pages } from '../core/schema.js';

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
  return { messages: messagesOf(store, blockId) };
}

/** A chat's messages, oldest first. */
function messagesOf(store: Store, blockId: string): ChatMessage[] {
  return (
    store.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.blockId, blockId))
      // rowid breaks ties between messages stored in the same millisecond
      .orderBy(asc(chatMessages.createdAt), sql`rowid`)
      .all()
  );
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
  const chat = chatInContext(store, blockId);
  return (
    chat && {
      page: { id: chat.page.id, title: chat.page.title },
      ancestors: chat.ancestors,
    }
  );
}

/** One chat with everything the agent API's transcript read shows. */
export interface ChatTranscript extends ChatListItem {
  /** ancestor block texts, outermost first, as in ChatContext */
  ancestors: string[];
  /** oldest first */
  messages: ChatMessage[];
}

/**
 * A chat with its place, status and messages; null when the block is missing
 * or not a chat. Three queries, however long the chat or deep the page.
 */
export function getChatTranscript(
  store: Store,
  blockId: string,
): ChatTranscript | null {
  const chat = chatInContext(store, blockId);
  if (!chat) return null;
  const messages = messagesOf(store, blockId);
  const read = store.db
    .select({ seenAt: chatReads.seenAt })
    .from(chatReads)
    .where(eq(chatReads.blockId, blockId))
    .get();
  const lastReply = lastChatReply(messages);
  return {
    ...chat,
    // the latest message is the last one: messages come oldest first
    lastActivityAt: messages.at(-1)?.createdAt ?? chat.block.createdAt,
    messageCount: messages.length,
    status: chatStatus(chat.block.data),
    lastReplyId: lastReply?.id ?? null,
    attention: needsAttention(lastReply?.createdAt, read?.seenAt),
    messages,
  };
}

/**
 * Whether a chat's latest reply came after the user last read it. A chat
 * that was never read has nothing unread: every chat gets read on its first
 * user message, so only chats from before read marks existed lack one.
 */
function needsAttention(
  lastReplyAt: number | null | undefined,
  seenAt: number | null | undefined,
): boolean {
  return lastReplyAt != null && seenAt != null && lastReplyAt > seenAt;
}

/** A chat block with its page and ancestor texts; two queries. */
function chatInContext(
  store: Store,
  blockId: string,
): { block: Block; page: Page; ancestors: string[] } | null {
  const chat = store.db
    .select({ block: blocks, page: pages })
    .from(blocks)
    .innerJoin(pages, eq(blocks.pageId, pages.id))
    .where(eq(blocks.id, blockId))
    .get();
  if (chat?.block.kind !== 'chat') return null;
  // the page's tree without block data: a doc's markdown can be megabytes
  const pageBlocks = store.db
    .select({ id: blocks.id, parentId: blocks.parentId, text: blocks.text })
    .from(blocks)
    .where(eq(blocks.pageId, chat.page.id))
    .all();
  const byId = new Map(pageBlocks.map((block) => [block.id, block]));
  return {
    ...chat,
    ancestors: ancestorChain(byId, chat.block).map((block) => block.text),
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
 * Every chat block with its page, message count, last activity (latest
 * message, otherwise the block's creation time) and whether it needs
 * attention, latest activity first. One query however many chats there are
 * (invariant 8).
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
  const replies = store.db
    .select({
      blockId: chatMessages.blockId,
      // a bare column next to max() comes from the row holding the max
      // (SQLite), so this is the latest reply's id
      id: sql<string | null>`${chatMessages.id}`.as('reply_id'),
      at: sql<number | null>`max(${chatMessages.createdAt})`.as('reply_at'),
    })
    .from(chatMessages)
    .where(inArray(chatMessages.role, CHAT_REPLY_ROLES))
    .groupBy(chatMessages.blockId)
    .as('replies');
  const rows = store.db
    .select({
      block: blocks,
      page: pages,
      count: stats.count,
      lastAt: stats.lastAt,
      replyId: replies.id,
      replyAt: replies.at,
      seenAt: chatReads.seenAt,
    })
    .from(blocks)
    .innerJoin(pages, eq(blocks.pageId, pages.id))
    .leftJoin(stats, eq(stats.blockId, blocks.id))
    .leftJoin(replies, eq(replies.blockId, blocks.id))
    .leftJoin(chatReads, eq(chatReads.blockId, blocks.id))
    .where(eq(blocks.kind, 'chat'))
    .all();
  const chats = rows.map(
    ({ block, page, count, lastAt, replyId, replyAt, seenAt }) => ({
      block,
      page,
      lastActivityAt: lastAt ?? block.createdAt,
      messageCount: count ?? 0,
      status: chatStatus(block.data),
      lastReplyId: replyId,
      attention: needsAttention(replyAt, seenAt),
    }),
  );
  // newest first; id keeps equal timestamps in a stable order
  chats.sort(
    (a, b) =>
      b.lastActivityAt - a.lastActivityAt ||
      (a.block.id < b.block.id ? -1 : a.block.id > b.block.id ? 1 : 0),
  );
  return { chats };
}
