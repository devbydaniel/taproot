import { chatStatus, type Block } from '@taproot/shared';
import { MessagesSquare, Trash2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import * as actions from '@/actions';
import { useChatMessageCount, useOpenChat } from '@/lib/chats';
import type { OutlineCtx } from '@/lib/outline';
import { useRightPane } from '@/lib/rightPane';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';
import { renderedPreview } from '../Breadcrumb';
import { ChatWorkingIndicator } from './ChatWorkingIndicator';

/** a chat's title as one line of plain text; "New chat" while untitled */
export function chatTitle(block: Block): string {
  return renderedPreview(block, 200);
}

/**
 * A chat block in an outline: one row with the chat icon, the title, a
 * working indicator while the assistant runs and the message count. A click
 * opens the conversation (right pane on md+, the route below). Focusable for
 * arrow navigation like a doc block; 'ref' (linked references) leaves out
 * the structural keys, as BlockEditor does.
 */
export function ChatBlock({
  block,
  ctx,
  variant = 'block',
}: {
  block: Block;
  ctx: OutlineCtx;
  variant?: 'block' | 'ref';
}) {
  const isFocused = useStore(
    (s) => s.focused?.blockId === block.id && s.focused.origin === ctx.origin,
  );
  const setFocus = useStore((s) => s.setFocus);
  const working = chatStatus(block.data) === 'working';
  const count = useChatMessageCount(block.id);
  const openChat = useOpenChat();
  const { target, close } = useRightPane();
  const rowRef = useRef<HTMLDivElement>(null);
  const structural = variant === 'block';
  const title = chatTitle(block);

  // arrow-nav from a neighbouring editor lands here: claim DOM focus
  useEffect(() => {
    if (isFocused) rowRef.current?.focus();
  }, [isFocused]);

  const open = () => openChat(block.id, { focusComposer: true });

  const remove = () => {
    if (!window.confirm('Delete this chat and all its messages?')) return;
    if (target?.kind === 'chat' && target.id === block.id) close();
    actions.deleteBlock(block.id, ctx);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === ' ' || (event.key === 'Enter' && !structural)) {
      event.preventDefault();
      open();
    } else if (!structural) {
      return;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const dir = event.key === 'ArrowUp' ? -1 : 1;
      actions.focusNeighbor(block.id, dir, ctx, dir < 0 ? 'end' : 'start');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // as on a doc: Mod-Enter opens, plain Enter keeps writing below;
      // split at the end so the title stays with the chat
      if (event.metaKey || event.ctrlKey) open();
      else actions.splitBlock(block.id, block.text.length, ctx);
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      remove();
    }
  };

  return (
    <div className="group/chat flex min-w-0 flex-1 items-center gap-1 leading-6">
      <div
        ref={rowRef}
        tabIndex={0}
        role="button"
        aria-label={`Chat: ${title}`}
        title="Open chat"
        onKeyDown={onKeyDown}
        onClick={() => {
          setFocus({ blockId: block.id, cursor: 'end', origin: ctx.origin });
          open();
        }}
        onBlur={() => {
          // mirror DocBlock: clear focus unless it came straight back
          setTimeout(() => {
            const state = useStore.getState();
            if (
              state.focused?.blockId === block.id &&
              state.focused.origin === ctx.origin &&
              document.activeElement !== rowRef.current
            ) {
              state.setFocus(null);
            }
          }, 0);
        }}
        className={cn(
          'flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-border px-2.5 py-1.5 outline-none transition-colors hover:bg-accent/60',
          isFocused && 'ring-2 ring-ring/50',
        )}
      >
        <MessagesSquare className="size-4 shrink-0 text-muted-foreground" />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-sm',
            block.text.trim() === ''
              ? 'text-muted-foreground'
              : 'text-foreground',
          )}
        >
          {title}
        </span>
        {working && <ChatWorkingIndicator />}
        {count !== null && count > 0 && (
          <span
            title={`${count} ${count === 1 ? 'message' : 'messages'}`}
            className="shrink-0 rounded-full bg-muted px-1.5 text-xs leading-5 text-muted-foreground tabular-nums"
          >
            {count}
          </span>
        )}
      </div>
      <button
        title="Delete chat"
        aria-label="Delete chat"
        onClick={remove}
        className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:opacity-0 md:group-hover/chat:opacity-100 md:focus-visible:opacity-100"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}
