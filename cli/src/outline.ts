import { nanoid } from 'nanoid';
import type { InputNode } from './api.js';

const TAB_WIDTH = 4;
const LINE_RE = /^(\s*)(?:[-*•] +)?(.*)$/;

/**
 * Turn an indented list into nested blocks: one line is one block, deeper
 * indentation nests it. List bullets are dropped, blank lines skipped.
 */
export function parseOutline(text: string): InputNode[] {
  const roots: InputNode[] = [];
  const open: { indent: number; children: InputNode[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [, space = '', content = ''] = LINE_RE.exec(line) ?? [];
    if (content.trim() === '') continue;
    const indent = space.replaceAll('\t', ' '.repeat(TAB_WIDTH)).length;
    while (open.length > 0 && open.at(-1)!.indent >= indent) open.pop();
    const children: InputNode[] = [];
    (open.at(-1)?.children ?? roots).push({
      id: nanoid(),
      text: content.trimEnd(),
      children,
    });
    open.push({ indent, children });
  }
  return roots;
}
