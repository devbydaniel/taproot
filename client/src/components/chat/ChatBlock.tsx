import type { Block } from '@taproot/shared';
import { MessagesSquare } from 'lucide-react';
import type { OutlineCtx } from '@/lib/outline';
import { EditableBlockText } from '../EditableBlockText';

/**
 * A chat block in an outline: a chat icon before its title, which edits
 * inline like any block text.
 */
export function ChatBlock({
  block,
  ctx,
  variant,
}: {
  block: Block;
  ctx: OutlineCtx;
  variant?: 'block' | 'ref';
}) {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-1.5">
      <MessagesSquare
        aria-label="Chat"
        className="mt-1 h-4 w-4 shrink-0 text-muted-foreground"
      />
      <EditableBlockText
        block={block}
        ctx={ctx}
        variant={variant}
        origin={ctx.origin}
      />
    </div>
  );
}
