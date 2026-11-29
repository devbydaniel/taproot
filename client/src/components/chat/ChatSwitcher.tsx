import type { ChatListItem } from '@taproot/shared';
import { History, MessagesSquare } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { PageSurface } from '@/components/layout/PageShell';
import { relativeTime } from '@/lib/chatGroups';
import {
  chatHref,
  useChatList,
  useChatStates,
  type ChatState,
} from '@/lib/chats';
import { installMergedBlocks } from '@/lib/offline/sync';
import { useRightPane } from '@/lib/rightPane';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';
import { chatTitle } from './ChatBlock';
import { ChatStateIndicator } from './ChatStateIndicator';

/** how many recent chats the menu lists */
const RECENT_CHATS = 10;

const STATE_LABEL: Record<ChatState, string> = {
  working: 'Running',
  attention: 'New reply',
  idle: 'Idle',
};

function RecentChatItem({
  item,
  state,
  current,
  now,
  onSelect,
}: {
  item: ChatListItem;
  state: ChatState;
  current: boolean;
  now: number;
  onSelect: (item: ChatListItem) => void;
}) {
  // a rename shows before the next list refetch
  const block = useStore((s) => s.blocks[item.block.id]) ?? item.block;
  return (
    <DropdownMenuItem
      onSelect={() => onSelect(item)}
      aria-current={current ? 'page' : undefined}
      title={STATE_LABEL[state]}
      className={cn(current && 'bg-accent/50')}
    >
      <ChatStateIndicator state={state} showIdle />
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          block.text.trim() === '' && 'text-muted-foreground',
          state === 'attention' && 'font-medium',
        )}
      >
        {chatTitle(block)}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {relativeTime(item.lastActivityAt, now)}
      </span>
    </DropdownMenuItem>
  );
}

/**
 * The chat header's switcher: the latest chats with their state (running,
 * new reply, idle) and a way to all of them. The trigger carries a dot while
 * another chat has an unread reply. In the right pane a pick replaces the
 * pane's chat, on the route it navigates.
 */
export function ChatSwitcher({
  currentId,
  surface,
}: {
  currentId: string;
  surface: PageSurface;
}) {
  const list = useChatList();
  const recent = useMemo(() => (list ?? []).slice(0, RECENT_CHATS), [list]);
  const states = useChatStates(recent);
  const elsewhere = useChatStates(
    useMemo(
      () => (list ?? []).filter((item) => item.block.id !== currentId),
      [list, currentId],
    ),
  );
  const unreadElsewhere = elsewhere.includes('attention');
  const [, navigate] = useLocation();
  const { open } = useRightPane();

  const select = (item: ChatListItem) => {
    if (item.block.id === currentId) return;
    if (surface === 'right') {
      // the pane only shows chats the store holds; the list has the block
      if (!useStore.getState().blocks[item.block.id])
        installMergedBlocks([item.block]);
      open({ kind: 'chat', id: item.block.id });
    } else navigate(chatHref(item.block.id));
  };

  const now = Date.now();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          title={
            unreadElsewhere ? 'Recent chats · new replies' : 'Recent chats'
          }
          aria-label="Recent chats"
          className="relative"
        >
          <History />
          <span className="hidden sm:inline">Recent</span>
          {unreadElsewhere && (
            <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary" />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Recent chats
        </DropdownMenuLabel>
        {list === null ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">Loading…</p>
        ) : (
          recent.map((item, i) => (
            <RecentChatItem
              key={item.block.id}
              item={item}
              state={states[i] ?? 'idle'}
              current={item.block.id === currentId}
              now={now}
              onSelect={select}
            />
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/chats">
            <MessagesSquare />
            All chats
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
