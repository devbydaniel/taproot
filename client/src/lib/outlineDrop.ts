/**
 * Where a dragged outline block lands. The outline is a tree, but on screen it
 * is a list of rows; a drop goes into the gap between two rows (picked by the
 * pointer's y), and the pointer's x picks the depth within the range that gap
 * allows — the Workflowy-style "drag left to outdent".
 */

/** one rendered block line, in document (depth-first) order */
export interface OutlineRow {
  id: string;
  parentId: string | null;
  top: number;
  bottom: number;
  /** x of the bullet, i.e. of the row's depth */
  left: number;
  /** has children, but they are hidden: nothing can be dropped inside */
  collapsed: boolean;
}

export interface OutlineDrop {
  parentId: string | null;
  /** the sibling the block goes after; null = first child */
  afterId: string | null;
  /** where to draw the indicator, in the rows' coordinates */
  line: { top: number; left: number };
}

interface DepthRow extends OutlineRow {
  depth: number;
}

/** rows with depths, minus the dragged block and its subtree (no drop targets) */
function dropTargets(rows: OutlineRow[], draggedId: string): DepthRow[] {
  // rows come depth-first, so a parent is always seen before its children
  const excluded = new Set([draggedId]);
  const byId = new Map<string, DepthRow>();
  for (const row of rows) {
    if (row.id === draggedId || (row.parentId && excluded.has(row.parentId))) {
      excluded.add(row.id);
      continue;
    }
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    byId.set(row.id, { ...row, depth: parent ? parent.depth + 1 : 0 });
  }
  return [...byId.values()];
}

/** the ancestor-or-self of `row` at `depth` */
function ancestorAt(targets: DepthRow[], row: DepthRow, depth: number) {
  let node = row;
  while (node.depth > depth) {
    const parent = targets.find((target) => target.id === node.parentId);
    if (!parent) break;
    node = parent;
  }
  return node;
}

export function resolveOutlineDrop(
  rows: OutlineRow[],
  draggedId: string,
  point: { x: number; y: number },
  indent: number,
): OutlineDrop | null {
  const targets = dropTargets(rows, draggedId);
  const first = targets[0];
  if (!first) return null;

  const gap = targets.findIndex((row) => point.y < (row.top + row.bottom) / 2);
  const above = gap === -1 ? targets.at(-1) : targets[gap - 1];
  const below = gap === -1 ? undefined : targets[gap];

  const minDepth = below?.depth ?? 0;
  const maxDepth = above ? above.depth + (above.collapsed ? 0 : 1) : 0;
  const wanted = Math.round((point.x - first.left) / indent);
  const depth = Math.min(maxDepth, Math.max(minDepth, wanted));
  const line = {
    top: above ? above.bottom : first.top,
    left: first.left + depth * indent,
  };

  if (!above) return { parentId: first.parentId, afterId: null, line };
  if (depth > above.depth) return { parentId: above.id, afterId: null, line };
  const sibling = ancestorAt(targets, above, depth);
  return { parentId: sibling.parentId, afterId: sibling.id, line };
}
