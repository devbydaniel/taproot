import type { Block } from '@taproot/shared';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { installMergedBlocks } from '@/lib/offline/sync';
import { useStore } from '@/store';

/** in-flight lookups by block id, so many references to one block fetch once */
const lookups = new Map<string, Promise<boolean>>();

/**
 * Fetch a referenced block that isn't in the store (payloads normally ship
 * referenced blocks, see PagePayload.referencedBlocks) and install it.
 * Resolves whether the block exists.
 */
export function lookUpBlock(id: string): Promise<boolean> {
  let lookup = lookups.get(id);
  if (!lookup) {
    lookup = api.getBlock(id).then(
      (data) => {
        installMergedBlocks([data.block]);
        return true;
      },
      () => false,
    );
    lookups.set(id, lookup);
    void lookup.finally(() => lookups.delete(id));
  }
  return lookup;
}

/**
 * The block a ((reference)) points at: the live store copy, 'loading' while
 * it is fetched, 'missing' when it doesn't exist (deleted) or can't be
 * fetched (offline and never cached).
 */
export function useReferencedBlock(id: string): Block | 'loading' | 'missing' {
  const block = useStore((s) => s.blocks[id]);
  const loaded = block !== undefined;
  const [missing, setMissing] = useState<string | null>(null);

  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    void lookUpBlock(id).then((found) => {
      // found but gone from the store again: deleted since
      if (!cancelled && (!found || !useStore.getState().blocks[id]))
        setMissing(id);
    });
    return () => {
      cancelled = true;
    };
  }, [id, loaded]);

  if (block) return block;
  return missing === id ? 'missing' : 'loading';
}
