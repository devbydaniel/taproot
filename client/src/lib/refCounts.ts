import {
  extractBlockReferences,
  hasTextContent,
  type Block,
  type BlockRefCounts,
  type Op,
} from '@taproot/shared';
import { subtreeIds } from './outline';

/** the referenced-block ids of a block's text, counted once per block */
function blockRefTargets(block: Block | undefined): string[] {
  return block && hasTextContent(block.kind)
    ? extractBlockReferences(block.text)
    : [];
}

/**
 * Move reference counts along with the texts of the blocks `touched`, from
 * their state in `before` to the one in `after`. Every text change in the
 * store goes through here (ops and snapshot installs alike), so the counts
 * stay true to the texts; a block not loaded can't be diffed and waits for
 * the next server snapshot.
 */
export function adjustRefCounts(
  counts: BlockRefCounts,
  before: Record<string, Block>,
  after: Record<string, Block>,
  touched: Iterable<string>,
): BlockRefCounts {
  const delta = new Map<string, number>();
  for (const id of new Set(touched)) {
    for (const target of blockRefTargets(before[id]))
      delta.set(target, (delta.get(target) ?? 0) - 1);
    for (const target of blockRefTargets(after[id]))
      delta.set(target, (delta.get(target) ?? 0) + 1);
  }
  if ([...delta.values()].every((change) => change === 0)) return counts;
  const next = { ...counts };
  for (const [target, change] of delta) {
    const total = (next[target] ?? 0) + change;
    if (total > 0) next[target] = total;
    else delete next[target];
  }
  return next;
}

/** Reference-count counterpart of applyOpToBlocks (see adjustRefCounts). */
export function applyOpToRefCounts(
  counts: BlockRefCounts,
  before: Record<string, Block>,
  after: Record<string, Block>,
  op: Op,
): BlockRefCounts {
  if (op.type === 'create_block' || op.type === 'update_text')
    return adjustRefCounts(counts, before, after, [op.id]);
  if (op.type === 'delete_block')
    return adjustRefCounts(counts, before, after, subtreeIds(before, op.id));
  if (op.type === 'delete_page')
    return adjustRefCounts(
      counts,
      before,
      after,
      Object.values(before)
        .filter((block) => block.pageId === op.id)
        .map((block) => block.id),
    );
  return counts;
}
