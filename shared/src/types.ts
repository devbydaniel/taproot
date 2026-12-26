import type { BLOCK_KINDS, CHAT_ROLES, Op } from './ops.js';
import type { TaskState } from './tasks.js';

export interface Page {
  id: string;
  title: string;
  createdAt: number;
  /** fractional index among its pinned siblings; null = not pinned */
  pinnedOrderKey: string | null;
  /** pin folder the page sits in; null = unpinned or pinned at top level */
  pinnedFolderId: string | null;
}

/** A folder in the pinned sidebar section. One level deep: folders hold pages, not folders. */
export interface PinFolder {
  id: string;
  name: string;
  /** fractional index shared with the top-level pages' pinnedOrderKey */
  orderKey: string;
  /** children hidden in the sidebar; persisted UI state, like Block.collapsed */
  collapsed: boolean;
  createdAt: number;
}

export type BlockKind = (typeof BLOCK_KINDS)[number];

export interface Block {
  id: string;
  pageId: string;
  /** null = top-level block of the page */
  parentId: string | null;
  /** fractional index key; siblings sort lexicographically */
  orderKey: string;
  text: string;
  kind: BlockKind;
  /**
   * opaque payload for non-text kinds (drawing: scene JSON; doc: raw
   * markdown; chat: status JSON, see chatStatus); never indexed
   */
  data: string | null;
  /** children hidden in outline views; persisted UI state, not content */
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface OpsBroadcast {
  type: 'ops';
  clientId: string;
  ops: Op[];
}

/** Sent over /ws when the cached Google events or the sync state change; clients refetch their visible range. */
export interface CalendarBroadcast {
  type: 'calendar';
  status: CalendarSyncStatus;
}

/** An assistant message while it is being written. */
export interface ChatDraft {
  /** the id the finished message is stored under */
  id: string;
  /** all of it so far */
  text: string;
}

/**
 * Sent over /ws with what a chat's assistant is doing right now: the running
 * tool (e.g. "bash `ls`") and the message being written. Each one replaces
 * the previous. Never stored.
 */
export interface ChatBroadcast {
  type: 'chat';
  blockId: string;
  activity: string | null;
  draft: ChatDraft | null;
}

/** Every message the server sends over /ws; switch on `type` and ignore unknown ones. */
export type ServerMessage = OpsBroadcast | CalendarBroadcast | ChatBroadcast;

export type ChatRole = (typeof CHAT_ROLES)[number];

/** working: the assistant is running for the chat; stored in the chat block's data */
export type ChatStatus = 'idle' | 'working';

/** One message of a chat block's conversation. */
export interface ChatMessage {
  id: string;
  /** the chat block */
  blockId: string;
  role: ChatRole;
  text: string;
  createdAt: number;
}

export interface ChatMessagesPayload {
  /** oldest first */
  messages: ChatMessage[];
}

/** One chat for the Chats view. */
export interface ChatListItem {
  block: Block;
  /** the page the chat block lives on */
  page: Page;
  /** epoch ms of the latest message, otherwise the block's creation time */
  lastActivityAt: number;
  messageCount: number;
  status: ChatStatus;
  /** the latest reply (assistant or error message, see isChatReply); null without one */
  lastReplyId: string | null;
  /** the latest reply came after the user last read the chat (mark_chat_seen, or sending a message) */
  attention: boolean;
}

export interface ChatListPayload {
  /** latest activity first */
  chats: ChatListItem[];
}

/** Whether the server can deliver chat messages to the assistant. */
export interface ChatConfigStatus {
  configured: boolean;
}

/** One read-only event from the synced Google calendar. */
export interface CalendarEvent {
  /** Google event id (recurring instances have their own) */
  id: string;
  /** '' when the event has no title */
  title: string;
  /** all-day: YYYY-MM-DD; timed: ISO 8601 with the offset of the server time zone (TAPROOT_TIME_ZONE), e.g. 2026-11-26T14:00:00+01:00 */
  start: string;
  /** exclusive; same format as `start` */
  end: string;
  allDay: boolean;
  status: 'confirmed' | 'tentative';
  /** video-call link (Google Meet); null when the event has none */
  meetLink: string | null;
  /** the event in Google Calendar */
  htmlLink: string | null;
}

/**
 * not_configured: no Google credentials, sync is off · pending: configured,
 * no attempt finished yet · ok: the last attempt succeeded · error: the last
 * attempt failed (the cache keeps the last successful state)
 */
export type CalendarSyncState = 'not_configured' | 'pending' | 'ok' | 'error';

export interface CalendarSyncStatus {
  state: CalendarSyncState;
  /** epoch ms of the last successful sync; null = never */
  lastSuccessAt: number | null;
  /** message of the failed last attempt; null unless state is 'error' */
  lastError: string | null;
  /** epoch ms of that failed attempt */
  lastErrorAt: number | null;
}

export interface CalendarEventsPayload {
  /** events overlapping the requested range, by start */
  events: CalendarEvent[];
  status: CalendarSyncStatus;
}

/** One group of linked references: blocks on `page` whose text mentions the target page. */
export interface LinkedRefGroup {
  page: Page;
  /** Top-most matching blocks (matches nested under another match are folded into its subtree). */
  rootIds: string[];
  /** ancestor chain per root id, outermost first, excluding the root; [] for top-level roots */
  ancestors: Record<string, Block[]>;
  /** The root blocks plus all their descendants, flat; client builds the tree. */
  blocks: Block[];
}

/**
 * A task's time of day on its due date, in wall-clock minutes since midnight.
 * start is 0–1439; end > start and at most 1440 (midnight, the day's end) —
 * a time never spans into the next day.
 */
export interface TaskTime {
  start: number;
  end: number;
}

/** One open task for the Tasks page; date/link facts are derived from block text. */
export interface TaskListItem {
  block: Block;
  /** the block's task marker */
  state: TaskState;
  /** the page the block lives on */
  page: Page;
  /** first YYYY-MM-DD page reference in the block text; null when undated */
  dueDate: string | null;
  /** text links to at least one non-daily page */
  hasPageLink: boolean;
  /** the task's <HH:MM> / <HH:MM-HH:MM> time; null without one or without a dueDate */
  time: TaskTime | null;
}

export interface TasksPayload {
  tasks: TaskListItem[];
  /** Task roots and their descendants, for expandable task rows. Optional for cached pre-expansion payloads. */
  blocks?: Block[];
  /** see PagePayload; optional for cached payloads from before block references */
  referencedBlocks?: Block[];
}

/** Completed tasks dated in a range (their first daily link), for the calendar. */
export interface DoneTasksPayload {
  tasks: TaskListItem[];
  /** see PagePayload; optional for cached payloads from before block references */
  referencedBlocks?: Block[];
}

/** One day of the journal: a daily page plus its full flat block list. */
export interface JournalDay {
  page: Page;
  blocks: Block[];
  linkedRefs: LinkedRefGroup[];
}

export interface JournalPayload {
  /** daily pages, newest first */
  days: JournalDay[];
  hasMore: boolean;
}

/**
 * Number of blocks whose text references a block via ((id)), by block id;
 * blocks nobody references are absent. Covers the blocks of the payload.
 */
export type BlockRefCounts = Record<string, number>;

export interface PagePayload {
  page: Page;
  blocks: Block[];
  linkedRefs: LinkedRefGroup[];
  /**
   * The blocks the payload's block texts reference via ((id)) — also those
   * referenced by them, a few levels deep — so block references render
   * without further fetches. Optional for cached payloads from before block
   * references.
   */
  referencedBlocks?: Block[];
  blockRefCounts?: BlockRefCounts;
}

export interface ZoomPayload {
  page: Page;
  /** ancestor chain, outermost first (excluding the zoomed block itself) */
  ancestors: Block[];
  block: Block;
  /** the zoomed block plus all descendants, flat */
  blocks: Block[];
  /** blocks referencing the zoomed block via ((id)), grouped by their page */
  linkedRefs?: LinkedRefGroup[];
  /** see PagePayload */
  referencedBlocks?: Block[];
  blockRefCounts?: BlockRefCounts;
}

/** One block matching a search, for ((block reference)) completion. */
export interface BlockSearchResult {
  block: Block;
  /** the page the block lives on */
  page: Page;
}

export interface BlockSearchPayload {
  /** most recently edited first */
  results: BlockSearchResult[];
}
