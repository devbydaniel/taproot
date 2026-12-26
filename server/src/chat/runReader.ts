import {
  EventType,
  type AGUIEvent,
  type AGUIEventByType,
  type Message,
  type RunFinishedEvent,
} from '@ag-ui/core';
import { describeToolCall } from './toolStatus.js';

// Reads an AG-UI event stream for what a chat shows: assistant messages, tool
// calls and how the run ended. Every other event is ignored, as the protocol
// asks of a client that has no use for it.

/** What a run shows in its chat while it works. */
export interface RunListener {
  /** an assistant message being written: its whole text so far */
  onDraft(messageId: string, text: string): void;
  /** a finished assistant message; never blank */
  onMessage(messageId: string, text: string): void;
  /** a tool call, e.g. "bash `ls`" */
  onToolCall(status: string): void;
}

/** How a stream ended. */
export type RunEnd =
  | { type: 'success' }
  | { type: 'cancelled' }
  /** the run waits for a decision from the user */
  | { type: 'interrupt'; message: string }
  | { type: 'error'; message: string }
  /** the connection broke; the run may still be working */
  | { type: 'truncated' };

/** An SSE response body. */
export type EventStream = ReadableStream<Uint8Array>;

/**
 * Read a run's stream to its end. `isKnown` tells which messages of a
 * MESSAGES_SNAPSHOT, which restates the conversation, the chat already has.
 */
export async function readRun(
  stream: EventStream,
  runId: string,
  listener: RunListener,
  isKnown: (messageId: string) => boolean,
): Promise<RunEnd> {
  const read = createRunReader(runId, listener, isKnown);
  const events = parseEvents(stream);
  try {
    for await (const event of events) {
      const end = read(event);
      if (end) return end;
    }
  } catch (error) {
    // the connection broke, or was closed by a stop; a bug is not that
    if (error instanceof ListenerError) throw error.cause;
  }
  return { type: 'truncated' };
}

/** Tells an error of the listener from one of the connection. */
class ListenerError extends Error {}

/** The events of an SSE stream; anything else in it is skipped. */
async function* parseEvents(stream: EventStream): AsyncGenerator<AGUIEvent> {
  let data: string[] = [];
  for await (const line of parseLines(stream)) {
    if (line.startsWith('data:')) {
      data.push(line.slice(line.startsWith('data: ') ? 6 : 5));
    } else if (line === '') {
      const event = parseEvent(data.join('\n'));
      data = [];
      if (event) yield event;
    }
  }
}

async function* parseLines(stream: EventStream): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of readChunks(stream)) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines)
      yield line.endsWith('\r') ? line.slice(0, -1) : line;
  }
}

/** Closes the connection when the caller stops reading. */
async function* readChunks(stream: EventStream): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function parseEvent(data: string): AGUIEvent | null {
  try {
    // unvalidated wire JSON: the cast is an assumption, so events of an
    // unknown type have no handler and are ignored
    const event = JSON.parse(data) as AGUIEvent | null;
    return typeof event?.type === 'string' ? event : null;
  } catch {
    return null;
  }
}

/** One handler per event type of interest; may return the run's end. */
type Handlers = {
  [T in EventType]?: (event: AGUIEventByType[T]) => RunEnd | null | void;
};

/** Returns a function that takes the events one by one, until the end. */
function createRunReader(
  runId: string,
  listener: RunListener,
  isKnown: (messageId: string) => boolean,
): (event: AGUIEvent) => RunEnd | null {
  const text = createTextReader(listener, isKnown);
  /** a stream may replay earlier runs before the requested one */
  let currentRunId: string | null = null;

  const handlers: Handlers = {
    ...text.handlers,
    ...toolCallHandlers(listener),
    [EventType.RUN_STARTED]: (event) => {
      currentRunId = event.runId;
    },
    [EventType.RUN_ERROR]: ({ message }) => {
      text.finishAll();
      return { type: 'error', message };
    },
    [EventType.RUN_FINISHED]: (event) => {
      text.finishAll();
      return currentRunId === runId ? endOf(event) : null;
    },
  };
  return (event) => {
    try {
      if (event.type !== EventType.TEXT_MESSAGE_CHUNK) text.endChunks();
      // the handler under `type` takes events of exactly that type
      const handle = handlers[event.type] as
        ((event: AGUIEvent) => RunEnd | null | void) | undefined;
      return handle?.(event) ?? null;
    } catch (cause) {
      throw new ListenerError('reading a run failed', { cause });
    }
  };
}

