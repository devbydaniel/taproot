import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentGetPage, agentOverview } from './agent.js';
import { isFailure } from './agentSchemas.js';
import { agentAppend, agentSetTaskState } from './agentWrites.js';
import { createStore, type Store } from '../core/db.js';

// a container on UTC, its user 14 hours ahead
vi.hoisted(() => {
  process.env.TZ = 'UTC';
  process.env.TAPROOT_TIME_ZONE = 'Pacific/Kiritimati';
});

let store: Store;

beforeEach(() => {
  store = createStore(':memory:');
  vi.useFakeTimers();
  vi.setSystemTime('2026-12-26T10:30:00Z'); // the 27th, 00:30 in Kiritimati
});

afterEach(() => {
  vi.useRealTimers();
});

function ok<T>(value: T): Exclude<T, { error: string; status: number }> {
  if (isFailure(value)) throw new Error(value.error);
  return value as Exclude<T, { error: string; status: number }>;
}

describe("the agent API's today", () => {
  it('is the date in TAPROOT_TIME_ZONE, not on the machine', () => {
    expect(agentOverview(store).today).toBe('2026-12-27');
    expect(ok(agentGetPage(store, { date: 'today' })).result.page.title).toBe(
      '2026-12-27',
    );
  });

  it('is where writes to today and tomorrow go', () => {
    const titleFor = (date: string) =>
      ok(agentAppend(store, { date, blocks: [{ text: 'x' }] })).result.page
        .title;
    expect(titleFor('today')).toBe('2026-12-27');
    expect(titleFor('tomorrow')).toBe('2026-12-28');
  });

  it('is what a completed recurring task counts from', () => {
    const { created } = ok(
      agentAppend(store, {
        date: 'today',
        blocks: [{ text: 'TODO Water plants [[2026-12-26]] <every day>' }],
      }),
    ).result;
    const done = ok(agentSetTaskState(store, created[0]!.id, 'DONE'));
    expect(done.result.spawned?.text).toContain('[[2026-12-28]]');
  });
});
