import {
  chatStatus,
  isRetryableNotice,
  type Block,
  type ChatMessage,
} from '@taproot/shared';
import { AlarmClock, CircleAlert, RotateCw, Square } from 'lucide-react';
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useChatConfigured } from '@/lib/chats';
import { useStore } from '@/store';
import { ChatComposer } from './ChatComposer';
import { ChatWorkingIndicator } from './ChatWorkingIndicator';

const ChatMarkdown = lazy(() => import('./ChatMarkdown'));

const EMPTY: ChatMessage[] = [];

/** plain text with `code` spans, for the one-line tool status */
function InlineCode({ text }: { text: string }) {
  return text.split('`').map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="rounded-sm bg-muted px-1 font-mono">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function Message({
  message,
  retry,
}: {
  message: ChatMessage;
  /** the Retry action, on the not-delivered notice it applies to */
  retry?: ReactNode;
}) {
  switch (message.role) {
    case 'user':
      return (
        <div className="ml-auto max-w-[85%] rounded-lg bg-muted px-3 py-2 text-sm leading-6 break-words whitespace-pre-wrap">
          {message.text}
        </div>
      );
    case 'note':
      return (
        <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
          <AlarmClock className="mt-1 size-3 shrink-0" />
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
            <span className="font-medium">Automatic:</span> {message.text}
          </span>
        </div>
      );
    case 'assistant':
      return (
        <Suspense
          fallback={
            <p className="text-sm leading-6 break-words whitespace-pre-wrap">
              {message.text}
            </p>
          }
        >
          <ChatMarkdown text={message.text} />
        </Suspense>
      );
    case 'error':
      return (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
            {message.text}
          </span>
          {retry}
        </div>
      );
    case 'stopped':
      return (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Square className="size-3 fill-current" />
          {message.text || 'Stopped'}
        </div>
      );
  }
}

/** what to tell the user when a stop/retry request is refused */
function requestError(action: 'stop' | 'retry', error: unknown): string {
  const status = /^(\d{3}) /.exec(String((error as Error).message))?.[1];
  if (action === 'retry' && status === '409')
    return 'Nothing to retry: the assistant is already working or the message went through.';
  if (status === '503') return 'Chat isn’t configured on this server.';
  return `Could not ${action}: ${status ? `the server answered ${status}` : 'Taproot is unreachable'}.`;
}

/**
 * One chat's conversation: the messages (assistant ones as markdown), the
 * assistant's temporary tool status, Retry on a not-delivered notice and the
 * composer with Stop while it works. `header` scrolls with the messages.
 * Messages come from the store; the caller loads them.
 */
export function ChatConversation({
  block,
  header,
}: {
  block: Block;
  header: ReactNode;
}) {
  const messages = useStore((s) => s.chatMessages[block.id] ?? EMPTY);
  const loaded = useStore((s) => s.chatMessages[block.id] !== undefined);
  const activity = useStore((s) => s.chatActivity[block.id] ?? null);
  const draft = useStore((s) => s.chatDrafts[block.id] ?? null);
  const configured = useChatConfigured();
  const working = chatStatus(block.data) === 'working';
  const [pending, setPending] = useState<'stop' | 'retry' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // follow new messages, the tool status and late-rendering markdown, unless
  // the reader scrolled up
  const following = useRef(true);
  const lastRole = messages.at(-1)?.role;

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const observer = new ResizeObserver(() => {
      if (following.current) scroller.scrollTop = scroller.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // a message of one's own brings the reader back down
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || lastRole !== 'user') return;
    following.current = true;
    scroller.scrollTop = scroller.scrollHeight;
  }, [messages.length, lastRole]);

  const request = (action: 'stop' | 'retry') => {
    setPending(action);
    setError(null);
    const call = action === 'stop' ? api.stopChat : api.retryChat;
    // the notice, status and retried delivery all arrive as ops
    call(block.id)
      .catch((err: unknown) => setError(requestError(action, err)))
      .finally(() => setPending(null));
  };

  const last = messages.at(-1);
  const canRetry = !working && last !== undefined && isRetryableNotice(last);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          following.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div
          ref={contentRef}
          className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pb-4 md:px-8"
        >
          {header}
          {loaded && messages.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Ask the assistant anything. It gets this chat’s place in the
              outline as context.
            </p>
          )}
          {messages.map((message) => (
            <Message
              key={message.id}
              message={message}
              retry={
                canRetry && message === last ? (
                  <Button
                    variant="outline"
                    size="xs"
                    className="text-foreground"
                    disabled={pending !== null || configured !== true}
                    onClick={() => request('retry')}
                  >
                    <RotateCw />
                    Retry
                  </Button>
                ) : undefined
              }
            />
          ))}
          {/* once stored, the message itself is in the list */}
          {draft && !messages.some((message) => message.id === draft.id) && (
            <Message
              message={{
                ...draft,
                blockId: block.id,
                role: 'assistant',
                createdAt: 0,
              }}
            />
          )}
          {(working || activity) && (
            <div
              aria-live="polite"
              className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
            >
              <ChatWorkingIndicator />
              <span className="truncate">
                {activity ? (
                  <>
                    🔧 <InlineCode text={activity} />
                  </>
                ) : (
                  'Working…'
                )}
              </span>
            </div>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-4 pt-2 md:px-8">
        <ChatComposer
          blockId={block.id}
          configured={configured}
          working={working}
          stopping={pending === 'stop'}
          onStop={() => request('stop')}
        />
      </div>
    </div>
  );
}
