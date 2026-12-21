import type { Block } from '@taproot/shared';
import { generateKeyBetween } from 'fractional-indexing';

/**
 * The tree a view is showing: all blocks of `pageId`, rooted at `rootParentId`
 * (null for a full page, a block id for a zoomed view).
 */
export interface OutlineCtx {
  pageId: string;
  rootParentId: string | null;
  /** identifies this rendering when the same outline is visible in two panes */
  origin?: string;
}

export function childrenOf(
  blocks: Record<string, Block>,
  pageId: string,
  parentId: string | null,
): Block[] {
  return Object.values(blocks)
    .filter((b) => b.pageId === pageId && b.parentId === parentId)
    .sort((a, b) =>
      a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0,
    );
}

/** depth-first flattening of the visible tree, for arrow-key navigation */
export function visibleOrder(
  blocks: Record<string, Block>,
  ctx: OutlineCtx,
): Block[] {
  const result: Block[] = [];
  const walk = (parentId: string | null) => {
    for (const child of childrenOf(blocks, ctx.pageId, parentId)) {
      result.push(child);
      // a collapsed block is itself visible, but its subtree is not; the view
      // root's own flag is never consulted, so a zoomed block always expands
      if (!child.collapsed) walk(child.id);
    }
  };
  walk(ctx.rootParentId);
  return result;
}

/** Ancestors of a block, excluding the block itself. Guards malformed cycles. */
export function ancestorIds(
  blocks: Record<string, Block>,
  blockId: string,
): Set<string> {
  const result = new Set<string>();
  const seen = new Set([blockId]);
  let parentId = blocks[blockId]?.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    result.add(parentId);
    parentId = blocks[parentId]?.parentId ?? null;
  }
  return result;
}

export function oldestAncestorId(
  blocks: Record<string, Block>,
  blockId: string,
): string {
  return [...ancestorIds(blocks, blockId)].at(-1) ?? blockId;
}

export function siblingsOf(
  blocks: Record<string, Block>,
  block: Block,
): Block[] {
  return childrenOf(blocks, block.pageId, block.parentId);
}

export function hasChildren(
  blocks: Record<string, Block>,
  blockId: string,
): boolean {
  return Object.values(blocks).some((b) => b.parentId === blockId);
}

/** the subtree rooted at rootId, found by fixpoint since blocks is unordered */
export function subtreeIds(
  blocks: Record<string, Block>,
  rootId: string,
): Set<string> {
  const doomed = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const block of Object.values(blocks)) {
      if (
        block.parentId &&
        doomed.has(block.parentId) &&
        !doomed.has(block.id)
      ) {
        doomed.add(block.id);
        grew = true;
      }
    }
  }
  return doomed;
}

/**
 * The order key that puts `blockId` after `afterId` (null = first) among the
 * children of `parentId`; null when the move is a no-op or impossible (into
 * its own subtree, or after a block that isn't a child of `parentId`).
 */
export function orderKeyForMove(
  blocks: Record<string, Block>,
  blockId: string,
  parentId: string | null,
  afterId: string | null,
): string | null {
  const block = blocks[blockId];
  if (!block) return null;
  if (parentId !== null && subtreeIds(blocks, blockId).has(parentId))
    return null;
  const current = siblingsOf(blocks, block);
  const previous = current[current.findIndex((b) => b.id === blockId) - 1];
  if (block.parentId === parentId && (previous?.id ?? null) === afterId)
    return null;

  const siblings = childrenOf(blocks, block.pageId, parentId).filter(
    (b) => b.id !== blockId,
  );
  const at = siblings.findIndex((b) => b.id === afterId) + 1;
  if (afterId !== null && at === 0) return null;
  return generateKeyBetween(
    siblings[at - 1]?.orderKey ?? null,
    siblings[at]?.orderKey ?? null,
  );
}
