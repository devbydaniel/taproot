// The Chats view's recency groups and relative times. Pure: "now" is passed
// in, and days are calendar days in the browser's time zone unless one is
// passed in.

const DAY_MS = 86_400_000;

const BROWSER_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

const dayFormats = new Map<string, Intl.DateTimeFormat>();

function dayFormatIn(timeZone: string): Intl.DateTimeFormat {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    dayFormats.set(timeZone, format);
  }
  return format;
}

/** the calendar day of an instant in the zone, as a day count since the epoch */
function dayNumber(epochMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of dayFormatIn(timeZone).formatToParts(epochMs)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return (
    Date.UTC(parts.year ?? 0, (parts.month ?? 1) - 1, parts.day ?? 1) / DAY_MS
  );
}

const CHAT_GROUP_LABELS = ['Today', 'Last 7 days', 'Older'] as const;

type ChatGroupLabel = (typeof CHAT_GROUP_LABELS)[number];

export interface ChatGroup<T> {
  label: ChatGroupLabel;
  /** newest first */
  chats: T[];
}

/** how many days back "Last 7 days" reaches, counting today as one */
const RECENT_DAYS = 7;

function groupOf(
  lastActivityAt: number,
  today: number,
  timeZone: string,
): ChatGroupLabel {
  const daysAgo = today - dayNumber(lastActivityAt, timeZone);
  // activity "in the future" (clock skew between devices) counts as today
  if (daysAgo <= 0) return 'Today';
  return daysAgo < RECENT_DAYS ? 'Last 7 days' : 'Older';
}

/**
 * Group chats by the day of their last activity: Today, Last 7 days
 * (yesterday through six days ago, so with today it spans seven days), Older.
 * Newest first within a group; empty groups are left out.
 */
export function groupChatsByActivity<T extends { lastActivityAt: number }>(
  chats: readonly T[],
  now: number,
  timeZone: string = BROWSER_TIME_ZONE,
): ChatGroup<T>[] {
  const today = dayNumber(now, timeZone);
  const sorted = [...chats].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  return CHAT_GROUP_LABELS.map((label) => ({
    label,
    chats: sorted.filter(
      (chat) => groupOf(chat.lastActivityAt, today, timeZone) === label,
    ),
  })).filter((group) => group.chats.length > 0);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

// numeric: 'auto' only for days ("yesterday"): for months and years it says
// "last month"/"last year", calendar words that are wrong for e.g. 31 days
// ago on Dec 1, so those count elapsed time ("1 month ago")
const dayFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const numericFormat = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/**
 * How long ago an instant was: "just now" under a minute (and for times
 * slightly in the future), then "5 minutes ago", "3 hours ago", then
 * calendar days like the groups ("yesterday", "10 days ago"), then whole
 * 30-day months ("1 month ago") and 365-day years. Never weeks.
 */
export function relativeTime(
  epochMs: number,
  now: number,
  timeZone: string = BROWSER_TIME_ZONE,
): string {
  const elapsed = now - epochMs;
  if (elapsed < MINUTE_MS) return 'just now';
  if (elapsed < HOUR_MS)
    return numericFormat.format(-Math.floor(elapsed / MINUTE_MS), 'minute');
  if (elapsed < DAY_MS)
    return numericFormat.format(-Math.floor(elapsed / HOUR_MS), 'hour');
  // at least 1: 24 hours can stay within the 25-hour day DST ends on
  const days = Math.max(
    1,
    dayNumber(now, timeZone) - dayNumber(epochMs, timeZone),
  );
  if (days < 30) return dayFormat.format(-days, 'day');
  if (days < 365) return numericFormat.format(-Math.floor(days / 30), 'month');
  return numericFormat.format(-Math.floor(days / 365), 'year');
}
