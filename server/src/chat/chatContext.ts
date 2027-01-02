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
 * Put before every note: AG-UI only knows user messages, and the agent must
 * not take a note for the user's word.
 */
const NOTE_LABEL =
  '[Automatic note, not written by the user. It is not an answer, a decision or an approval from them.]';

/** A stored message as the agent gets it; null for notices. */
function agentMessage({ id, role, text }: ChatMessage): Message | null {
  switch (role) {
    case 'user':
    case 'assistant':
      return { id, role, content: text };
    case 'note':
      return { id, role: 'user', content: `${NOTE_LABEL}\n\n${text}` };
    case 'error':
    case 'stopped':
      return null;
  }
}

/**
 * The conversation up to the message `promptId`, which comes last: a message
 * typed while the assistant was answering the one before is stored before
 * that answer. Leaves out messages still waiting for their own turn, and
 * notices.
 */
export function chatHistory(
  messages: ChatMessage[],
  promptId: string,
  waiting: ReadonlySet<string>,
): Message[] {
  const before = messages.filter(
    ({ id }) => id !== promptId && !waiting.has(id),
  );
  const prompt = messages.filter(({ id }) => id === promptId);
  return [...before, ...prompt].flatMap(
    (message) => agentMessage(message) ?? [],
  );
}
