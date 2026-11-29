// The Chats view's recency groups and relative times. Pure: "now" is passed
// in, and days are Europe/Berlin calendar days whatever the browser's zone.

const DAY_MS = 86_400_000;

const berlinDayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** the Berlin calendar day of an instant, as a day count since the epoch */
function berlinDayNumber(epochMs: number): number {
  const parts: Record<string, number> = {};
  for (const part of berlinDayFormat.formatToParts(epochMs)) {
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

/** how many Berlin days back "Last 7 days" reaches, counting today as one */
const RECENT_DAYS = 7;

function groupOf(lastActivityAt: number, today: number): ChatGroupLabel {
  const daysAgo = today - berlinDayNumber(lastActivityAt);
  // activity "in the future" (clock skew between devices) counts as today
  if (daysAgo <= 0) return 'Today';
  return daysAgo < RECENT_DAYS ? 'Last 7 days' : 'Older';
}

/**
 * Group chats by the Berlin day of their last activity: Today, Last 7 days
 * (yesterday through six days ago, so with today it spans seven days), Older.
 * Newest first within a group; empty groups are left out.
 */
export function groupChatsByActivity<T extends { lastActivityAt: number }>(
  chats: readonly T[],
  now: number,
): ChatGroup<T>[] {
  const today = berlinDayNumber(now);
  const sorted = [...chats].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  return CHAT_GROUP_LABELS.map((label) => ({
    label,
    chats: sorted.filter(
      (chat) => groupOf(chat.lastActivityAt, today) === label,
    ),
  })).filter((group) => group.chats.length > 0);
}

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * DAY_MS],
  ['month', 30 * DAY_MS],
  ['day', DAY_MS],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/**
 * How long ago an instant was, in its largest whole unit: "just now" under a
 * minute (and for times slightly in the future), then "5 minutes ago",
 * "3 hours ago", "yesterday", "10 days ago", "last month", …
 */
export function relativeTime(epochMs: number, now: number): string {
  const elapsed = now - epochMs;
  for (const [unit, size] of UNITS) {
    if (elapsed >= size)
      return relativeFormat.format(-Math.floor(elapsed / size), unit);
  }
  return 'just now';
}
