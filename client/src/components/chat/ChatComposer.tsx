import { CHAT_USER_MESSAGE_MAX } from '@taproot/shared';
import { ArrowUp, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as actions from '@/actions';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';

const LIMIT_LABEL = CHAT_USER_MESSAGE_MAX.toLocaleString('en-US');

/** why the composer can't send right now; null when it can */
function disabledHint(
  online: boolean,
  configured: boolean | null,
): string | null {
  if (!online) return 'You are offline. Chats need a connection to Taproot.';
  if (configured === false)
    return 'Chat isn’t configured on this server: set TAPROOT_AGENTQUEUE_URL and TAPROOT_AGENTQUEUE_SIGNING_SECRET.';
  return null;
}

/**
 * The message box under a conversation: Enter sends, Shift+Enter adds a
 * line. It stays usable while the assistant works (Enter steers a new
 * message into the running run), with Stop in place of Send.
 */
export function ChatComposer({
  blockId,
  configured,
  working,
  onStop,
  stopping,
}: {
  blockId: string;
  /** null while the server's chat config is unknown */
  configured: boolean | null;
  working: boolean;
  onStop: () => void;
  stopping: boolean;
}) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const online = useStore((s) => s.connectivity === 'online');
  const wantsFocus = useStore((s) => s.chatComposerFocusId === blockId);
  const hint = disabledHint(online, configured);
  const disabled = hint !== null || configured === null;
  const tooLong = text.length > CHAT_USER_MESSAGE_MAX;
  const canSend = !disabled && !tooLong && text.trim() !== '';

  // entering a chat, or useOpenChat({ focusComposer }) on the one already
  // open: take focus once the chat config is known; skipped while unusable
  const enteredId = useRef<string | null>(null);
  useEffect(() => {
    if (configured === null) return;
    if (enteredId.current === blockId && !wantsFocus) return;
    enteredId.current = blockId;
    if (wantsFocus) useStore.getState().setChatComposerFocus(null);
    if (!disabled) textareaRef.current?.focus();
  }, [blockId, configured, wantsFocus, disabled]);

  const send = () => {
    if (!canSend) return;
    if (actions.sendChatMessage(blockId, text)) setText('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          'flex items-end gap-2 rounded-lg border border-input bg-background p-2 shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
          tooLong && 'border-destructive focus-within:border-destructive',
        )}
      >
        <Textarea
          ref={textareaRef}
          aria-label="Message"
          aria-invalid={tooLong || undefined}
          placeholder={hint ? 'Chat unavailable' : 'Message the assistant'}
          disabled={disabled}
          value={text}
          rows={1}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return;
            event.preventDefault();
            send();
          }}
          className="max-h-60 min-h-9 resize-none border-0 bg-transparent px-1.5 py-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        {working ? (
          <Button
            size="icon-sm"
            title="Stop the assistant"
            aria-label="Stop"
            disabled={stopping || !online}
            onClick={onStop}
          >
            <Square className="fill-current" />
          </Button>
        ) : (
          <Button
            size="icon-sm"
            title="Send (Enter)"
            aria-label="Send"
            disabled={!canSend}
            onClick={send}
          >
            <ArrowUp />
          </Button>
        )}
      </div>
      <div className="flex items-start justify-between gap-3 px-1 text-xs text-muted-foreground">
        <span>
          {hint ??
            (working
              ? 'Messages you send now reach the running assistant.'
              : 'Enter sends, Shift+Enter adds a line.')}
        </span>
        <span
          className={cn('shrink-0 tabular-nums', tooLong && 'text-destructive')}
        >
          {text.length.toLocaleString('en-US')} / {LIMIT_LABEL}
        </span>
      </div>
    </div>
  );
}
