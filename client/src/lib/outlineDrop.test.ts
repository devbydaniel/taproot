import { describe, expect, it } from 'vitest';
import { resolveOutlineDrop, type OutlineRow } from './outlineDrop';

const INDENT = 30;
const HEIGHT = 20;

/** rows from [id, parentId, depth, collapsed?], stacked top to bottom */
function rows(spec: [string, string | null, number, boolean?][]): OutlineRow[] {
  return spec.map(([id, parentId, depth, collapsed = false], index) => ({
    id,
    parentId,
    top: index * HEIGHT,
    bottom: (index + 1) * HEIGHT,
    left: depth * INDENT,
    collapsed,
  }));
}

/** a point in the gap below row `index`, at nesting depth `depth` */
const at = (index: number, depth: number) => ({
  x: depth * INDENT,
  y: (index + 1) * HEIGHT + 1,
});

// a
//   a1
//   a2
// b
// c
const tree = rows([
  ['a', null, 0],
  ['a1', 'a', 1],
  ['a2', 'a', 1],
  ['b', null, 0],
  ['c', null, 0],
]);

describe('resolveOutlineDrop', () => {
  it('drops before the first row', () => {
    expect(resolveOutlineDrop(tree, 'c', { x: 0, y: 2 }, INDENT)).toEqual({
      parentId: null,
      afterId: null,
      line: { top: 0, left: 0 },
    });
  });

  it('drops between siblings at the same depth', () => {
    const drop = resolveOutlineDrop(tree, 'c', at(3, 0), INDENT);
    expect(drop).toMatchObject({ parentId: null, afterId: 'b' });
  });

  it('nests under the row above when dragged right', () => {
    const drop = resolveOutlineDrop(tree, 'c', at(3, 1), INDENT);
    expect(drop).toMatchObject({
      parentId: 'b',
      afterId: null,
      line: { left: INDENT },
    });
  });

  it('becomes the first child below an expanded parent, whatever the x', () => {
    const drop = resolveOutlineDrop(tree, 'c', at(0, 0), INDENT);
    expect(drop).toMatchObject({ parentId: 'a', afterId: null });
  });

  it('outdents past the end of a subtree when dragged left', () => {
    expect(resolveOutlineDrop(tree, 'c', at(2, 1), INDENT)).toMatchObject({
      parentId: 'a',
      afterId: 'a2',
    });
    expect(resolveOutlineDrop(tree, 'c', at(2, 0), INDENT)).toMatchObject({
      parentId: null,
      afterId: 'a',
    });
  });

  it('does not drop into a collapsed block', () => {
    const collapsed = rows([
      ['a', null, 0, true],
      ['b', null, 0],
    ]);
    expect(resolveOutlineDrop(collapsed, 'b', at(0, 1), INDENT)).toMatchObject({
      parentId: null,
      afterId: 'a',
    });
  });

  it('never targets the dragged subtree', () => {
    // dragging `a` over its own children lands between nothing and b
    const drop = resolveOutlineDrop(tree, 'a', at(1, 2), INDENT);
    expect(drop).toMatchObject({ parentId: null, afterId: null });
  });

  it('keeps zoomed views rooted at the zoom block', () => {
    const zoomed = rows([
      ['x', 'root', 0],
      ['y', 'root', 0],
    ]);
    expect(
      resolveOutlineDrop(zoomed, 'y', { x: 0, y: 2 }, INDENT),
    ).toMatchObject({ parentId: 'root', afterId: null });
  });

  it('returns null when nothing else is visible', () => {
    expect(
      resolveOutlineDrop(rows([['a', null, 0]]), 'a', at(0, 0), INDENT),
    ).toBeNull();
  });
});
