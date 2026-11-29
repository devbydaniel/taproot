import type { ChatListItem } from '@taproot/shared';
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { chatTitle } from '@/components/chat/ChatBlock';
import { ChatStateIndicator } from '@/components/chat/ChatStateIndicator';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import {
  chatHref,
  useChatList,
  useChatStates,
  type ChatState,
} from '@/lib/chats';
import { useRightPane } from '@/lib/rightPane';
import { useStore } from '@/store';

function ActiveChatRow({
  item,
  state,
  active,
}: {
  item: ChatListItem;
  state: ChatState;
  active: boolean;
}) {
  // a rename shows before the next list refetch
  const block = useStore((s) => s.blocks[item.block.id]) ?? item.block;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active}>
        <Link
          href={chatHref(block.id)}
          title={
            state === 'working'
              ? 'Running'
              : state === 'attention'
                ? 'New reply'
                : 'Open'
          }
        >
          {/* size-4 like the menu's icons, so titles line up */}
          <ChatStateIndicator state={state} className="size-4" />
          <span
            className={
              block.text.trim() === '' ? 'text-muted-foreground' : undefined
            }
          >
            {chatTitle(block)}
          </span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The chats that want something: running ones and ones with an unread reply,
 * latest activity first. A running chat stays once it finishes, as needing
 * attention, until it's read. A listed chat that's open (route or right pane)
 * stays while it's open, so reading it doesn't pull the row away. Renders
 * nothing while there are none.
 */
export function ActiveChatsSection({ location }: { location: string }) {
  const list = useChatList();
  const chats = useMemo(() => list ?? [], [list]);
  const states = useChatStates(chats);
  const { target } = useRightPane();
  const isOpen = (id: string) =>
    location === chatHref(id) || (target?.kind === 'chat' && target.id === id);
  // the open chats that were listed; adjusted during render, not in an effect
  const [kept, setKept] = useState<string[]>([]);
  const nextKept = chats.flatMap(({ block }, i) =>
    isOpen(block.id) && (states[i] !== 'idle' || kept.includes(block.id))
      ? [block.id]
      : [],
  );
  if (nextKept.join() !== kept.join()) setKept(nextKept);
  const active = chats.flatMap((item, i) => {
    const state = states[i];
    return state && (state !== 'idle' || nextKept.includes(item.block.id))
      ? [{ item, state }]
      : [];
  });
  if (active.length === 0) return null;
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Active chats</SidebarGroupLabel>
      <SidebarMenu>
        {active.map(({ item, state }) => (
          <ActiveChatRow
            key={item.block.id}
            item={item}
            state={state}
            active={location === chatHref(item.block.id)}
          />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
