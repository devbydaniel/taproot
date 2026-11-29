import type { EventInput } from '@fullcalendar/core';
import {
  collectAssignedReferenceTitles,
  cutToken,
  DEFAULT_TASK_MINUTES,
  findRecurrence,
  findTimeToken,
  formatClock,
  formatDailyTitle,
  isOpenTaskState,
  matchesAssignedReferenceFilter,
  parseTask,
  rescheduleTask,
  segmentText,
  setTaskTime,
  shiftDailyTitle,
  taskDueDate,
  taskTime,
  todayTitle,
  type Block,
  type CalendarEvent,
  type TaskState,
  type TaskTime,
} from '@taproot/shared';

const DAY_MINUTES = 24 * 60;

/** the calendar's time grid: one row per half hour */
export const SLOT_MINUTES = 30;

/**
 * The working day the calendar opens on: these hours fill the visible
 * height and are in view on load; the rest of the day is a scroll away.
 */
export const DAY_WINDOW = { start: 8 * 60, end: 20 * 60 } as const;

/** below this a row can't show a line of text; short screens scroll instead */
const MIN_ROW_PX = 12;

/** Row height that makes the day window exactly fill `viewHeight` pixels. */
export function dayWindowRowHeight(viewHeight: number): number {
  const rows = (DAY_WINDOW.end - DAY_WINDOW.start) / SLOT_MINUTES;
  return Math.max(viewHeight / rows, MIN_ROW_PX);
}

/**
 * What a calendar block shows for a task: its text without the task marker,
 * date link, time and recurrence tokens (the calendar already says when and
 * marks repeats), page references as their bare titles.
 */
export function taskLabel(text: string): string {
  let rest = parseTask(text)?.rest ?? text;
  rest = setTaskTime(rescheduleTask(rest, null), null);
  const recurrence = findRecurrence(rest);
  if (recurrence) rest = cutToken(rest, recurrence.from, recurrence.to);
  return segmentText(rest)
    .map((segment) =>
      segment.type === 'text'
        ? segment.value
        : segment.type === 'url'
          ? segment.url
          : segment.title,
    )
    .join('')
    .trim();
}

interface TaskEventProps {
  kind: 'task';
  recurring: boolean;
  /** DONE/DROP: stays in its slot, muted, fixed in place */
  state: TaskState;
  /** an overdue task shown on today instead of its past date: that date */
  overdueFrom: string | null;
}

interface GoogleEventProps {
  kind: 'google';
  /** where a click goes: the Meet link, else the event in Google Calendar */
  link: string | null;
  /** has a video call */
  meet: boolean;
}

export type CalendarEventProps = TaskEventProps | GoogleEventProps;

/** Google event ids get a prefix no block id (nanoid) can carry. */
const GOOGLE_ID_PREFIX = 'google:';

/** Local wall-clock ISO string; FullCalendar reads unzoned strings as local. */
function localDateTime(date: string, minutes: number): string {
  return minutes === DAY_MINUTES
    ? `${shiftDailyTitle(date, 1)!}T00:00`
    : `${date}T${formatClock(minutes)}`;
}

const STATE_CLASS: Partial<Record<TaskState, string>> = {
  MAYB: 'taproot-task-maybe',
  DONE: 'taproot-task-done',
  DROP: 'taproot-task-dropped',
};

/**
 * The calendar event for a dated task block. Timed tasks become blocks;
 * date-only tasks sit in the all-day row, movable between days but not
 * stretchable across them. An overdue TODO/NEXT leaves its past slot for
 * today's all-day row, so it can't be missed; moving it reschedules it, the
 * text only changes then. A MAYB stays on its date, muted, even when past.
 * Closed tasks (DONE, DROP) keep their slot, muted and read-only (only their
 * checkbox reopens them). The event id is the block id.
 */
export function taskEvent(
  block: Block,
  today: string = todayTitle(),
): EventInput | null {
  const state = parseTask(block.text)?.state;
  if (state === undefined) return null;
  const date = taskDueDate(block.text);
  if (date === null) return null;
  const closed = !isOpenTaskState(state);
  const overdue = !closed && state !== 'MAYB' && date < today;
  const time = overdue ? null : taskTime(block.text);
  const extendedProps: TaskEventProps = {
    kind: 'task',
    recurring: findRecurrence(block.text) !== null,
    state,
    overdueFrom: overdue ? date : null,
  };
  const stateClass = STATE_CLASS[state];
  const base = {
    id: block.id,
    title: taskLabel(block.text) || 'Untitled task',
    classNames: [
      'taproot-task',
      ...(stateClass ? [stateClass] : []),
      ...(overdue ? ['taproot-task-overdue'] : []),
    ],
    extendedProps,
    ...(closed ? { editable: false } : {}),
  };
  if (time === null)
    return {
      ...base,
      start: overdue ? today : date,
      allDay: true,
      durationEditable: false,
    };
  return {
    ...base,
    start: localDateTime(date, time.start),
    end: localDateTime(date, time.end),
    allDay: false,
  };
}

