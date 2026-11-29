import type { ChatState } from '@/lib/chats';
import { cn } from '@/lib/utils';
import { ChatWorkingIndicator } from './ChatWorkingIndicator';

/**
 * A chat's state at a glance: the spinner while it runs, a filled dot when a
 * reply waits to be read, and — with `showIdle`, for lists that mix all
 * three — a hollow dot when idle. Sized like the spinner, so rows line up.
 */
export function ChatStateIndicator({
  state,
  showIdle = false,
  className,
}: {
  state: ChatState;
  showIdle?: boolean;
  className?: string;
}) {
  if (state === 'working')
    return <ChatWorkingIndicator className={className} />;
  if (state === 'idle' && !showIdle) return null;
  return (
    <span
      role="status"
      aria-label={state === 'attention' ? 'Needs your attention' : 'Idle'}
      title={state === 'attention' ? 'New reply' : 'Idle'}
      className={cn(
        'flex size-3.5 shrink-0 items-center justify-center',
        className,
      )}
    >
      <span
        className={cn(
          'size-2 rounded-full',
          state === 'attention'
            ? 'bg-primary'
            : 'border border-muted-foreground/50',
        )}
      />
    </span>
  );
}