function endOf({ outcome }: RunFinishedEvent): RunEnd {
  if (outcome?.type === 'cancelled') return { type: 'cancelled' };
  if (outcome?.type !== 'interrupt') return { type: 'success' };
  const messages = outcome.interrupts.map(
    ({ message, reason }) => message ?? reason,
  );
  return { type: 'interrupt', message: messages.join('\n') };
}

function createTextReader(
  listener: RunListener,
  isKnown: (messageId: string) => boolean,
) {
  /** assistant messages being written */
  const drafts = new Map<string, string>();
  const finished = new Set<string>();
  /** the message that chunks without an id continue */
  let chunkMessageId: string | null = null;

  function start(messageId: string, role: string | undefined) {
    if (role === undefined || role === 'assistant') drafts.set(messageId, '');
  }

  function append(messageId: string, delta: string) {
    const draft = drafts.get(messageId);
    if (draft === undefined) return; // not an assistant message
    const text = draft + delta;
    drafts.set(messageId, text);
    if (text.trim() !== '') listener.onDraft(messageId, text);
  }

  function finish(messageId: string) {
    const text = drafts.get(messageId) ?? '';
    drafts.delete(messageId);
    finished.add(messageId);
    if (text.trim() !== '') listener.onMessage(messageId, text);
  }

  /** Chunks have no end event: whatever comes next ends their message. */
  function endChunks() {
    if (chunkMessageId !== null) finish(chunkMessageId);
    chunkMessageId = null;
  }

  /** A message of a snapshot: new unless it was streamed or stored before. */
  function restate({ id, role, content }: Message) {
    if (role !== 'assistant' || typeof content !== 'string') return;
    if (content.trim() === '' || finished.has(id) || isKnown(id)) return;
    drafts.delete(id);
    finished.add(id);
    listener.onMessage(id, content);
  }

  const handlers: Handlers = {
    [EventType.TEXT_MESSAGE_START]: ({ messageId, role }) =>
      start(messageId, role),
    [EventType.TEXT_MESSAGE_CONTENT]: ({ messageId, delta }) =>
      append(messageId, delta),
    [EventType.TEXT_MESSAGE_END]: ({ messageId }) => finish(messageId),
    [EventType.TEXT_MESSAGE_CHUNK]: ({ messageId, role, delta }) => {
      if (messageId !== undefined && messageId !== chunkMessageId) {
        endChunks();
        chunkMessageId = messageId;
        start(messageId, role);
      }
      if (chunkMessageId !== null) append(chunkMessageId, delta ?? '');
    },
    [EventType.MESSAGES_SNAPSHOT]: ({ messages }) => messages.forEach(restate),
  };
  return {
    handlers,
    endChunks,
    /** The run is over, so its messages are as finished as they get. */
    finishAll() {
      for (const messageId of [...drafts.keys()]) finish(messageId);
    },
  };
}

function toolCallHandlers(listener: RunListener): Handlers {
  const calls = new Map<string, { name: string; args: string }>();
  return {
    [EventType.TOOL_CALL_START]: ({ toolCallId, toolCallName }) => {
      calls.set(toolCallId, { name: toolCallName, args: '' });
      listener.onToolCall(toolCallName);
    },
    [EventType.TOOL_CALL_ARGS]: ({ toolCallId, delta }) => {
      const call = calls.get(toolCallId);
      if (call) call.args += delta;
    },
    [EventType.TOOL_CALL_END]: ({ toolCallId }) => {
      const call = calls.get(toolCallId);
      calls.delete(toolCallId);
      if (call) listener.onToolCall(describeToolCall(call.name, call.args));
    },
    [EventType.TOOL_CALL_CHUNK]: ({ toolCallName }) => {
      if (toolCallName) listener.onToolCall(toolCallName);
    },
  };
}
