import type { Block, ChatMessage, Op } from '@taproot/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from './store';

const block = (id: string, patch: Partial<Block> = {}): Block => ({
  id,
  pageId: 'p1',
  parentId: null,
  orderKey: 'a0',
  text: '',
  kind: 'chat',
  data: null,
  collapsed: false,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

const message = (id: string, blockId: string): Op => ({
  type: 'add_chat_message',
  id,
  blockId,
  role: 'user',
  text: 'hello',
});

const loaded: ChatMessage = {
  id: 'm0',
  blockId: 'c1',
  role: 'assistant',
  text: 'earlier',
  createdAt: 1,
};

beforeEach(() => {
  useStore.setState({ blocks: {}, chatMessages: {}, chatSeen: {} });
  useStore
    .getState()
    .mergeBlocks([
      block('parent', { kind: 'text' }),
      block('c1', { parentId: 'parent' }),
      block('c2'),
    ]);
  useStore.getState().loadChatMessages('c1', [loaded]);
});

describe('chat messages in the store', () => {
  it('appends a message to a loaded chat once, however often it arrives', () => {
    useStore.getState().applyOps([message('m1', 'c1')]);
    useStore.getState().applyOps([message('m1', 'c1')]);
    expect(useStore.getState().chatMessages.c1?.map((m) => m.id)).toEqual([
      'm0',
      'm1',
    ]);
  });

  it('ignores messages for chats whose messages are not loaded', () => {
    useStore.getState().applyOps([message('m1', 'c2')]);
    expect(useStore.getState().chatMessages.c2).toBeUndefined();
  });

  it('drops the messages when the chat is deleted with an ancestor', () => {
    useStore.getState().applyOps([{ type: 'delete_block', id: 'parent' }]);
    expect(useStore.getState().chatMessages.c1).toBeUndefined();
  });

  it('drops the messages when the chat goes down with its page', () => {
    useStore.setState({
      pages: [
        {
          id: 'p1',
          title: 'Home',
          createdAt: 0,
          pinnedOrderKey: null,
          pinnedFolderId: null,
        },
      ],
    });
    useStore
      .getState()
      .applyOps([{ type: 'delete_page', id: 'p1', title: 'Home' }]);
    expect(useStore.getState().chatMessages).toEqual({});
  });
});

describe('chat activity', () => {
  it('keeps the latest tool status per chat and clears it with null', () => {
    const { setChatActivity } = useStore.getState();
    setChatActivity('c1', 'bash `ls`');
    setChatActivity('c1', 'read `a.md`');
    setChatActivity('c2', 'bash `pwd`');
    setChatActivity('c2', null);
    expect(useStore.getState().chatActivity).toEqual({ c1: 'read `a.md`' });
  });

  it('keeps the latest draft per chat and clears it with null', () => {
    const { setChatDraft } = useStore.getState();
    setChatDraft('c1', { id: 'm1', text: 'Hel' });
    setChatDraft('c1', { id: 'm1', text: 'Hello' });
    setChatDraft('c2', { id: 'm2', text: 'Hi' });
    setChatDraft('c2', null);
    expect(useStore.getState().chatDrafts).toEqual({
      c1: { id: 'm1', text: 'Hello' },
    });
  });
});

describe('chat read marks', () => {
  it('keeps the latest reply read per chat, leaving the blocks alone', () => {
    const before = useStore.getState().blocks;
    useStore.getState().applyOps([
      { type: 'mark_chat_seen', blockId: 'c1', messageId: 'm0' },
      { type: 'mark_chat_seen', blockId: 'c2', messageId: 'a1' },
      { type: 'mark_chat_seen', blockId: 'c2', messageId: 'a2' },
    ]);
    expect(useStore.getState().chatSeen).toEqual({ c1: 'm0', c2: 'a2' });
    expect(useStore.getState().blocks).toBe(before);
  });
});

describe('block reference counts', () => {
  const text = (id: string, value: string, patch: Partial<Block> = {}) =>
    block(id, { kind: 'text', text: value, ...patch });
  const counts = () => useStore.getState().blockRefCounts;

  beforeEach(() => {
    useStore.setState({ blocks: {}, blockRefCounts: {} });
  });

  it('follows text edits, creations and deletions, once per referencing block', () => {
    const { applyOps } = useStore.getState();
    applyOps([
      {
        type: 'create_block',
        id: 'r1',
        pageId: 'p1',
        parentId: null,
        orderKey: 'a0',
        text: '((t)) ((t)) ((u))',
      },
    ]);
    expect(counts()).toEqual({ t: 1, u: 1 });
    applyOps([{ type: 'update_text', id: 'r1', text: '((t))' }]);
    applyOps([{ type: 'update_text', id: 'r1', text: '((t))' }]);
    expect(counts()).toEqual({ t: 1 });
    applyOps([{ type: 'delete_block', id: 'r1' }]);
    expect(counts()).toEqual({});
  });

  it('counts on top of server counts, and replays without double counting', () => {
    const store = useStore.getState();
    store.mergeBlocks([text('r1', 'plain')]);
    store.setBlockRefCounts(['t'], { t: 2 });
    const edit: Op = { type: 'update_text', id: 'r1', text: 'see ((t))' };
    store.applyOps([edit]);
    expect(counts()).toEqual({ t: 3 });

    // a refetch resets the block to the server's text, then replays the edit
    store.mergeBlocks([text('r1', 'plain')]);
    store.setBlockRefCounts(['t'], { t: 2 });
    store.applyOps([edit]);
    expect(counts()).toEqual({ t: 3 });
  });

  it('drops the references of a deleted subtree and page', () => {
    const store = useStore.getState();
    store.mergeBlocks([
      text('a', '((t))'),
      text('b', '((t))', { parentId: 'a' }),
      text('c', '((t))', { pageId: 'p2' }),
    ]);
    expect(counts()).toEqual({ t: 3 });
    store.applyOps([{ type: 'delete_block', id: 'a' }]);
    expect(counts()).toEqual({ t: 1 });
    useStore.setState({
      pages: [
        {
          id: 'p2',
          title: 'P2',
          createdAt: 0,
          pinnedOrderKey: null,
          pinnedFolderId: null,
        },
      ],
    });
    store.applyOps([{ type: 'delete_page', id: 'p2', title: 'P2' }]);
    expect(counts()).toEqual({});
  });

  it('takes server counts for the given blocks only, clearing zeros', () => {
    const store = useStore.getState();
    store.setBlockRefCounts(['t', 'u'], { t: 2, u: 1 });
    store.setBlockRefCounts(['u', 'v'], { v: 4 });
    expect(counts()).toEqual({ t: 2, v: 4 });
  });
});
