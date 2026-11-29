import type { Op } from '@taproot/shared';
import { eq } from 'drizzle-orm';
import type { Store } from './db.js';
import { blocks, chatMessages } from './schema.js';

// Write side of chats, run only from applyOp (ops.ts) inside the applyOps
// transaction (invariant 1). Read side: chatQueries.ts.

/**
 * Store one chat message. Idempotent on the message id, so a replayed op
 * stores it once. A message for a block that is gone or no longer a chat (an
 * op that sat in an offline queue) is dropped instead of failing the batch.
 * Message text is not block text: no updateRefs/updateTaskIndex here.
 */
export function applyAddChatMessage(
  store: Store,
  op: Extract<Op, { type: 'add_chat_message' }>,
  now: number,
) {
  const block = store.db
    .select({ kind: blocks.kind })
    .from(blocks)
    .where(eq(blocks.id, op.blockId))
    .get();
  if (block?.kind !== 'chat') return;
  store.db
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
}
