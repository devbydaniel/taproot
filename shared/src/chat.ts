import { CHAT_MESSAGE_MAX } from './ops.js';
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

/** The `data` payload that stores a chat status (written with update_data). */
export function chatStatusData(status: ChatStatus): string {
  return JSON.stringify({ status });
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

/** Whether a message is a failed-delivery notice — the one Retry is for. */
export function isNotDeliveredNotice(
  message: Pick<ChatMessage, 'role' | 'text'>,
): boolean {
  return (
    message.role === 'error' && message.text.startsWith(NOT_DELIVERED_PREFIX)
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
