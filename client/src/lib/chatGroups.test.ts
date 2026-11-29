import { describe, expect, it } from 'vitest';
import { groupChatsByActivity, relativeTime } from './chatGroups';

const at = (iso: string) => Date.parse(iso);

function chat(id: string, iso: string) {
  return { id, lastActivityAt: at(iso) };
}

/** label → chat ids, in order */
function grouped(chats: ReturnType<typeof chat>[], nowIso: string) {
  return Object.fromEntries(
    groupChatsByActivity(chats, at(nowIso)).map((group) => [
      group.label,
      group.chats.map((c) => c.id),
    ]),
  );
}

describe('groupChatsByActivity', () => {
  it('sorts into Today, Last 7 days and Older, newest first, skipping empty groups', () => {
    const now = '2026-11-29T15:00:00Z';
    expect(
      grouped(
        [
          chat('ten-days', '2026-11-19T12:00:00Z'),
          chat('today-early', '2026-11-29T08:00:00Z'),
          chat('three-days', '2026-11-26T12:00:00Z'),
          chat('today-late', '2026-11-29T14:00:00Z'),
          chat('yesterday', '2026-11-28T12:00:00Z'),
        ],
        now,
      ),
    ).toEqual({
      Today: ['today-late', 'today-early'],
      'Last 7 days': ['yesterday', 'three-days'],
      Older: ['ten-days'],
    });
    expect(grouped([chat('a', '2026-11-29T01:00:00Z')], now)).toEqual({
      Today: ['a'],
    });
    expect(groupChatsByActivity([], at(now))).toEqual([]);
  });

  it('uses Berlin days, not UTC days', () => {
    // 23:30 UTC on Nov 28 is 00:30 on Nov 29 in Berlin (CET, UTC+1)
    expect(
      grouped(
        [
          chat('berlin-today', '2026-11-28T23:30:00Z'),
          chat('berlin-yesterday', '2026-11-28T22:59:00Z'),
        ],
        '2026-11-29T10:00:00Z',
      ),
    ).toEqual({ Today: ['berlin-today'], 'Last 7 days': ['berlin-yesterday'] });
  });

  it('keeps Berlin midnight across the switch to winter time', () => {
    // DST ends 2026-10-25 03:00 CEST → 02:00 CET; Oct 26 starts at 23:00 UTC
    const now = '2026-10-25T23:30:00Z'; // 00:30 CET, Oct 26
    expect(
      grouped(
        [
          chat('after-midnight', '2026-10-25T23:05:00Z'), // 00:05 Oct 26
          chat('before-midnight', '2026-10-25T22:55:00Z'), // 23:55 Oct 25
        ],
        now,
      ),
    ).toEqual({
      Today: ['after-midnight'],
      'Last 7 days': ['before-midnight'],
    });
  });

  it('keeps Berlin midnight across the switch to summer time', () => {
    // DST starts 2026-03-29 02:00 CET → 03:00 CEST; Mar 30 starts at 22:00 UTC
    const now = '2026-03-29T22:30:00Z'; // 00:30 CEST, Mar 30
    expect(
      grouped(
        [
          chat('after-midnight', '2026-03-29T22:00:00Z'), // 00:00 Mar 30
          chat('before-midnight', '2026-03-29T21:59:00Z'), // 23:59 Mar 29
        ],
        now,
      ),
    ).toEqual({
      Today: ['after-midnight'],
      'Last 7 days': ['before-midnight'],
    });
  });

  it('ends Last 7 days six Berlin days back when a 23-hour day lies between', () => {
    // now: 13:00 CET Oct 30; the week back crosses the Oct 25 DST change
    const now = '2026-10-30T12:00:00Z';
    expect(
      grouped(
        [
          chat('six-days', '2026-10-23T22:30:00Z'), // 00:30 CEST Oct 24
          chat('seven-days', '2026-10-23T21:30:00Z'), // 23:30 CEST Oct 23
        ],
        now,
      ),
    ).toEqual({ 'Last 7 days': ['six-days'], Older: ['seven-days'] });
  });

  it('counts activity slightly in the future as today', () => {
    expect(
      grouped([chat('skew', '2026-11-29T15:01:00Z')], '2026-11-29T15:00:00Z'),
    ).toEqual({ Today: ['skew'] });
  });
});

describe('relativeTime', () => {
  const now = at('2026-11-29T15:00:00Z');
  const ago = (ms: number) => relativeTime(now - ms, now);

  it('names the largest whole unit', () => {
    expect(ago(0)).toBe('just now');
    expect(ago(59_000)).toBe('just now');
    expect(ago(-5_000)).toBe('just now');
    expect(ago(60_000)).toBe('1 minute ago');
    expect(ago(5 * 60_000)).toBe('5 minutes ago');
    expect(ago(3 * 3_600_000)).toBe('3 hours ago');
    expect(ago(30 * 3_600_000)).toBe('yesterday');
    expect(ago(3 * 86_400_000)).toBe('3 days ago');
    expect(ago(10 * 86_400_000)).toBe('10 days ago');
    expect(ago(29 * 86_400_000)).toBe('29 days ago');
    expect(ago(45 * 86_400_000)).toBe('last month');
    expect(ago(100 * 86_400_000)).toBe('3 months ago');
    expect(ago(400 * 86_400_000)).toBe('last year');
  });
});
