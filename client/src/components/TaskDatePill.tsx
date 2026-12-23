import {
  canBeOverdue,
  dailyDisplayLabel,
  daysUntilWeekday,
  formatClock,
  formatDailyTitle,
  parseDailyTitle,
  parseTask,
  shiftDailyTitle,
  taskDueDate,
  taskTime,
  todayTitle,
  type Block,
} from '@taproot/shared';
import { CalendarPlus } from 'lucide-react';
import { useState, type ComponentProps } from 'react';
import { rescheduleTask } from '@/actions';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** A past date is overdue, except on a WAIT or MAYB: that's a reminder to look again. */
function isOverdue(text: string, dueDate: string | null, today: string) {
  const state = parseTask(text)?.state;
  return (
    dueDate !== null &&
    dueDate < today &&
    (state === undefined || canBeOverdue(state))
  );
}

/**
 * Clickable due-date chip on a task row: quick reschedules (Today / Tomorrow /
 * next Monday / Clear) plus a calendar. All picks are text rewrites of the
 * task's first daily link; a <HH:MM> time shows next to the date and is
 * kept on reschedule. Pass open/onOpenChange to control the popover from
 * outside (keyboard triage); Escape handling then belongs to the controller.
 * Rows that render the task text, which already shows the date, pass
 * iconOnly to keep just the calendar button.
 */
export function TaskDatePill({
  block,
  open,
  onOpenChange,
  iconOnly = false,
}: {
  block: Block;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  iconOnly?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  const dueDate = taskDueDate(block.text);
  const today = todayTitle();

  const pick = (title: string | null) => {
    setOpen(false);
    rescheduleTask(block.id, title);
  };

  const quick = [
    { label: 'Today', title: today },
    { label: 'Tomorrow', title: shiftDailyTitle(today, 1)! },
    {
      label: 'Next week',
      title: shiftDailyTitle(today, daysUntilWeekday(1, new Date()))!,
    },
  ];

  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <DateTrigger text={block.text} iconOnly={iconOnly} />
      </PopoverTrigger>
      <PopoverContent
        className="w-auto p-0"
        align="end"
        onEscapeKeyDown={controlled ? (e) => e.preventDefault() : undefined}
        onCloseAutoFocus={controlled ? (e) => e.preventDefault() : undefined}
      >
        <div className="flex items-center gap-1 border-b p-2">
          {quick.map((option) => (
            <Button
              key={option.label}
              variant="ghost"
              size="xs"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => pick(option.title)}
            >
              {option.label}
            </Button>
          ))}
          {dueDate !== null && (
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto text-muted-foreground hover:text-destructive"
              onClick={() => pick(null)}
            >
              Clear
            </Button>
          )}
        </div>
        <Calendar
          mode="single"
          weekStartsOn={1}
          selected={
            dueDate ? (parseDailyTitle(dueDate) ?? undefined) : undefined
          }
          defaultMonth={
            dueDate ? (parseDailyTitle(dueDate) ?? undefined) : undefined
          }
          onSelect={(date) => {
            if (date) pick(formatDailyTitle(date));
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The popover trigger: the date chip, or a calendar icon when the task has
 * no date or the row asks for iconOnly. Spreads the trigger props (ref,
 * onClick, aria-*) that PopoverTrigger passes through asChild. */
function DateTrigger({
  text,
  iconOnly,
  ...props
}: { text: string; iconOnly: boolean } & ComponentProps<'button'>) {
  const dueDate = taskDueDate(text);
  if (dueDate === null || iconOnly) {
    return (
      <Button
        {...props}
        variant="ghost"
        size="icon-xs"
        title={dueDate === null ? 'Schedule' : 'Reschedule'}
        className="mt-[1px] shrink-0 text-muted-foreground/50 hover:text-foreground"
      >
        <CalendarPlus />
      </Button>
    );
  }
  const time = taskTime(text);
  return (
    <button
      {...props}
      title="Reschedule"
      className={cn(
        'mt-[3px] shrink-0 rounded-sm px-1.5 py-0.5 text-[11px] whitespace-nowrap transition-colors',
        isOverdue(text, dueDate, todayTitle())
          ? 'bg-destructive/10 text-destructive hover:bg-destructive/20'
          : 'bg-muted text-muted-foreground hover:text-foreground',
      )}
    >
      {dailyDisplayLabel(dueDate)}
      {time && ` ${formatClock(time.start)}`}
    </button>
  );
}
