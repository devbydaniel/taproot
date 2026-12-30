import {
  extractBlockReferences,
  isOpenTaskState,
  parseTask,
  plainText,
  segmentText,
} from '@taproot/shared';
import { styleText } from 'node:util';
import type { Api, BlockNode } from './api.js';
import { ignoreRejected, type Item, type Section } from './views.js';

/** Texts of the blocks referenced as ((id)), by id. */
export type References = Map<string, string>;

/** References can be nested; the app follows them this deep as well. */
const REFERENCE_DEPTH = 3;

// notes can hold pasted text: control characters would steer the terminal
// eslint-disable-next-line no-control-regex -- these are what has to go
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g;
export const clean = (text: string): string => text.replace(CONTROL, ' ');

export const heading = (text: string): string => styleText('bold', clean(text));
export const dim = (text: string): string => styleText('dim', clean(text));

const textsOf = (node: BlockNode): string[] => [
  node.text,
  ...(node.children ?? []).flatMap(textsOf),
];

/** Fetch what the blocks reference as ((id)), so it can be shown in place. */
export async function loadReferences(
  api: Api,
  nodes: BlockNode[],
): Promise<References> {
  const references: References = new Map();
  const missing = new Set<string>();
  let texts = nodes.flatMap(textsOf);
  for (let depth = 0; depth < REFERENCE_DEPTH; depth++) {
    const ids = [...new Set(texts.flatMap(extractBlockReferences))].filter(
      (id) => !references.has(id) && !missing.has(id),
    );
    if (ids.length === 0) break;
    const found = await Promise.all(
      ids.map((id) => api.block(id).catch(ignoreRejected)),
    );
    texts = [];
    for (const [index, payload] of found.entries()) {
      if (!payload) {
        missing.add(ids[index]!);
        continue;
      }
      references.set(ids[index]!, payload.block.text);
      texts.push(payload.block.text);
    }
  }
  return references;
}

const KIND_LABELS = {
  drawing: '(drawing)',
  doc: '(document)',
  chat: '(chat)',
} as const;

/** One block on one line, with its links and task state coloured. */
export function formatBlock(node: BlockNode, references: References): string {
  if (node.kind === 'drawing' || node.kind === 'doc') {
    return dim(KIND_LABELS[node.kind]);
  }
  const task = parseTask(node.text);
  const body = segmentText(task ? task.rest : node.text)
    .map((segment) => {
      switch (segment.type) {
        case 'text':
          return clean(segment.value);
        case 'url':
          return styleText('underline', clean(segment.url));
        case 'link':
        case 'tag':
          return styleText('cyan', clean(segment.raw));
        case 'blockref':
          return styleText(
            'italic',
            clean(plainText(segment.raw, (id) => references.get(id))),
          );
      }
    })
    .join('');
  if (node.kind === 'chat') return `${dim(KIND_LABELS.chat)} ${body}`;
  if (!task) return body;
  const color = isOpenTaskState(task.state) ? 'yellow' : 'green';
  return `${styleText(color, task.state)} ${body}`;
}

/** A block and everything below it as an indented list. */
export function formatTree(
  node: BlockNode,
  references: References,
  depth = 0,
): string[] {
  return [
    `${'  '.repeat(depth)}- ${formatBlock(node, references)}`,
    ...(node.children ?? []).flatMap((child) =>
      formatTree(child, references, depth + 1),
    ),
  ];
}

export const itemNodes = (items: Item[]): BlockNode[] =>
  items.flatMap((item) => (item.type === 'block' ? [item.node] : []));

/** Sections as text; `nested` includes what is below each block. */
export async function formatSections(
  api: Api,
  sections: Section[],
  nested: boolean,
): Promise<string> {
  const shown = sections.map((section) => ({
    ...section,
    items: nested ? section.items : section.items.map(withoutChildren),
  }));
  const references = await loadReferences(
    api,
    shown.flatMap((section) => itemNodes(section.items)),
  );
  return shown
    .map((section) =>
      [
        heading(section.heading),
        ...section.items.flatMap((item) =>
          item.type === 'page'
            ? [`- ${styleText('cyan', `[[${clean(item.title)}]]`)}`]
            : formatTree(item.node, references),
        ),
      ].join('\n'),
    )
    .join('\n\n');
}

const withoutChildren = (item: Item): Item =>
  item.type === 'page'
    ? item
    : { ...item, node: { ...item.node, children: undefined } };
