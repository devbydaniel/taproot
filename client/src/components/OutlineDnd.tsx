import {
  DndContext,
  DragOverlay,
  MouseSensor,
  useSensor,
  useSensors,
  type DragMoveEvent,
} from '@dnd-kit/core';
import { useRef, useState } from 'react';
import { moveBlockTo } from '@/actions';
import {
  resolveOutlineDrop,
  type OutlineDrop,
  type OutlineRow,
} from '@/lib/outlineDrop';
import { useStore } from '@/store';
import { renderedPreview } from './Breadcrumb';

/** marks a block line for drop resolution; spread onto the row element */
export function outlineRowAttributes(
  blockId: string,
  parentId: string | null,
  collapsed: boolean,
) {
  return {
    'data-outline-block-id': blockId,
    'data-outline-parent-id': parentId ?? '',
    'data-outline-collapsed': collapsed ? 'true' : undefined,
  };
}

// a drop right back onto the bullet would otherwise click its zoom link
let suppressClickUntil = 0;

/** onClickCapture for the drag handle: swallows the click that ends a drag */
export function suppressClickAfterDrag(event: React.MouseEvent) {
  if (Date.now() > suppressClickUntil) return;
  event.preventDefault();
  event.stopPropagation();
}

/** one nesting level: the guide margin, its 1px border, and the indent */
function indentStep(element: HTMLElement): number {
  const style = getComputedStyle(element);
  const px = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  return (
    px('--spacing-outline-guide') + 1 + px('--spacing-outline-indent') || 31
  );
}

/** block lines in this outline, relative to the container */
function measureRows(container: HTMLElement): OutlineRow[] {
  const origin = container.getBoundingClientRect();
  return [
    ...container.querySelectorAll<HTMLElement>('[data-outline-block-id]'),
  ].map((element) => {
    const rect = element.getBoundingClientRect();
    return {
      id: element.dataset.outlineBlockId ?? '',
      parentId: element.dataset.outlineParentId || null,
      top: rect.top - origin.top,
      bottom: rect.bottom - origin.top,
      left: rect.left - origin.left,
      collapsed: element.dataset.outlineCollapsed === 'true',
    };
  });
}

/**
 * Drag a block by its bullet to another place in the same outline. The drop
 * slot is computed from the rendered rows (see resolveOutlineDrop), not from
 * dnd-kit droppables, so the nested tree needs no sortable setup.
 */
export function OutlineDnd({ children }: { children: React.ReactNode }) {
  const container = useRef<HTMLDivElement>(null);
  // rows are measured once per drag; container-relative, so scrolling during
  // the drag doesn't stale them
  const rows = useRef<OutlineRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drop, setDrop] = useState<OutlineDrop | null>(null);
  const activeBlock = useStore((s) => (activeId ? s.blocks[activeId] : null));

  // mouse only: touch keeps scrolling and the long-press context menu
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
  );

  const onDragMove = ({ active }: DragMoveEvent) => {
    const element = container.current;
    const rect = active.rect.current.translated;
    if (!element || !rect) return;
    const origin = element.getBoundingClientRect();
    const next = resolveOutlineDrop(
      rows.current,
      String(active.id),
      {
        x: rect.left - origin.left,
        y: rect.top + rect.height / 2 - origin.top,
      },
      indentStep(element),
    );
    setDrop((prev) =>
      prev?.parentId === next?.parentId &&
      prev?.afterId === next?.afterId &&
      prev?.line.left === next?.line.left
        ? prev
        : next,
    );
  };

  const reset = () => {
    setActiveId(null);
    setDrop(null);
    suppressClickUntil = Date.now() + 100;
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={({ active }) => {
        if (container.current) rows.current = measureRows(container.current);
        setActiveId(String(active.id));
      }}
      onDragMove={onDragMove}
      onDragEnd={({ active }) => {
        if (drop) moveBlockTo(String(active.id), drop.parentId, drop.afterId);
        reset();
      }}
      onDragCancel={reset}
    >
      <div ref={container} className="relative">
        {children}
        {drop && (
          <div
            className="pointer-events-none absolute right-0 h-0.5 -translate-y-1/2 rounded-full bg-primary"
            style={{ top: drop.line.top, left: drop.line.left }}
          />
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {activeBlock && (
          <div className="flex w-fit max-w-full items-center gap-1.5 rounded-md bg-popover py-[3px] pr-2 text-popover-foreground shadow-md ring-1 ring-border">
            <span className="flex h-4 w-4 items-center justify-center">
              <span className="block size-bullet-dot rounded-full bg-muted-foreground/70" />
            </span>
            <span className="truncate leading-6">
              {renderedPreview(activeBlock, 60)}
            </span>
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
