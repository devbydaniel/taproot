import { useDraggable } from '@dnd-kit/core';
import type { Block } from '@taproot/shared';
import { ChevronRight } from 'lucide-react';
import { setCollapsed } from '@/actions';
import { childrenOf, type OutlineCtx } from '@/lib/outline';
import { useStore } from '@/store';
import { cn } from '@/lib/utils';
import { BlockRefCount } from './BlockRefCount';
import { BulletLink } from './Bullet';
import { ChatBlock } from './chat/ChatBlock';
import { DocBlock } from './doc/DocBlock';
import { DrawingBlock } from './drawing/DrawingBlock';
import { EditableBlockText } from './EditableBlockText';
import {
  OutlineDnd,
  outlineRowAttributes,
  suppressClickAfterDrag,
} from './OutlineDnd';

type TreeProps = {
  parentId: string | null;
  ctx: OutlineCtx;
  forcedExpandedIds?: ReadonlySet<string>;
  highlightedBlockId?: string;
};

/** the root of a rendered outline; blocks can be dragged within it */
export function OutlineTree(props: TreeProps) {
  return (
    <OutlineDnd>
      <OutlineChildren {...props} />
    </OutlineDnd>
  );
}

function OutlineChildren({
  parentId,
  ctx,
  forcedExpandedIds,
  highlightedBlockId,
}: TreeProps) {
  const blocks = useStore((s) => s.blocks);
  const children = childrenOf(blocks, ctx.pageId, parentId);
  return (
    <div>
      {children.map((block) => (
        <BlockRow
          key={block.id}
          block={block}
          ctx={ctx}
          forcedExpandedIds={forcedExpandedIds}
          highlightedBlockId={highlightedBlockId}
        />
      ))}
    </div>
  );
}

function BlockRow({
  block,
  ctx,
  forcedExpandedIds,
  highlightedBlockId,
}: {
  block: Block;
  ctx: OutlineCtx;
  forcedExpandedIds?: ReadonlySet<string>;
  highlightedBlockId?: string;
}) {
  const hasKids = useStore((s) =>
    Object.values(s.blocks).some((b) => b.parentId === block.id),
  );

  const forceExpanded = forcedExpandedIds?.has(block.id) ?? false;
  const expanded = hasKids && (!block.collapsed || forceExpanded);
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging } =
    useDraggable({ id: block.id });

  return (
    <div className={cn(isDragging && 'opacity-40')}>
      <div
        ref={setNodeRef}
        {...outlineRowAttributes(
          block.id,
          block.parentId,
          hasKids && !expanded,
        )}
        className={cn(
          'group relative flex items-start gap-1.5 rounded-md py-[3px] transition-colors',
          highlightedBlockId === block.id && 'bg-accent ring-1 ring-ring/20',
        )}
      >
        {hasKids && (
          <button
            onClick={() => setCollapsed(block.id, !block.collapsed)}
            title={block.collapsed ? 'Expand' : 'Collapse'}
            className="absolute top-[8px] -left-[16px] flex h-4 w-4 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:opacity-0 md:group-hover:opacity-100"
          >
            <ChevronRight
              className={
                'h-3.5 w-3.5 transition-transform ' +
                (expanded ? 'rotate-90' : '')
              }
            />
          </button>
        )}
        {/* the bullet doubles as the drag handle (mouse only, see OutlineDnd) */}
        <div
          ref={setActivatorNodeRef}
          {...listeners}
          onClickCapture={suppressClickAfterDrag}
          className="shrink-0"
        >
          <BulletLink
            blockId={block.id}
            ctx={ctx}
            title="Zoom in · drag to move"
            collapsed={hasKids && !expanded}
          />
        </div>
        <BlockBody block={block} ctx={ctx} />
        <BlockRefCount blockId={block.id} />
      </div>
      {expanded && (
        <div className="ml-outline-guide border-l border-border pl-outline-indent">
          <OutlineChildren
            parentId={block.id}
            ctx={ctx}
            forcedExpandedIds={forcedExpandedIds}
            highlightedBlockId={highlightedBlockId}
          />
        </div>
      )}
    </div>
  );
}

/** the row's content, by block kind */
function BlockBody({ block, ctx }: { block: Block; ctx: OutlineCtx }) {
  if (block.kind === 'chat') return <ChatBlock block={block} ctx={ctx} />;
  if (block.kind === 'text')
    return <EditableBlockText block={block} ctx={ctx} origin={ctx.origin} />;
  return (
    <div className="min-w-0 flex-1 leading-6">
      {block.kind === 'drawing' ? (
        <DrawingBlock block={block} ctx={ctx} />
      ) : (
        <DocBlock block={block} ctx={ctx} />
      )}
    </div>
  );
}
