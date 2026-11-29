import { chatStatus, type ChatListItem } from '@taproot/shared';
import { LoaderCircle, MessagesSquare, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { chatTitle } from '@/components/chat/ChatBlock';
import { ChatWorkingIndicator } from '@/components/chat/ChatWorkingIndicator';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { groupChatsByActivity, relativeTime } from '@/lib/chatGroups';
import { chatHref, useChatList, useNewChat } from '@/lib/chats';
import { useStore } from '@/store';

/** the current time, re-read every minute so relative times and groups age */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function NewChatButton() {
  const { start, busy } = useNewChat();
  const online = useStore((s) => s.connectivity === 'online');
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={start}
      disabled={busy || !online}
      title={
        online
          ? "Start a chat on today's daily page"
          : 'New chats need a connection'
      }
    >
      {busy ? <LoaderCircle className="animate-spin" /> : <Plus />}
      New chat
    </Button>
  );
}

/**
 * One chat: title, the page it lives on, how long ago it was active and the
 * working indicator. Title and status come from the store's copy of the
 * block when it holds one, so a rename or a status change here shows before
 * the next list refetch.
 */
function ChatRow({ item, now }: { item: ChatListItem; now: number }) {
  const live = useStore((s) => s.blocks[item.block.id]);
  const block = live ?? item.block;
  const working = live
    ? chatStatus(live.data) === 'working'
    : item.status === 'working';
  return (
    <li>
      <Link
        href={chatHref(block.id)}
        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/50"
      >
        <MessagesSquare className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={
              block.text.trim() === ''
                ? 'truncate text-sm font-medium text-muted-foreground'
                : 'truncate text-sm font-medium'
            }
          >
            {chatTitle(block)}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {item.page.title}
          </span>
        </span>
        {working && <ChatWorkingIndicator />}
        <time
          dateTime={new Date(item.lastActivityAt).toISOString()}
          title={new Date(item.lastActivityAt).toLocaleString()}
          className="shrink-0 text-xs text-muted-foreground"
        >
          {relativeTime(item.lastActivityAt, now)}
        </time>
      </Link>
    </li>
  );
}

/**
 * /chats: every chat by last activity, grouped into Today / Last 7 days /
 * Older (Berlin days). Live through the shared chats list, which refetches
 * when remote ops arrive.
 */
export function ChatsView() {
  const chats = useChatList();
  const now = useNow();
  const groups = useMemo(
    () => (chats ? groupChatsByActivity(chats, now) : null),
    [chats, now],
  );

  return (
    <PageShell crumbs={[{ label: 'Chats' }]} actions={<NewChatButton />}>
      {groups === null ? null : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No chats yet — start one with New chat, or type /chat on any bullet.
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label}>
              <h2 className="mb-2 text-xs font-medium text-muted-foreground">
                {group.label}
              </h2>
              <ul className="divide-y rounded-lg border">
                {group.chats.map((item) => (
                  <ChatRow key={item.block.id} item={item} now={now} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </PageShell>
  );
}
