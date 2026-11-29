import type { Block, ZoomPayload } from '@taproot/shared';
import { ListTree, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'wouter';
import * as actions from '@/actions';
import { BlockContent } from '@/components/BlockContent';
import { BlockEditor } from '@/components/BlockEditor';
import { RefBreadcrumb } from '@/components/Breadcrumb';
import { chatTitle } from '@/components/chat/ChatBlock';
import { ChatConversation } from '@/components/chat/ChatConversation';
import { ChatSwitcher } from '@/components/chat/ChatSwitcher';
import { PageShell, type PageSurface } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useMarkChatSeen } from '@/lib/chats';
import { installChatMessages, installMergedBlocks } from '@/lib/offline/sync';
import type { OutlineCtx } from '@/lib/outline';
import { usePaletteActions, type PaletteAction } from '@/lib/palette';
import { useStore } from '@/store';

/** the chat's title as a heading that edits inline like any block text */
function ChatTitle({ block, ctx }: { block: Block; ctx: OutlineCtx }) {
  const isFocused = useStore(
    (s) => s.focused?.blockId === block.id && s.focused.origin === ctx.origin,
  );
  if (isFocused)
    return (
      <BlockEditor
        blockId={block.id}
        ctx={ctx}
        variant="title"
        origin={ctx.origin}
      />
    );
  return (
    <h1
      className="cursor-text text-lg font-semibold tracking-tight"
      onClick={(event) => {
        if ((event.target as Element).closest('a')) return;
        useStore.getState().setFocus({
          blockId: block.id,
          cursor: 'end',
          origin: ctx.origin,
        });
      }}
    >
      {block.text.trim() === '' ? (
        <span className="text-muted-foreground">New chat</span>
      ) : (
        <BlockContent block={block} />
      )}
    </h1>
  );
}

function ChatStatusMessage({
  message,
  surface,
  onClose,
  id,
}: {
  message: string;
  surface: PageSurface;
  onClose?: () => void;
  id?: string;
}) {
  return (
    <PageShell
      crumbs={[{ label: 'Chats', href: '/chats' }]}
      surface={surface}
      onClose={onClose}
    >
      <p className="text-muted-foreground">
        {message}
        {id && (
          <>
            {' '}
            <Link href={`/b/${id}`} className="text-link hover:underline">
              Show the block
            </Link>
          </>
        )}
      </p>
    </PageShell>
  );
}

/**
 * A chat's conversation: the full-width route /chats/:blockId and the right
 * pane's chat target. Loads the chat block with its place in the outline and
 * its messages; both stay live through ops.
 */
export function ChatView({
  id,
  surface = 'main',
  onClose,
}: {
  id: string;
  surface?: PageSurface;
  onClose?: () => void;
}) {
  const [place, setPlace] = useState<ZoomPayload | null>(null);
  const [notFound, setNotFound] = useState(false);
  const remoteEpoch = useStore((s) => s.remoteEpoch);
  const online = useStore((s) => s.connectivity === 'online');
  const liveBlock = useStore((s) => s.blocks[id]);
  const [, navigate] = useLocation();
  // on screen means read: clears "needs attention", also for new replies
  useMarkChatSeen(id);
  const origin = surface === 'right' ? `right:chat:${id}` : `chat:${id}`;
  const pageId = place?.page.id;
  const isChat = liveBlock?.kind === 'chat';

  // the palette's chat actions, for the chat in the main view
  const paletteActions = useMemo<PaletteAction[] | null>(() => {
    if (surface !== 'main' || pageId === undefined || !isChat) return null;
    return [
      {
        id: 'chat-rename',
        label: 'Rename chat',
        icon: Pencil,
        run: () =>
          useStore.getState().setFocus({ blockId: id, cursor: 'end', origin }),
      },
      {
        id: 'chat-delete',
        label: 'Delete chat',
        icon: Trash2,
        run: () => {
          if (!window.confirm('Delete this chat and all its messages?')) return;
          actions.deleteBlock(id, { pageId, rootParentId: id, origin });
          navigate('/chats');
        },
      },
    ];
  }, [surface, pageId, isChat, id, origin, navigate]);
  usePaletteActions('Chat', paletteActions);

  // the block and where it sits; refetched like ZoomView, so a move or a
  // rename elsewhere shows up
  useEffect(() => {
    let cancelled = false;
    api
      .getBlock(id)
      .then((data) => {
        if (cancelled) return;
        installMergedBlocks(data.blocks);
        setPlace(data);
        setNotFound(false);
      })
      .catch(() => {
        if (!cancelled) setNotFound(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, remoteEpoch]);

  // messages: a snapshot, then live through add_chat_message ops; refetched
  // after a reconnect, since broadcasts missed while offline are gone
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    api
      .getChatMessages(id)
      .then((payload) => {
        if (!cancelled) installChatMessages(id, payload.messages);
      })
      .catch((err: unknown) => {
        // 404: the server doesn't know the chat yet, because the /chat that
        // made it is still on its way — so it has no messages either
        if (!cancelled && (err as Error).message.startsWith('404 '))
          installChatMessages(id, []);
      });
    return () => {
      cancelled = true;
    };
  }, [id, online]);

  // a delete in this or another tab: the store drops the block first
  const block = place ? (liveBlock ?? null) : null;
  if (notFound || (place && !block))
    return (
      <ChatStatusMessage
        message="This chat does not exist (anymore)."
        surface={surface}
        onClose={onClose}
      />
    );
  if (!place || !block)
    return surface === 'main' ? null : (
      <ChatStatusMessage
        message="Loading…"
        surface={surface}
        onClose={onClose}
      />
    );
  if (block.kind !== 'chat')
    return (
      <ChatStatusMessage
        message="This block is not a chat."
        surface={surface}
        onClose={onClose}
        id={id}
      />
    );

  const ctx: OutlineCtx = { pageId: place.page.id, rootParentId: id, origin };

  return (
    <PageShell
      crumbs={[{ label: 'Chats', href: '/chats' }, { label: chatTitle(block) }]}
      actions={
        <>
          <ChatSwitcher currentId={id} surface={surface} />
          <Button variant="ghost" size="xs" asChild>
            <Link href={`/b/${id}`} title="Show this chat in the outline">
              <ListTree />
              <span className="hidden sm:inline">In outline</span>
            </Link>
          </Button>
        </>
      }
      surface={surface}
      onClose={onClose}
      fill
    >
      <ChatConversation
        block={block}
        header={
          <div className="flex flex-col gap-1">
            <ChatTitle block={block} ctx={ctx} />
            <div className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
              <span>Context:</span>
              <RefBreadcrumb page={place.page} ancestors={place.ancestors} />
            </div>
          </div>
        }
      />
    </PageShell>
  );
}
