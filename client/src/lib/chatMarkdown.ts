import { findPageReferences } from '@taproot/shared';
import type { Link, Nodes, PhrasingContent, Root, Text } from 'mdast';
import { defaultUrlTransform } from 'react-markdown';

/**
 * Markdown links to Taproot pages carry this scheme until the renderer turns
 * them into page links; react-markdown's URL sanitizer must let it through.
 */
const PAGE_LINK_SCHEME = 'taproot-page:';

export function pageLinkUrl(title: string): string {
  return `${PAGE_LINK_SCHEME}${encodeURIComponent(title)}`;
}

/** The page title a link from remarkWikilinks points to, or null. */
export function pageLinkTitle(url: string | undefined): string | null {
  if (!url?.startsWith(PAGE_LINK_SCHEME)) return null;
  try {
    return decodeURIComponent(url.slice(PAGE_LINK_SCHEME.length));
  } catch {
    return null;
  }
}

/** split one text node at its [[wikilinks]] (syntax: shared/wikilinks.ts) */
function splitText(node: Text): PhrasingContent[] {
  const links = findPageReferences(node.value).filter(
    (reference) => reference.type === 'link',
  );
  if (links.length === 0) return [node];
  const parts: PhrasingContent[] = [];
  let last = 0;
  for (const reference of links) {
    if (reference.from > last)
      parts.push({
        type: 'text',
        value: node.value.slice(last, reference.from),
      });
    const link: Link = {
      type: 'link',
      url: pageLinkUrl(reference.title),
      children: [{ type: 'text', value: reference.title }],
    };
    parts.push(link);
    last = reference.to;
  }
  if (last < node.value.length)
    parts.push({ type: 'text', value: node.value.slice(last) });
  return parts;
}

function visit(node: Nodes) {
  // code holds its text in `value`, so it is never reached; links can't nest
  if (
    !('children' in node) ||
    node.type === 'link' ||
    node.type === 'linkReference'
  )
    return;
  const children: Nodes[] = [];
  for (const child of node.children) {
    if (child.type === 'text') children.push(...splitText(child));
    else {
      visit(child);
      children.push(child);
    }
  }
  // every replacement is phrasing content standing in for a text node
  (node as { children: Nodes[] }).children = children;
}

/** react-markdown urlTransform: page links pass, the rest is sanitized */
export function chatUrlTransform(url: string): string {
  return pageLinkTitle(url) === null ? defaultUrlTransform(url) : url;
}

/**
 * remark plugin: [[Page]] in assistant text becomes a link to that page.
 * Only bracket links — #tags stay text, since a # in prose is rarely meant
 * as a page.
 */
export function remarkWikilinks() {
  return (tree: Root) => visit(tree);
}
