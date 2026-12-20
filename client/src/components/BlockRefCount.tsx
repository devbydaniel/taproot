import { Link } from 'wouter';
import { useRightPane } from '@/lib/rightPane';
import { shouldOpenInRightPane } from '@/lib/rightPaneGesture';
import { useStore } from '@/store';

/**
 * How many blocks reference this one via ((id)); links to its zoom view,
 * which lists them (Shift: side pane). Nothing when no block does.
 */
export function BlockRefCount({ blockId }: { blockId: string }) {
  const count = useStore((s) => s.blockRefCounts[blockId] ?? 0);
  const { open } = useRightPane();
  if (count === 0) return null;
  return (
    <Link
      href={`/b/${blockId}`}
      title={count === 1 ? '1 block reference' : `${count} block references`}
      // wouter skips modified clicks before onClick; see BulletLink
      onClickCapture={(event) => {
        if (!shouldOpenInRightPane(event)) return;
        event.preventDefault();
        event.stopPropagation();
        open({ kind: 'block', id: blockId });
      }}
      className="mt-[3px] shrink-0 rounded-sm bg-muted px-1.5 text-[11px] leading-[18px] text-muted-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground"
    >
      {count}
    </Link>
  );
}
