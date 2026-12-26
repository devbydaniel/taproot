import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { BLOCK_KINDS, CHAT_ROLES } from '@taproot/shared';

// folders in the pinned sidebar section; one level deep, they hold pages only
export const pinFolders = sqliteTable('pin_folders', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // fractional index shared with the top-level pages' pinned_order_key
  orderKey: text('order_key').notNull(),
  // children hidden in the sidebar; persisted UI state, like blocks.collapsed
  collapsed: integer('collapsed', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
});

export const pages = sqliteTable('pages', {
  id: text('id').primaryKey(),
  title: text('title').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  // fractional index among its pinned siblings; null = not pinned
  pinnedOrderKey: text('pinned_order_key'),
  // pin folder the page sits in; null = unpinned or pinned at top level.
  // no ON DELETE action on purpose: delete_pin_folder unpins the pages inside
  // first, so the FK fails loudly if that upkeep is ever skipped.
  pinnedFolderId: text('pinned_folder_id').references(() => pinFolders.id),
});

export const blocks = sqliteTable(
  'blocks',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    // deleting a block cascades to its whole subtree via this self-reference
    parentId: text('parent_id'),
    orderKey: text('order_key').notNull(),
    text: text('text').notNull().default(''),
    kind: text('kind', { enum: BLOCK_KINDS }).notNull().default('text'),
    // opaque payload for non-text kinds (drawing: scene JSON; doc: raw
    // markdown; chat: status JSON); never indexed
    data: text('data'),
    // children hidden in outline views; persisted UI state, not content
    collapsed: integer('collapsed', { mode: 'boolean' })
      .notNull()
      .default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_blocks_page').on(table.pageId),
    index('idx_blocks_parent').on(table.parentId),
    foreignKey({
      columns: [table.parentId],
      foreignColumns: [table.id],
      name: 'blocks_parent_id_fk',
    }).onDelete('cascade'),
  ],
);

export const tasks = sqliteTable(
  'tasks',
  {
    blockId: text('block_id')
      .primaryKey()
      .references(() => blocks.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    completedAt: integer('completed_at'),
  },
  (table) => [index('idx_tasks_state').on(table.state)],
);

export const refs = sqliteTable(
  'refs',
  {
    blockId: text('block_id')
      .notNull()
      .references(() => blocks.id, { onDelete: 'cascade' }),
    pageId: text('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.blockId, table.pageId] }),
    index('idx_refs_page').on(table.pageId),
  ],
);

// ((blockId)) block references, derived from block text like refs. The
// target has no foreign key on purpose: the referenced block may be deleted
// (the text keeps the reference, rendered as deleted) or not synced yet.
export const blockRefs = sqliteTable(
  'block_refs',
  {
    sourceBlockId: text('source_block_id')
      .notNull()
      .references(() => blocks.id, { onDelete: 'cascade' }),
    targetBlockId: text('target_block_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sourceBlockId, table.targetBlockId] }),
    index('idx_block_refs_target').on(table.targetBlockId),
  ],
);

// the conversation of a chat block. Written only by the add_chat_message op;
// message text is not block text, so it never feeds refs or tasks.
export const chatMessages = sqliteTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    blockId: text('block_id')
      .notNull()
      .references(() => blocks.id, { onDelete: 'cascade' }),
    role: text('role', { enum: CHAT_ROLES }).notNull(),
    text: text('text').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_chat_messages_block').on(table.blockId)],
);

// how far the user has read each chat: the created_at of the latest reply
// they saw. Written only by chatOps.ts (mark_chat_seen, and user messages,
// since sending means reading). A chat without a row has nothing unread.
export const chatReads = sqliteTable('chat_reads', {
  blockId: text('block_id')
    .primaryKey()
    .references(() => blocks.id, { onDelete: 'cascade' }),
  seenAt: integer('seen_at').notNull(),
});

// read-only cache of the Google calendar. Written only by calendarSync.ts —
// an external mirror, not user content, so it bypasses applyOps (CLAUDE.md
// invariant 1). Stores exactly these fields: no descriptions, no attendees.
export const calendarEvents = sqliteTable(
  'calendar_events',
  {
    // Google event id; recurring instances carry their own (singleEvents=true)
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    // epoch ms; all-day events start/end at midnight in TAPROOT_TIME_ZONE (end exclusive)
    startAt: integer('start_at').notNull(),
    endAt: integer('end_at').notNull(),
    allDay: integer('all_day', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: ['confirmed', 'tentative'] }).notNull(),
    meetLink: text('meet_link'),
    htmlLink: text('html_link'),
  },
  (table) => [index('idx_calendar_events_start').on(table.startAt)],
);

// outcome of the sync attempts, one row per synced calendar id. Written only
// by calendarSync.ts, alongside calendar_events.
export const calendarSync = sqliteTable('calendar_sync', {
  calendarId: text('calendar_id').primaryKey(),
  lastSuccessAt: integer('last_success_at'),
  // set by a failed attempt, cleared by the next successful one
  lastError: text('last_error'),
  lastErrorAt: integer('last_error_at'),
});

// logged-in browsers. Written only by auth/auth.ts: server state, not user
// content, so it bypasses applyOps (CLAUDE.md invariant 1).
export const authSessions = sqliteTable('auth_sessions', {
  // keyed hash of the cookie's token, never the token itself
  id: text('id').primaryKey(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});
