import type { Root } from 'mdast';
import { describe, expect, it } from 'vitest';
import {
  chatUrlTransform,
  pageLinkTitle,
  pageLinkUrl,
  remarkWikilinks,
} from './chatMarkdown';

// mdast trees as remark-parse builds them; rendering is react-markdown's job
const transform = (tree: Root) => {
  remarkWikilinks()(tree);
  return tree;
};

describe('remarkWikilinks', () => {
  it('splits text at [[links]], also below emphasis and in lists', () => {
    const tree = transform({
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'See [[Q1 hiring]] and ' },
            {
              type: 'emphasis',
              children: [{ type: 'text', value: '[[A/B]]' }],
            },
          ],
        },
        {
          type: 'list',
          children: [
            {
              type: 'listItem',
              children: [
                {
                  type: 'paragraph',
                  children: [{ type: 'text', value: '[[Senior role]] done' }],
                },
              ],
            },
          ],
        },
      ],
    });
    const link = (title: string) => ({
      type: 'link',
      url: pageLinkUrl(title),
      children: [{ type: 'text', value: title }],
    });
    expect(tree.children[0]).toEqual({
      type: 'paragraph',
      children: [
        { type: 'text', value: 'See ' },
        link('Q1 hiring'),
        { type: 'text', value: ' and ' },
        { type: 'emphasis', children: [link('A/B')] },
      ],
    });
    expect(JSON.stringify(tree.children[1])).toContain(
      JSON.stringify(link('Senior role')),
    );
  });

  it('leaves code, existing links and #tags alone', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'inlineCode', value: '[[not a link]]' },
            { type: 'text', value: ' #tag' },
            {
              type: 'link',
              url: 'https://example.com',
              children: [{ type: 'text', value: '[[inside]]' }],
            },
          ],
        },
        { type: 'code', value: '[[nor this]]' },
      ],
    };
    const before = structuredClone(tree);
    expect(transform(tree)).toEqual(before);
  });
});

describe('page link URLs', () => {
  it('round-trip titles with any characters', () => {
    expect(pageLinkTitle(pageLinkUrl('A/B ? #1 %'))).toBe('A/B ? #1 %');
    expect(pageLinkTitle('https://example.com')).toBeNull();
  });

  it('only page links bypass the URL sanitizer', () => {
    expect(chatUrlTransform(pageLinkUrl('Q1'))).toBe(pageLinkUrl('Q1'));
    expect(chatUrlTransform('https://example.com/a')).toBe(
      'https://example.com/a',
    );
    expect(chatUrlTransform('javascript:alert(1)')).toBe('');
  });
});
