import type { ChatMessage } from '@taproot/shared';
import type { Context, Message } from '@ag-ui/core';
import type { ChatContext } from './chatQueries.js';

// What the assistant is told with every message of a chat.

/** Where the chat sits, read afresh each time: a moved chat says so. */
export function chatContextEntries(
  { page, ancestors }: ChatContext,
  blockId: string,
): Context[] {
  return [
    {
      description: 'The Taproot page this chat is on',
      value: `${page.title} (page id ${page.id})`,
    },
    {
      description:
        "The bullets above this chat in the page's outline, outermost first",
      value:
        ancestors.length === 0
          ? '(none, the chat is at the top level of the page)'
          : ancestors
              .map((text, depth) => `${'  '.repeat(depth)}- ${text}`)
              .join('\n'),
    },
    { description: 'The block id of this chat', value: blockId },
  ];
}

/**
 * The conversation up to `message`, which comes last: a message typed while
 * the assistant was answering the one before is stored before that answer.
 * Leaves out messages still waiting for their own turn, and notices.
 */
export function chatHistory(
  messages: ChatMessage[],
  message: { id: string; text: string },
  waiting: ReadonlySet<string>,
): Message[] {
  const history = messages.flatMap(({ id, role, text }): Message[] => {
    if (id === message.id || waiting.has(id)) return [];
    if (role === 'user') return [{ id, role, content: text }];
    if (role === 'assistant') return [{ id, role, content: text }];
    return [];
  });
  return [...history, { id: message.id, role: 'user', content: message.text }];
}
