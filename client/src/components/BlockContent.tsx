import { parseTask, type Block } from '@taproot/shared';
import { cn } from '@/lib/utils';
import { StaticText } from './StaticText';
import { TaskStateChip } from './TaskStateChip';

/** Static (non-editing) block content, task-aware: the task marker renders as a state chip. */
export function BlockContent({ block }: { block: Block }) {
  const task = parseTask(block.text);
  // the block itself heads the reference chain: a self-reference stops at once
  const refChain = [block.id];
  if (!task) return <StaticText text={block.text} refChain={refChain} />;

  return (
    <>
      <TaskStateChip blockId={block.id} state={task.state} />
      <StaticText
        text={task.rest}
        refChain={refChain}
        className={cn(
          task.state === 'DONE' && 'text-muted-foreground line-through',
          task.state === 'DROP' && 'text-muted-foreground',
        )}
      />
    </>
  );
}
