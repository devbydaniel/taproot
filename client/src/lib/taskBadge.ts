import type { TaskState } from '@taproot/shared';
import { cn } from '@/lib/utils';

const STATE_STYLES: Record<TaskState, string> = {
  TODO: 'border-muted-foreground/50 text-foreground',
  NEXT: 'border-transparent bg-primary text-primary-foreground',
  WAIT: 'border-transparent bg-task-wait/15 text-task-wait',
  MAYB: 'border-dashed border-muted-foreground/50 text-muted-foreground',
  DONE: 'border-transparent bg-task-done/15 text-task-done',
  DROP: 'border-transparent bg-muted text-muted-foreground',
};

/** Classes of a task-state badge: the marker as a coloured keyword, e.g. a teal NEXT. */
export function taskBadgeClassName(state: TaskState): string {
  return cn(
    'inline-flex h-4 items-center rounded-[4px] border px-1 text-[10px] leading-none font-semibold tracking-wide',
    STATE_STYLES[state],
  );
}
