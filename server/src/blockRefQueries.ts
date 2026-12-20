import {
  extractBlockReferences,
  type Block,
  type BlockRefCounts,
  type BlockSearchPayload,
} from '@taproot/shared';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Store } from './db.js';
import { blockRefs, blocks, pages } from './schema.js';

// Read side of ((block references)): the blocks a view's texts reference,
// how often blocks are referenced, and the block search behind completion.
// The referencing blocks of one block: blockRefSources (grouped in
// queries.ts like linked refs).

/** How deep referencedBlocks follows references inside referenced blocks. */
const REFERENCED_BLOCK_DEPTH = 3;

/**
 * The blocks the given blocks' texts reference via ((id)), plus the blocks
 * those reference, a few levels deep (cycles end there too) — one batched
 * query per level. Blocks already in `shown` are left out; missing targets
 * (deleted blocks) simply aren't returned.
 */
export function referencedBlocks(store: Store, shown: Block[]): Block[] {
  const known = new Set(shown.map((block) => block.id));
  const found: Block[] = [];
  let sources = shown;
  for (let level = 0; level < REFERENCED_BLOCK_DEPTH; level++) {
    const ids = [
      ...new Set(
        sources.flatMap((block) => extractBlockReferences(block.text)),
      ),
    ].filter((id) => !known.has(id));
    if (ids.length === 0) break;
    for (const id of ids) known.add(id);
    sources = store.db
      .select()
      .from(blocks)
      .where(inArray(blocks.id, ids))
      .all();
    found.push(...sources);
  }
  return found;
}

/** How many blocks reference each of the given blocks via ((id)). */
export function blockRefCounts(store: Store, shown: Block[]): BlockRefCounts {
  const ids = [...new Set(shown.map((block) => block.id))];
  if (ids.length === 0) return {};
  const rows = store.db
    .select({ id: blockRefs.targetBlockId, count: count() })
    .from(blockRefs)
    .where(inArray(blockRefs.targetBlockId, ids))
    .groupBy(blockRefs.targetBlockId)
    .all();
  return Object.fromEntries(rows.map((row) => [row.id, row.count]));
}

/** The blocks whose text references `blockId` via ((id)). */
export function blockRefSources(store: Store, blockId: string): Block[] {
  return store.db
    .select({ block: blocks })
    .from(blockRefs)
    .innerJoin(blocks, eq(blockRefs.sourceBlockId, blocks.id))
    .where(eq(blockRefs.targetBlockId, blockId))
    .all()
    .map((row) => row.block);
}

const BLOCK_SEARCH_LIMIT = 20;

/** LIKE pattern matching `term` literally anywhere (escape char: backslash). */
const containsPattern = (term: string) =>
  `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/**
 * Text blocks containing every whitespace-separated word of `query`
 * (case-insensitive for ASCII), most recently edited first — the candidates
 * for a ((block reference)).
 */
export function searchBlocks(store: Store, query: string): BlockSearchPayload {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { results: [] };
  const rows = store.db
    .select({ block: blocks, page: pages })
    .from(blocks)
    .innerJoin(pages, eq(blocks.pageId, pages.id))
    .where(
      and(
        eq(blocks.kind, 'text'),
        ...words.map(
          (word) =>
            sql`${blocks.text} LIKE ${containsPattern(word)} ESCAPE '\\'`,
        ),
      ),
    )
    .orderBy(desc(blocks.updatedAt))
    .limit(BLOCK_SEARCH_LIMIT)
    .all();
  return { results: rows };
}
