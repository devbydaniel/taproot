import { describe, expect, it } from 'vitest';
import { CHAT_AUTO_TITLE_MAX, chatTitleFromMessage } from './chat.js';

describe('chatTitleFromMessage', () => {
  it('takes the first non-blank line, trimmed', () => {
    expect(chatTitleFromMessage('\n  \n  draft the ad  \nmore')).toBe(
      'draft the ad',
    );
  });

  it('cuts to the title limit without splitting an emoji', () => {
    const long = `${'a'.repeat(CHAT_AUTO_TITLE_MAX - 1)}🚀rest`;
    const title = chatTitleFromMessage(long);
    expect(Array.from(title)).toHaveLength(CHAT_AUTO_TITLE_MAX);
    expect(title.endsWith('🚀')).toBe(true);
  });

  it('is empty for a blank message', () => {
    expect(chatTitleFromMessage(' \n\t')).toBe('');
  });
});
