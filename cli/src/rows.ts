import { plainText } from '@taproot/shared';
import { styleText } from 'node:util';
import type { Api, BlockNode } from './api.js';
import { UserError } from './errors.js';
import {
  clean,
  dim,
  formatBlock,
  formatTree,
  heading,
  itemNodes,
  loadReferences,
} from './render.js';
import type { Item, Section } from './views.js';

// ---------------------------------------------------------------------------
// The two halves of the split screen. fzf shows one row per block and hands
// back the row's key: to us when a key is pressed, and to `tap __preview` for
// the right side.
// ---------------------------------------------------------------------------

export interface Row {
  /** `block:<id>` or `page:<title>` */
  key: string;
  label: string;
  item: Item;
}

interface FlatItem {
  item: Item;
  depth: number;
}

/** An outline becomes one row per block, however deep; other blocks one each. */
function flatten(section: Section): FlatItem[] {
  const walk = (
    node: BlockNode,
    pageTitle: string,
    depth: number,
  ): FlatItem[] => [
    { item: { type: 'block', node, pageTitle }, depth },
    ...(node.children ?? []).flatMap((child) =>
      walk(child, pageTitle, depth + 1),
    ),
  ];
  return section.items.flatMap((item) =>
    section.outline && item.type === 'block'
      ? walk(item.node, item.pageTitle, 0)
      : [{ item, depth: 0 }],
  );
}

export async function buildRows(api: Api, sections: Section[]): Promise<Row[]> {
  const flat = sections.flatMap((section) =>
    flatten(section).map((entry) => ({ ...entry, outline: section.outline })),
  );
  const references = await loadReferences(
    api,
    itemNodes(flat.map(({ item }) => item)).map(({ id, text }) => ({
      id,
      text,
    })),
  );
  return flat.map(({ item, depth, outline }) => {
    if (item.type === 'page') {
      const label = styleText('cyan', `[[${clean(item.title)}]]`);
      return { key: `page:${item.title}`, label, item };
    }
    const text = formatBlock(item.node, references);
    return {
      key: `block:${item.node.id}`,
      label: outline
        ? `${'  '.repeat(depth)}${text}`
        : `${text}  ${dim(item.pageTitle)}`,
      item,
    };
  });
}

export const formatRows = (rows: Row[]): string =>
  rows.map((row) => `${row.key}\t${row.label}`).join('\n');

/** The right side: a block with its parents and everything below it. */
export async function formatPreview(api: Api, key: string): Promise<string> {
  const [, type, value] = /^(block|page):(.+)$/.exec(key) ?? [];
  if (type === 'page') return previewPage(api, value!);
  if (type === 'block') return previewBlock(api, value!);
  throw new UserError(`unknown row: ${key}`);
}

async function previewPage(api: Api, title: string): Promise<string> {
  const page = await api.page(title);
  if (!page) return dim('This page no longer exists.');
  const references = await loadReferences(api, page.blocks);
  const count = page.linkedRefs.reduce(
    (sum, group) => sum + group.blocks.length,
    0,
  );
  return [
    heading(title),
    '',
    ...page.blocks.flatMap((node) => formatTree(node, references)),
    '',
    dim(`${count} ${count === 1 ? 'reference' : 'references'}`),
  ].join('\n');
}

async function previewBlock(api: Api, id: string): Promise<string> {
  const { pageTitle, breadcrumb, block } = await api.block(id);
  const references = await loadReferences(api, [...breadcrumb, block]);
  const [own, ...below] = formatTree(block, references, breadcrumb.length);
  return [
    heading(pageTitle),
    '',
    ...breadcrumb.map((parent, depth) =>
      dim(
        `${'  '.repeat(depth)}- ${plainText(parent.text, (ref) => references.get(ref))}`,
      ),
    ),
    styleText('bold', own!),
    ...below,
    ...(block.kind === 'chat' ? await previewChat(api, id) : []),
  ].join('\n');
}

async function previewChat(api: Api, id: string): Promise<string[]> {
  const { messages } = await api.chat(id);
  return messages.flatMap(({ role, text }) => [
    '',
    heading(role === 'user' ? 'You' : role),
    ...text.split('\n').map(clean),
  ]);
}
