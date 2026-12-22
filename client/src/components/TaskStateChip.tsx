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
import { taskBadgeClassName } from '@/lib/taskBadge';
import { cn } from '@/lib/utils';

const STATE_LABELS: Record<TaskState, string> = {
  DONE: 'Done',
  NEXT: 'Next',
  TODO: 'To do',
  WAIT: 'Waiting',
  MAYB: 'Maybe',
  DROP: 'Dropped',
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
    <span className={cn(taskBadgeClassName(state), className)}>{state}</span>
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
