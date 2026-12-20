import { TASK_STATES, type TaskState } from '@taproot/shared';
import { setTaskState } from '@/actions';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

const STATE_LABELS: Record<TaskState, string> = {
  DONE: 'Done',
  NEXT: 'Next',
  TODO: 'To do',
  WAIT: 'Waiting',
  MAYB: 'Maybe',
  DROP: 'Dropped',
};

const STATE_STYLES: Record<TaskState, string> = {
  TODO: 'border-muted-foreground/50 text-foreground',
  NEXT: 'border-transparent bg-primary text-primary-foreground',
  WAIT: 'border-transparent bg-task-wait/15 text-task-wait',
  MAYB: 'border-dashed border-muted-foreground/50 text-muted-foreground',
  DONE: 'border-transparent bg-task-done/15 text-task-done',
  DROP: 'border-transparent bg-muted text-muted-foreground',
};

/** The task marker as a coloured keyword, e.g. a teal NEXT. */
function StateBadge({
  state,
  className,
}: {
  state: TaskState;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-4 items-center rounded-[4px] border px-1 text-[10px] leading-none font-semibold tracking-wide',
        STATE_STYLES[state],
        className,
      )}
    >
      {state}
    </span>
  );
}

/**
 * The marker in front of a task: clicking it opens the state menu, which
 * sets any state or removes the marker (see setTaskState for recurrence).
 * Its clicks stay inside, so the block underneath doesn't start editing.
 */
export function TaskStateChip({
  blockId,
  state,
}: {
  blockId: string;
  state: TaskState;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        title="Change task state"
        onClick={(event) => event.stopPropagation()}
        // inline-flex: the trigger is exactly as tall as the badge, so
        // align-middle centres the badge itself, not a full line box
        className="mr-1.5 inline-flex translate-y-[-1px] rounded-[4px] align-middle outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <StateBadge state={state} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-36"
        // React events bubble out of the portal to the block row
        onClick={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DropdownMenuRadioGroup
          value={state}
          onValueChange={(value) => setTaskState(blockId, value as TaskState)}
        >
          {TASK_STATES.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              <StateBadge state={option} className="w-10 justify-center" />
              {STATE_LABELS[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setTaskState(blockId, null)}>
          Not a task
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
