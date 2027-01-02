import { CHAT_MESSAGE_MAX, CHAT_PROMPT_ROLES } from './ops.js';
import type { BlockKind, ChatMessage, ChatRole, ChatStatus } from './types.js';

/**
 * Kinds whose block text is content — indexed for refs/tasks and rewritten by
 * page renames. A chat's text is its title; drawing and doc blocks keep
 * their content in `data`.
 */
export function hasTextContent(kind: BlockKind): boolean {
  return kind === 'text' || kind === 'chat';
}

/** A chat block's status from its `data` JSON; null or unreadable = idle. */
export function chatStatus(data: string | null): ChatStatus {
  if (data === null) return 'idle';
  try {
    const parsed = JSON.parse(data) as { status?: unknown } | null;
    return parsed?.status === 'working' ? 'working' : 'idle';
  } catch {
    return 'idle';
  }
}

/**
 * The `data` payload of a chat (written with update_data): working while it
 * has runs. Their ids let the server find them again after a restart.
 */
export function chatStatusData(runIds: readonly string[]): string {
  const status: ChatStatus = runIds.length > 0 ? 'working' : 'idle';
  return JSON.stringify(runIds.length > 0 ? { status, runIds } : { status });
}

/** The runs a chat's `data` names; empty when there are none, or unreadable. */
export function chatRunIds(data: string | null): string[] {
  if (data === null) return [];
  try {
    const parsed = JSON.parse(data) as { runIds?: unknown } | null;
    const runIds: unknown[] = Array.isArray(parsed?.runIds)
      ? parsed.runIds
      : [];
    return runIds.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

/** the roles that want the user's eyes: what the assistant said, or that it broke */
export const CHAT_REPLY_ROLES = [
  'assistant',
  'error',
] as const satisfies readonly ChatRole[];

/**
 * Whether a message is a reply — the kind that makes a chat need attention
 * until the user has read it. A stopped notice is the user's own doing.
 */
export function isChatReply(message: Pick<ChatMessage, 'role'>): boolean {
  return (CHAT_REPLY_ROLES as readonly ChatRole[]).includes(message.role);
}

/** A chat's latest reply; `messages` oldest first, as they're listed. */
/** A message that starts a run of the assistant: the user's, or a note. */
export function isChatPrompt<T extends Pick<ChatMessage, 'role'>>(
  message: T,
): message is T & { role: (typeof CHAT_PROMPT_ROLES)[number] } {
  return (CHAT_PROMPT_ROLES as readonly ChatRole[]).includes(message.role);
}

export function lastChatReply<T extends Pick<ChatMessage, 'role'>>(
  messages: readonly T[],
): T | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message && isChatReply(message)) return message;
  }
  return undefined;
}

const NOT_DELIVERED_PREFIX = 'Not delivered to the assistant: ';

/** The `error` notice stored when a user message couldn't be delivered. */
export function notDeliveredNotice(reason: string): string {
  return `${NOT_DELIVERED_PREFIX}${reason}`;
}

const CONNECTION_LOST_PREFIX = 'The connection to the assistant was lost: ';

/** The `error` notice stored when the rest of an answer couldn't be fetched. */
export function connectionLostNotice(reason: string): string {
  return `${CONNECTION_LOST_PREFIX}${reason}`;
}

/** Whether Retry can help: the message, or its answer, got lost on the way. */
export function isRetryableNotice(
  message: Pick<ChatMessage, 'role' | 'text'>,
): boolean {
  return (
    message.role === 'error' &&
    [NOT_DELIVERED_PREFIX, CONNECTION_LOST_PREFIX].some((prefix) =>
      message.text.startsWith(prefix),
    )
  );
}

/** Cut a message to the stored length cap, marking the cut with '…'. */
export function capChatMessage(text: string): string {
  return text.length <= CHAT_MESSAGE_MAX
    ? text
    : `${text.slice(0, CHAT_MESSAGE_MAX - 1)}…`;
}

/** the longest title a chat gets from its first message */
export const CHAT_AUTO_TITLE_MAX = 60;

/**
 * The title an untitled chat takes from its first message: the first
 * non-blank line, trimmed and cut to CHAT_AUTO_TITLE_MAX characters (code
 * points, so an emoji is never split). Empty when the message is blank.
 */
export function chatTitleFromMessage(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.trim() !== '');
  if (line === undefined) return '';
  return Array.from(line.trim()).slice(0, CHAT_AUTO_TITLE_MAX).join('').trim();
}
