import { describe, expect, it } from 'vitest';
import {
  extractBlockReferences,
  extractPageReferences,
  extractWikilinks,
  findBlockReferences,
  findOpenBlockReference,
  findOpenPageReference,
  findPageReferences,
  findWikilinks,
  formatBlockReference,
  formatPageTag,
  plainText,
  removePageReferences,
  renamePageReferences,
  segmentText,
} from './wikilinks.js';

describe('extractWikilinks', () => {
  it('extracts unique trimmed titles', () => {
    expect(
      extractWikilinks('see [[Foo]] and [[ Bar Baz ]] and [[Foo]]'),
    ).toEqual(['Foo', 'Bar Baz']);
  });

  it('ignores empty and unclosed links', () => {
    expect(extractWikilinks('[[  ]] [[unclosed and [[Real]]')).toEqual([
      'Real',
    ]);
  });

  it('returns empty for plain text', () => {
    expect(extractWikilinks('no links here')).toEqual([]);
  });

  it('does not treat multi-word tags as wikilinks', () => {
    expect(extractWikilinks('#[[Tagged Page]] [[Linked Page]]')).toEqual([
      'Linked Page',
    ]);
  });
});

describe('open page references', () => {
  it('finds unfinished links and tags at the cursor', () => {
    expect(findOpenPageReference('see [[Proj')).toEqual({
      type: 'link',
      query: 'Proj',
      from: 6,
    });
    expect(findOpenPageReference('see #proj')).toEqual({
      type: 'tag',
      query: 'proj',
      from: 4,
    });
    expect(findOpenPageReference('#')).toEqual({
      type: 'tag',
      query: '',
      from: 0,
    });
  });

  it('treats an unfinished bracketed tag as a bracketed reference', () => {
    expect(findOpenPageReference('see #[[Project')).toEqual({
      type: 'link',
      query: 'Project',
      from: 7,
    });
  });

  it('supports completion at a cursor before the end of the text', () => {
    expect(findOpenPageReference('see #proj later', 9)).toEqual({
      type: 'tag',
      query: 'proj',
      from: 4,
    });
  });

  it('rejects hashes inside words, repeated hashes, and URL fragments', () => {
    expect(findOpenPageReference('word#suffix')).toBeNull();
    expect(findOpenPageReference('##tag')).toBeNull();
    expect(findOpenPageReference('https://example.com/#fragment')).toBeNull();
  });
});

describe('formatPageTag', () => {
  it('uses bare tags for representable titles', () => {
    expect(formatPageTag('project')).toBe('#project');
    expect(formatPageTag('two-words')).toBe('#two-words');
    expect(formatPageTag('日本語')).toBe('#日本語');
  });

  it('uses bracketed tags for multi-word titles', () => {
    expect(formatPageTag('Project Alpha')).toBe('#[[Project Alpha]]');
  });
});

describe('page references', () => {
  it('extracts single-word and multi-word tags alongside wikilinks', () => {
    expect(
      extractPageReferences(
        '#project #[[Project Alpha]] [[Project Alpha]] #two-words',
      ),
    ).toEqual(['project', 'Project Alpha', 'two-words']);
  });

  it('supports unicode tags and ignores hashes inside words and URLs', () => {
    expect(
      extractPageReferences(
        '#café #日本語 word#suffix https://example.com/#fragment',
      ),
    ).toEqual(['café', '日本語']);
  });

  it('returns tag markup and title spans', () => {
    expect(findPageReferences('#tag #[[ multi word ]] [[Page]]')).toEqual([
      {
        type: 'tag',
        title: 'tag',
        raw: '#tag',
        from: 0,
        to: 4,
        titleFrom: 1,
        titleTo: 4,
      },
      {
        type: 'tag',
        title: 'multi word',
        raw: '#[[ multi word ]]',
        from: 5,
        to: 22,
        titleFrom: 8,
        titleTo: 20,
      },
      {
        type: 'link',
        title: 'Page',
        raw: '[[Page]]',
        from: 23,
        to: 31,
        titleFrom: 25,
        titleTo: 29,
      },
    ]);
  });
});

describe('renamePageReferences', () => {
  it('renames exact wikilinks and both tag forms', () => {
    expect(
      renamePageReferences(
        '[[Old]] #Old #[[Old]] [[Old News]] plain Old',
        'Old',
        'New',
      ),
    ).toBe('[[New]] #New #[[New]] [[Old News]] plain Old');
  });

  it('promotes a single-word tag when the new title contains spaces', () => {
    expect(renamePageReferences('#old', 'old', 'New Name')).toBe(
      '#[[New Name]]',
    );
  });

  it('normalizes whitespace inside bracketed references', () => {
    expect(renamePageReferences('[[ Old ]] #[[ Old ]]', 'Old', 'New')).toBe(
      '[[New]] #[[New]]',
    );
  });

  it('converts deleted-page references to visible plain text', () => {
    expect(
      removePageReferences('[[Old]] #Old #[[Old]] [[Other]] plain Old', 'Old'),
    ).toBe('Old Old Old [[Other]] plain Old');
  });
});

describe('findWikilinks', () => {
  it('returns titles with their document spans', () => {
    expect(findWikilinks('a [[B]] and [[ C ]]')).toEqual([
      { title: 'B', from: 2, to: 7 },
      { title: 'C', from: 12, to: 19 },
    ]);
  });

  it('returns empty for plain text', () => {
    expect(findWikilinks('no links')).toEqual([]);
  });
});

