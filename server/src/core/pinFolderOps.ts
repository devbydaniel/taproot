import type { PinFolderOp } from '@taproot/shared';
import { eq } from 'drizzle-orm';
import type { Store } from './db.js';
import { pages, pinFolders } from './schema.js';

// Pin folder ops, run only from applyOp (ops.ts) inside the applyOps
// transaction (invariant 1).

export function applyPinFolderOp(store: Store, op: PinFolderOp) {
  switch (op.type) {
    case 'create_pin_folder': {
      // the offline queue replays ops, so creation must be idempotent
      store.db
        .insert(pinFolders)
        .values({
          id: op.id,
          name: op.name,
          orderKey: op.orderKey,
          collapsed: false,
          createdAt: Date.now(),
        })
        .onConflictDoNothing()
        .run();
      break;
    }
    case 'rename_pin_folder': {
      store.db
        .update(pinFolders)
        .set({ name: op.name })
        .where(eq(pinFolders.id, op.id))
        .run();
      break;
    }
    case 'move_pin_folder': {
      store.db
        .update(pinFolders)
        .set({ orderKey: op.orderKey })
        .where(eq(pinFolders.id, op.id))
        .run();
      break;
    }
    case 'set_pin_folder_collapsed': {
      store.db
        .update(pinFolders)
        .set({ collapsed: op.collapsed })
        .where(eq(pinFolders.id, op.id))
        .run();
      break;
    }
    case 'delete_pin_folder': {
      // a folder holds no content: its pages are unpinned, not deleted. This
      // has to run first — the FK on pages.pinned_folder_id has no ON DELETE
      // action, so a leftover reference would abort the transaction.
      store.db
        .update(pages)
        .set({ pinnedOrderKey: null, pinnedFolderId: null })
        .where(eq(pages.pinnedFolderId, op.id))
        .run();
      store.db.delete(pinFolders).where(eq(pinFolders.id, op.id)).run();
      break;
    }
    default: {
      op satisfies never;
      break;
    }
  }
}
