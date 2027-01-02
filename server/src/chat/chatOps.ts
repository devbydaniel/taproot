import { CHAT_REPLY_ROLES, isChatPrompt, type Op } from '@taproot/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Store } from '../core/db.js';
import { blocks, chatMessages, chatReads } from '../core/schema.js';

// Write side of chats, run only from applyOp (ops.ts) inside the applyOps
// transaction (invariant 1). Read side: chatQueries.ts.

/**
 * A message for the assistant (a user message or a note) that an applyOps
 * call inserted; a replayed id is not one.
 */
export interface NewChatPrompt {
  id: string;
  blockId: string;
}

type ChatPromptsListener = (prompts: NewChatPrompt[]) => void;

const promptListeners = new WeakMap<Store, ChatPromptsListener[]>();

/**
 * Call `listener` after every applyOps transaction that committed new
 * messages for the assistant — the hook chatDispatch.ts delivers them through,
 * so no write path has to remember to.
 */
export function onChatPrompts(store: Store, listener: ChatPromptsListener) {
  promptListeners.set(store, [...(promptListeners.get(store) ?? []), listener]);
}

/** Run by applyOps once its transaction committed. */
export function notifyChatPrompts(store: Store, prompts: NewChatPrompt[]) {
  if (prompts.length === 0) return;
  for (const listener of promptListeners.get(store) ?? []) {
    listener(prompts);
  }
}

/**
 * Store one chat message. Idempotent on the message id, so a replayed op
 * stores it once. A message for a block that is gone or no longer a chat (an
 * op that sat in an offline queue) is dropped instead of failing the batch.
 * Message text is not block text: no updateRefs/updateTaskIndex here.
 * A user message or note that was inserted is collected into `newPrompts`.
 */
export function applyAddChatMessage(
  store: Store,
  op: Extract<Op, { type: 'add_chat_message' }>,
  now: number,
  newPrompts: NewChatPrompt[],
) {
  const block = store.db
    .select({ kind: blocks.kind })
    .from(blocks)
    .where(eq(blocks.id, op.blockId))
    .get();
  if (block?.kind !== 'chat') return;
  const { changes } = store.db
    .insert(chatMessages)
    .values({
      id: op.id,
      blockId: op.blockId,
      role: op.role,
      text: op.text,
      createdAt: now,
    })
    .onConflictDoNothing()
    .run();
  if (changes === 0 || !isChatPrompt(op)) return;
  newPrompts.push({ id: op.id, blockId: op.blockId });
  // writing in a chat means having read it; a note is nobody's reading
  if (op.role === 'user') markRead(store, op.blockId, now);
  else startReadMark(store, op.blockId, now);
}

/**
 * Give a chat without a read mark one, so that the answer to its note needs
 * attention: a chat opened with a note never had a user message.
 */
function startReadMark(store: Store, blockId: string, seenAt: number) {
  store.db
    .insert(chatReads)
    .values({ blockId, seenAt })
    .onConflictDoNothing()
    .run();
}

/**
 * Mark a chat read up to one of its replies. Ignored when the message is
 * missing, belongs to another chat or isn't a reply (an op from a stale
 * client); otherwise the read mark only ever moves forward.
 */
export function applyMarkChatSeen(
  store: Store,
  op: Extract<Op, { type: 'mark_chat_seen' }>,
) {
  const reply = store.db
    .select({ createdAt: chatMessages.createdAt })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.id, op.messageId),
        eq(chatMessages.blockId, op.blockId),
        inArray(chatMessages.role, CHAT_REPLY_ROLES),
      ),
    )
    .get();
  if (reply) markRead(store, op.blockId, reply.createdAt);
}

/** Move a chat's read mark forward to `seenAt` (never back). */
function markRead(store: Store, blockId: string, seenAt: number) {
  store.db
    .insert(chatReads)
    .values({ blockId, seenAt })
    .onConflictDoUpdate({
      target: chatReads.blockId,
      set: { seenAt: sql`max(${chatReads.seenAt}, excluded.seen_at)` },
    })
    .run();
}
