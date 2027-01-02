import { z } from 'zod';

/**
 * All writes are expressed as small idempotent operations. The client applies
 * them optimistically and posts them to the server; the server validates them
 * against these schemas at the HTTP boundary, applies them transactionally,
 * maintains the derived indexes, and broadcasts them to other clients.
 *
 * The zod schemas are the single source of truth for op shapes — the TS types
 * are inferred from them, so compile-time types and runtime validation cannot
 * drift apart.
 */

const id = z.string().min(1);

export const BLOCK_KINDS = ['text', 'drawing', 'doc', 'chat'] as const;

/**
 * user: typed in Taproot · note: written by an agent or a job to wake the
 * chat (agent API) · assistant: the agent's answer · error/stopped: notices
 */
export const CHAT_ROLES = [
  'user',
  'note',
  'assistant',
  'error',
  'stopped',
] as const;

/** the roles that start a run of the assistant */
export const CHAT_PROMPT_ROLES = ['user', 'note'] as const;

/** the most one user message or note can hold (the composer shows it) */
export const CHAT_PROMPT_MAX = 20_000;

/** stored length cap for every other message; longer ones are cut with '…' */
export const CHAT_MESSAGE_MAX = 100_000;

export const opSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_page'),
    id,
    title: z.string().min(1),
  }),
  z.object({
    type: z.literal('rename_page'),
    id,
    // guards stale/offline replays from undoing a newer rename
    oldTitle: z.string().min(1),
    title: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal('delete_page'),
    id,
    // guards stale/offline replays from deleting a page recreated under this id
    title: z.string().min(1),
  }),
  z.object({
    type: z.literal('create_block'),
    id,
    pageId: id,
    // null = top-level block of the page
    parentId: id.nullable(),
    // fractional index key; siblings sort lexicographically
    orderKey: z.string().min(1),
    text: z.string(),
  }),
  z.object({
    type: z.literal('update_text'),
    id,
    text: z.string(),
  }),
  z.object({
    type: z.literal('move_block'),
    id,
    parentId: id.nullable(),
    orderKey: z.string().min(1),
  }),
  z.object({
    type: z.literal('delete_block'),
    id,
  }),
  z.object({
    type: z.literal('set_collapsed'),
    id,
    collapsed: z.boolean(),
  }),
  z.object({
    type: z.literal('set_kind'),
    id,
    kind: z.enum(BLOCK_KINDS),
  }),
  z.object({
    type: z.literal('update_data'),
    id,
    // opaque payload for non-text kinds; bounded so a scene can't blow up
    // request bodies or the WebSocket broadcast
    data: z.string().max(2_000_000).nullable(),
  }),
  z
    .object({
      // one message in a chat block's conversation; idempotent on id so
      // replays store it once. Message text is not block text: never indexed.
      type: z.literal('add_chat_message'),
      id,
      blockId: id,
      role: z.enum(CHAT_ROLES),
      text: z.string().max(CHAT_MESSAGE_MAX),
    })
    .refine(
      (op) =>
        !(CHAT_PROMPT_ROLES as readonly string[]).includes(op.role) ||
        (op.text.trim() !== '' && op.text.length <= CHAT_PROMPT_MAX),
      {
        message: `a user message or note is 1-${CHAT_PROMPT_MAX} characters`,
        path: ['text'],
      },
    ),
  z.object({
    // the user has read a chat up to this reply (an assistant or error
    // message), which clears its "needs attention". Only ever moves forward,
    // so a replay or a late offline op can't mark newer replies unread.
    type: z.literal('mark_chat_seen'),
    blockId: id,
    messageId: id,
  }),
  z.object({
    type: z.literal('set_page_pinned'),
    id,
    // fractional index among its pinned siblings; null = unpin
    orderKey: z.string().min(1).nullable(),
    // pin folder to sit in; null/absent = top level. Optional so ops queued
    // offline before folders existed still validate; absent reads as null.
    folderId: id.nullable().optional(),
  }),
  z.object({
    type: z.literal('create_pin_folder'),
    id,
    name: z.string().min(1),
    // fractional index shared with the top-level pages' pinned order keys
    orderKey: z.string().min(1),
  }),
  z.object({
    type: z.literal('rename_pin_folder'),
    id,
    name: z.string().min(1),
  }),
  z.object({
    type: z.literal('move_pin_folder'),
    id,
    orderKey: z.string().min(1),
  }),
  z.object({
    type: z.literal('set_pin_folder_collapsed'),
    id,
    collapsed: z.boolean(),
  }),
  z.object({
    // unpins the pages inside; the folder is not a container for content
    type: z.literal('delete_pin_folder'),
    id,
  }),
]);

export type Op = z.infer<typeof opSchema>;

export const PAGE_OP_TYPES = [
  'create_page',
  'rename_page',
  'delete_page',
  'set_page_pinned',
] as const;

export type PageOp = Extract<Op, { type: (typeof PAGE_OP_TYPES)[number] }>;

export function isPageOp(op: Op): op is PageOp {
  return (PAGE_OP_TYPES as readonly string[]).includes(op.type);
}

/**
 * The ops that touch only the pinned sidebar's folders. Interpreters branch on
 * this once and hand the group to a dedicated exhaustive switch, instead of
 * carrying five extra cases through the block/page reducers.
 */
export const PIN_FOLDER_OP_TYPES = [
  'create_pin_folder',
  'rename_pin_folder',
  'move_pin_folder',
  'set_pin_folder_collapsed',
  'delete_pin_folder',
] as const;

export type PinFolderOp = Extract<
  Op,
  { type: (typeof PIN_FOLDER_OP_TYPES)[number] }
>;

export function isPinFolderOp(op: Op): op is PinFolderOp {
  return (PIN_FOLDER_OP_TYPES as readonly string[]).includes(op.type);
}

export const opsRequestSchema = z.object({
  clientId: z.string().min(1),
  ops: z.array(opSchema).min(1),
});

export type OpsRequest = z.infer<typeof opsRequestSchema>;
