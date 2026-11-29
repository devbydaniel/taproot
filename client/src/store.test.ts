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