/**
 * The calendar event for a synced Google event: read-only (never dragged or
 * resized, timed or all-day), in its own colour. Timed events carry a Berlin
 * offset, so FullCalendar places them at the right local time.
 */
export function googleEvent(event: CalendarEvent): EventInput {
  const tentative = event.status === 'tentative';
  const extendedProps: GoogleEventProps = {
    kind: 'google',
    link: event.meetLink ?? event.htmlLink,
    meet: event.meetLink !== null,
  };
  return {
    id: `${GOOGLE_ID_PREFIX}${event.id}`,
    title: event.title || '(No title)',
    start: event.start,
    end: event.end,
    allDay: event.allDay,
    editable: false,
    classNames: [
      'taproot-google',
      ...(tentative ? ['taproot-google-tentative'] : []),
    ],
    extendedProps,
  };
}

const CLOCK = { hour: '2-digit', minute: '2-digit', hour12: false } as const;

/**
 * When the calendar last synced, for the status indicator: the clock time
 * today, the date and time before that.
 */
export function formatSyncTime(at: number, now: Date = new Date()): string {
  const date = new Date(at);
  return formatDailyTitle(date) === formatDailyTitle(now)
    ? date.toLocaleTimeString(undefined, CLOCK)
    : date.toLocaleString(undefined, {
        ...CLOCK,
        month: 'short',
        day: 'numeric',
      });
}

export interface SlotSchedule {
  /** daily title of the day the task lands on */
  date: string;
  /** null for the all-day row */
  time: TaskTime | null;
}

/**
 * Translate where a task landed on the calendar (local dates, end exclusive)
 * into its date and time. A timed span without an end gets the default
 * duration; an end at the next midnight is the day's end. Null when the span
 * crosses midnight — task times never span into the next day.
 */
export function slotSchedule(
  start: Date,
  end: Date | null,
  allDay: boolean,
): SlotSchedule | null {
  const date = formatDailyTitle(start);
  if (allDay) return { date, time: null };
  const from = start.getHours() * 60 + start.getMinutes();
  if (end === null)
    return {
      date,
      time: {
        start: from,
        end: Math.min(from + DEFAULT_TASK_MINUTES, DAY_MINUTES),
      },
    };
  const endDate = formatDailyTitle(end);
  let to = end.getHours() * 60 + end.getMinutes();
  if (endDate !== date) {
    if (endDate !== shiftDailyTitle(date, 1) || to !== 0) return null;
    to = DAY_MINUTES;
  }
  return to > from ? { date, time: { start: from, end: to } } : null;
}

/**
 * How long a task runs once it lands on a time slot: the length of its time
 * token (also when it has no date yet), else the default duration.
 */
export function taskDuration(text: string): number {
  const time = findTimeToken(text)?.value;
  return time ? time.end - time.start : DEFAULT_TASK_MINUTES;
}

/**
 * Where a sidebar task lands when dropped or tapped onto the calendar at
 * `start` (local): the all-day row sets only the date; a time slot sets date
 * and time, keeping the task's duration. Null when that would cross midnight,
 * like a move on the calendar.
 */
export function placeTask(
  text: string,
  start: Date,
  allDay: boolean,
): SlotSchedule | null {
  if (allDay) return slotSchedule(start, null, true);
  // wall-clock arithmetic, so a DST switch doesn't shift the end
  const end = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate(),
    start.getHours(),
    start.getMinutes() + taskDuration(text),
  );
  return slotSchedule(start, end, false);
}

/**
 * The sidebar has no host page, so every non-daily page reference of an open
 * task is a filter option.
 */
const NO_HOST_PAGE = '';

/** Reference filter options for the sidebar: All plus these. */
export function sidebarReferenceOptions(blocks: Block[]): string[] {
  return collectAssignedReferenceTitles(
    blocks.map((block) => block.text),
    NO_HOST_PAGE,
  );
}

/**
 * The sidebar list: the next actions still to schedule — undated NEXT tasks
 * matching the reference selection (empty = All), oldest first. Scheduling
 * one moves it from here onto the calendar.
 */
export function sidebarTasks(
  blocks: Block[],
  selectedTitles: ReadonlySet<string>,
): Block[] {
  return blocks
    .filter(
      (block) =>
        parseTask(block.text)?.state === 'NEXT' &&
        taskDueDate(block.text) === null &&
        matchesAssignedReferenceFilter(
          block.text,
          NO_HOST_PAGE,
          selectedTitles,
        ),
    )
    .sort((a, b) => a.createdAt - b.createdAt);
}
