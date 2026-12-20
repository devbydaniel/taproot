import {
  dailyDisplayLabel,
  parseDailyTitle,
  shiftDailyTitle,
  type TaskBuckets,
  type TaskListItem,
} from '@taproot/shared';
import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export type TabId = keyof TaskBuckets;

/** The Tasks-page tabs, in order; number keys 1–7 switch between them. */
export const TABS: { id: TabId; label: string }[] = [
  { id: 'inbox', label: 'Inbox' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'today', label: 'Today' },
  { id: 'next', label: 'Next' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'maybe', label: 'Maybe' },
];
export const DEFAULT_TAB: TabId = 'today';

export const EMPTY_TAB: Record<TabId, string> = {
  inbox: 'Inbox zero. New tasks without a page or date land here.',
  overdue: 'Nothing overdue.',
  today: 'Nothing scheduled for today.',
  next: 'No next actions. Mark an undated task NEXT and it shows up here.',
  upcoming: 'Nothing scheduled ahead.',
  waiting:
    'Not waiting on anyone. Mark a task WAIT when it is in someone else’s hands.',
  maybe: 'No maybes. MAYB tasks wait here until you decide.',
};

export function TabBar({
  active,
  counts,
  onSelect,
}: {
  active: TabId;
  counts: Record<TabId, number>;
  onSelect: (id: TabId) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // on a phone the row scrolls sideways: keep the active tab in view
  useEffect(() => {
    listRef.current
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Task lists"
      className="mb-6 flex overflow-x-auto border-b sm:gap-1"
    >
      {TABS.map(({ id, label }, index) => {
        const selected = id === active;
        const alert = id === 'overdue' && counts.overdue > 0;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={selected}
            title={`${label} (${index + 1})`}
            onClick={() => onSelect(id)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1 border-b-2 px-1.5 py-1.5 sm:gap-1.5 sm:px-2.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              selected
                ? 'border-primary font-medium text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
              alert && 'text-destructive hover:text-destructive',
            )}
          >
            {label}
            {counts[id] > 0 && (
              <span
                className={cn(
                  'text-xs font-normal',
                  alert ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {counts[id]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** "September" (year appended when it differs from the current one). */
function monthLabel(dueDate: string): string {
  const date = parseDailyTitle(dueDate)!;
  return date.toLocaleDateString('en-US', {
    month: 'long',
    ...(date.getFullYear() !== new Date().getFullYear() && {
      year: 'numeric',
    }),
  });
}

/**
 * Upcoming, Waiting and Maybe, pre-sorted by date with undated last: one group per day
 * up to a week ahead (a past date is its own day), then by month, then
 * "Someday" for the undated.
 */
export function dateGroups(items: TaskListItem[], today: string) {
  const horizon = shiftDailyTitle(today, 7)!;
  const groupOf = (date: string | null) => {
    if (date === null) return { key: 'someday', label: 'Someday' };
    if (date <= horizon) return { key: date, label: dailyDisplayLabel(date)! };
    return { key: date.slice(0, 7), label: monthLabel(date) };
  };
  const groups: { key: string; label: string; items: TaskListItem[] }[] = [];
  for (const item of items) {
    const group = groupOf(item.dueDate);
    const last = groups[groups.length - 1];
    if (last && last.key === group.key) last.items.push(item);
    else groups.push({ ...group, items: [item] });
  }
  return groups;
}