describe('segmentText', () => {
  it('splits text around links', () => {
    expect(segmentText('a [[B]] c')).toEqual([
      { type: 'text', value: 'a ' },
      { type: 'link', title: 'B', raw: '[[B]]' },
      { type: 'text', value: ' c' },
    ]);
  });

  it('handles adjacent links and trailing text', () => {
    expect(segmentText('[[A]][[B]]!')).toEqual([
      { type: 'link', title: 'A', raw: '[[A]]' },
      { type: 'link', title: 'B', raw: '[[B]]' },
      { type: 'text', value: '!' },
    ]);
  });

  it('splits single-word and multi-word tags from text', () => {
    expect(segmentText('use #one and #[[Two Words]]')).toEqual([
      { type: 'text', value: 'use ' },
      { type: 'tag', title: 'one', raw: '#one' },
      { type: 'text', value: ' and ' },
      { type: 'tag', title: 'Two Words', raw: '#[[Two Words]]' },
    ]);
  });

  it('splits out a bare URL', () => {
    expect(segmentText('https://example.com')).toEqual([
      { type: 'url', url: 'https://example.com' },
    ]);
  });

  it('splits URLs mid-sentence', () => {
    expect(segmentText('see http://a.io/x for details')).toEqual([
      { type: 'text', value: 'see ' },
      { type: 'url', url: 'http://a.io/x' },
      { type: 'text', value: ' for details' },
    ]);
  });

  it('trims trailing punctuation from URLs', () => {
    expect(segmentText('(see https://x.com/a).')).toEqual([
      { type: 'text', value: '(see ' },
      { type: 'url', url: 'https://x.com/a' },
      { type: 'text', value: ').' },
    ]);
  });

  it('interleaves URLs and wikilinks', () => {
    expect(segmentText('https://a.com [[B]] https://c.com')).toEqual([
      { type: 'url', url: 'https://a.com' },
      { type: 'text', value: ' ' },
      { type: 'link', title: 'B', raw: '[[B]]' },
      { type: 'text', value: ' ' },
      { type: 'url', url: 'https://c.com' },
    ]);
  });

  it('keeps a URL inside a wikilink as a wikilink', () => {
    expect(segmentText('[[https://example.com]]')).toEqual([
      {
        type: 'link',
        title: 'https://example.com',
        raw: '[[https://example.com]]',
      },
    ]);
  });

  it('does not match bare domains or other protocols', () => {
    expect(segmentText('example.com and ftp://foo')).toEqual([
      { type: 'text', value: 'example.com and ftp://foo' },
    ]);
  });
});

describe('block references', () => {
  it('finds ((id)) spans with positions', () => {
    expect(findBlockReferences('see ((abc_D-1)) and ((x))')).toEqual([
      { id: 'abc_D-1', raw: '((abc_D-1))', from: 4, to: 15 },
      { id: 'x', raw: '((x))', from: 20, to: 25 },
    ]);
  });

  it('ignores empty, unclosed and non-id parentheses', () => {
    expect(findBlockReferences('(()) ((a b)) ((open ((a.b)) (single)')).toEqual(
      [],
    );
  });

  it('extracts unique ids', () => {
    expect(extractBlockReferences('((a)) ((b)) ((a))')).toEqual(['a', 'b']);
  });

  it('formats a block id as a reference', () => {
    expect(formatBlockReference('abc')).toBe('((abc))');
  });

  it('finds an unfinished reference before the cursor', () => {
    expect(findOpenBlockReference('see ((meet')).toEqual({
      query: 'meet',
      from: 6,
    });
    expect(findOpenBlockReference('((')).toEqual({ query: '', from: 2 });
    expect(findOpenBlockReference('((done)) more')).toBeNull();
    expect(findOpenBlockReference('((ab', 3)).toEqual({ query: 'a', from: 2 });
  });

  it('segments block references between text and page references', () => {
    expect(segmentText('a ((x1)) [[B]]((y))')).toEqual([
      { type: 'text', value: 'a ' },
      { type: 'blockref', id: 'x1', raw: '((x1))' },
      { type: 'text', value: ' ' },
      { type: 'link', title: 'B', raw: '[[B]]' },
      { type: 'blockref', id: 'y', raw: '((y))' },
    ]);
  });

  it('keeps a block reference inside a wikilink title as the wikilink', () => {
    expect(segmentText('[[((x))]]')).toEqual([
      { type: 'link', title: '((x))', raw: '[[((x))]]' },
    ]);
  });
});

describe('plainText', () => {
  const texts: Record<string, string> = {
    a: 'Alpha [[Page]]',
    b: 'see ((a))',
    loop: 'again ((loop))',
  };
  const resolve = (id: string) => texts[id];

  it('renders page references as titles and block references as their text', () => {
    expect(plainText('#tag: ((b)) https://x.io', resolve)).toBe(
      'tag: see Alpha Page https://x.io',
    );
  });

  it('keeps unresolvable block references raw', () => {
    expect(plainText('gone ((zzz))', resolve)).toBe('gone ((zzz))');
    expect(plainText('no resolver ((a))')).toBe('no resolver ((a))');
  });

  it('stops following a reference cycle', () => {
    expect(plainText('((loop))', resolve)).toBe('again again again ((loop))');
  });
});

describe('number tags', () => {
  it('treats #1234 and #12-14 as plain text, not page references', () => {
    expect(findPageReferences('opened #2516 and #1037-1039')).toEqual([]);
  });

  it('keeps date tags and tags with letters', () => {
    const titles = findPageReferences('#2026-11-26 #1on1 #[[1234]]').map(
      (reference) => reference.title,
    );
    expect(titles).toEqual(['2026-11-26', '1on1', '1234']);
  });
});
