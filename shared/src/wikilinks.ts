import { isDailyTitle } from './daily.js';

const PAGE_REFERENCE =
  /(?<![\p{L}\p{N}_/#=?&])#(?:\[\[([^[\]\n]+?)\]\]|([\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?))|\[\[([^[\]\n]+?)\]\]/gu;
const SINGLE_TAG_TITLE = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u;
const INVALID_TAG_PRECEDER = /[\p{L}\p{N}_/#=?&]/u;
/** #1234 and #12-14 are issue/PR numbers, not pages; #2026-11-26 stays a date tag. */
const NUMBER_TAG = /^[\d_-]+$/u;

export interface PageReference {
  type: 'link' | 'tag';
  title: string;
  raw: string;
  from: number;
  to: number;
  /** Span of the title itself, excluding [[...]], #[[...]], or # markup. */
  titleFrom: number;
  titleTo: number;
}

export interface OpenPageReference {
  type: 'link' | 'tag';
  query: string;
  /** Start of the text that completion should replace. */
  from: number;
}

/**
 * Find an unfinished page reference immediately before the cursor.
 * Bracketed tags (`#[[query`) are returned as links because completion keeps
 * their existing `#` prefix and only replaces the title after `[[`.
 */
export function findOpenPageReference(
  text: string,
  cursor = text.length,
): OpenPageReference | null {
  const before = text.slice(0, cursor);
  const link = /\[\[([^[\]\n]*)$/u.exec(before);
  if (link) {
    const query = link[1] ?? '';
    return {
      type: 'link',
      query,
      from: cursor - query.length,
    };
  }

  const tag = /#([\p{L}\p{N}_-]*)$/u.exec(before);
  if (!tag) return null;
  const previous = tag.index === 0 ? '' : before.charAt(tag.index - 1);
  if (previous && INVALID_TAG_PRECEDER.test(previous)) return null;
  return { type: 'tag', query: tag[1] ?? '', from: tag.index };
}

/** Render a page title using the shortest valid tag representation. */
export function formatPageTag(title: string): string {
  return SINGLE_TAG_TITLE.test(title) ? `#${title}` : `#[[${title}]]`;
}

/** All page-reference spans: [[links]], #tags, and #[[multi word tags]]. */
export function findPageReferences(text: string): PageReference[] {
  const references: PageReference[] = [];
  for (const match of text.matchAll(PAGE_REFERENCE)) {
    const multiTagTitle = match[1];
    const singleTagTitle = match[2];
    const linkTitle = match[3];
    const type = linkTitle === undefined ? 'tag' : 'link';
    const untrimmedTitle = multiTagTitle ?? singleTagTitle ?? linkTitle!;
    const title = untrimmedTitle.trim();
    if (!title) continue;
    if (
      singleTagTitle !== undefined &&
      NUMBER_TAG.test(title) &&
      !isDailyTitle(title)
    )
      continue;
    const markupLength =
      type === 'link' ? 2 : multiTagTitle === undefined ? 1 : 3;
    references.push({
      type,
      title,
      raw: match[0],
      from: match.index,
      to: match.index + match[0].length,
      titleFrom: match.index + markupLength,
      titleTo: match.index + markupLength + untrimmedTitle.length,
    });
  }
  return references;
}

function rewritePageReferences(
  text: string,
  title: string,
  replacement: (reference: PageReference) => string,
): string {
  const references = findPageReferences(text).filter(
    (reference) => reference.title === title,
  );
  if (references.length === 0) return text;

  let result = '';
  let cursor = 0;
  for (const reference of references) {
    result += text.slice(cursor, reference.from) + replacement(reference);
    cursor = reference.to;
  }
  return result + text.slice(cursor);
}

/**
 * Rename exact page references while preserving their kind. A single-word tag
 * is promoted to #[[...]] when the new title cannot be represented by #word.
 */
export function renamePageReferences(
  text: string,
  oldTitle: string,
  newTitle: string,
): string {
  return rewritePageReferences(text, oldTitle, (reference) => {
    if (reference.type === 'link') return `[[${newTitle}]]`;
    if (reference.raw.startsWith('#[[')) return `#[[${newTitle}]]`;
    return formatPageTag(newTitle);
  });
}

/** Convert exact wikilinks and tags to their visible plain-text title. */
export function removePageReferences(text: string, title: string): string {
  return rewritePageReferences(text, title, (reference) => reference.title);
}

/** Unique, trimmed page titles referenced via [[...]] in the given text. */
export function extractWikilinks(text: string): string[] {
  return [
    ...new Set(
      findPageReferences(text)
        .filter((reference) => reference.type === 'link')
        .map((reference) => reference.title),
    ),
  ];
}

/** Unique page titles referenced by wikilinks or tags in the given text. */
export function extractPageReferences(text: string): string[] {
  return [
    ...new Set(findPageReferences(text).map((reference) => reference.title)),
  ];
}

/** All [[...]] spans with document positions, for editor features that rewrite links in place. */
export function findWikilinks(
  text: string,
): { title: string; from: number; to: number }[] {
  return findPageReferences(text)
    .filter((reference) => reference.type === 'link')
    .map(({ title, from, to }) => ({ title, from, to }));
}

/** ((blockId)): ids are nanoids, so the alphabet is URL-safe base64. */
const BLOCK_REFERENCE = /\(\(([A-Za-z0-9_-]+)\)\)/g;

export interface BlockReference {
  /** id of the referenced (target) block */
  id: string;
  raw: string;
  from: number;
  to: number;
}

/** Render a block id as a block reference. */
export function formatBlockReference(id: string): string {
  return `((${id}))`;
}

/** All ((blockId)) spans in the given text. */
export function findBlockReferences(text: string): BlockReference[] {
  return [...text.matchAll(BLOCK_REFERENCE)].map((match) => ({
    id: match[1]!,
    raw: match[0],
    from: match.index,
    to: match.index + match[0].length,
  }));
}

/** Unique ids of the blocks referenced via ((...)) in the given text. */
export function extractBlockReferences(text: string): string[] {
  return [
    ...new Set(findBlockReferences(text).map((reference) => reference.id)),
  ];
}

export interface OpenBlockReference {
  /** search text typed after `((` */
  query: string;
  /** start of the text that completion should replace, right after `((` */
  from: number;
}

/** An unfinished `((query` immediately before the cursor. */
export function findOpenBlockReference(
  text: string,
  cursor = text.length,
): OpenBlockReference | null {
  const match = /\(\(([^()\n]*)$/u.exec(text.slice(0, cursor));
  if (!match) return null;
  const query = match[1] ?? '';
  return { query, from: cursor - query.length };
}

const URL_RE = /https?:\/\/\S+/g;
const TRAILING_PUNCT = /[.,;:!?"')\]]+$/;

export type TextSegment =
  | { type: 'text'; value: string }
  | { type: 'link'; title: string; raw: string }
  | { type: 'tag'; title: string; raw: string }
  | { type: 'blockref'; id: string; raw: string }
  | { type: 'url'; url: string };

/** Split plain text into text and URL segments (helper for segmentText). */
function segmentUrls(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const url = match[0].replace(TRAILING_PUNCT, '');
    if (match.index > last)
      segments.push({ type: 'text', value: text.slice(last, match.index) });
    segments.push({ type: 'url', url });
    last = match.index + url.length;
  }
  if (last < text.length)
    segments.push({ type: 'text', value: text.slice(last) });
  return segments;
}

interface ReferenceSpan {
  from: number;
  to: number;
  segment: TextSegment;
}

/** Page and block references in text order; a span overlapping an earlier one is dropped. */
function findReferenceSegments(text: string): ReferenceSpan[] {
  const spans: ReferenceSpan[] = [
    ...findPageReferences(text).map(({ type, title, raw, from, to }) => ({
      from,
      to,
      segment: { type, title, raw },
    })),
    ...findBlockReferences(text).map(({ id, raw, from, to }) => ({
      from,
      to,
      segment: { type: 'blockref' as const, id, raw },
    })),
  ].sort((a, b) => a.from - b.from);
  let end = 0;
  return spans.filter((span) => {
    if (span.from < end) return false;
    end = span.to;
    return true;
  });
}

/** Split text into plain, page-reference, block-reference, and URL segments, for rendering. */
export function segmentText(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let last = 0;
  for (const { from, to, segment } of findReferenceSegments(text)) {
    if (from > last) segments.push(...segmentUrls(text.slice(last, from)));
    segments.push(segment);
    last = to;
  }
  if (last < text.length) segments.push(...segmentUrls(text.slice(last)));
  return segments;
}

/** How deep plainText follows block references into block references. */
const PLAIN_TEXT_REF_DEPTH = 3;

/**
 * Block text as the reader sees it: page references as bare titles, block
 * references as the referenced block's text — looked up via `resolveBlock`,
 * the raw ((id)) when it cannot resolve. Nested references resolve a few
 * levels deep, which also stops reference cycles.
 */
export function plainText(
  text: string,
  resolveBlock: (id: string) => string | undefined = () => undefined,
  depth = PLAIN_TEXT_REF_DEPTH,
): string {
  return segmentText(text)
    .map((segment) => {
      switch (segment.type) {
        case 'text':
          return segment.value;
        case 'url':
          return segment.url;
        case 'link':
        case 'tag':
          return segment.title;
        case 'blockref': {
          const target = depth > 0 ? resolveBlock(segment.id) : undefined;
          return target === undefined
            ? segment.raw
            : plainText(target, resolveBlock, depth - 1);
        }
      }
    })
    .join('');
}
