import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseUsageLimit, StartNextRunner } from './startNextRunner.js';
import type { Repick } from './autoRepick.js';
import type { Batch, BatchItem, BatchRequestItem, RunnerDeps, StartOutcome, TrialRun } from './startNextRunner.js';

function item(ticketNumber: number, extra: Partial<BatchRequestItem> = {}): BatchRequestItem {
  return { ticketNumber, title: `Ticket ${String(ticketNumber)}`, tier: 'mid', model: null, ...extra };
}

interface Harness {
  runner: StartNextRunner;
  /** Ticket numbers handed to T3 Code, in order. */
  started: number[];
  /** Hand-offs live on the machine, which a test moves to free a slot. */
  live: { count: number };
  errors: Map<string, string>;
  maxInFlight: () => number;
  outcomes: Map<number, StartOutcome | Error>;
  /** The batches the runner reported as stopped by a usage limit. */
  usageStops: Batch[];
}

const runners: StartNextRunner[] = [];

function harness(startOrder?: (repo: string, mapNumber: number) => readonly number[]): Harness {
  const started: number[] = [];
  const live = { count: 0 };
  const errors = new Map<string, string>();
  const outcomes = new Map<number, StartOutcome | Error>();
  const usageStops: Batch[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const runner = new StartNextRunner({
    intervalMs: 1_000_000,
    ...(startOrder === undefined ? {} : { startOrder }),
    onUsageStop: (batch) => usageStops.push(batch),
    running: async () => live.count,
    lastErrors: async (ids) => new Map(ids.flatMap((id) => (errors.has(id) ? [[id, errors.get(id) ?? ''] as const] : []))),
    startTicket: async ({ item: requested }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      started.push(requested.ticketNumber);
      const outcome = outcomes.get(requested.ticketNumber);
      if (outcome instanceof Error) throw outcome;
      if (outcome !== undefined) return outcome;
      live.count += 1;
      return { kind: 'started', handOffId: `hand-off-${String(requested.ticketNumber)}` };
    },
  });
  runners.push(runner);
  return { runner, started, live, errors, maxInFlight: () => maxInFlight, outcomes, usageStops };
}

afterEach(() => {
  for (const runner of runners.splice(0)) runner.close();
});

const statuses = (h: Harness, index = 0): string[] => h.runner.snapshot()[index]?.items.map((entry) => `${String(entry.ticketNumber)}:${entry.status}`) ?? [];

describe('StartNextRunner', () => {
  it('gives a freed slot to the auto map batch whose ticket holds up the most work, not the oldest', async () => {
    const h = harness(() => [3, 2, 1]);
    h.live.count = 1;
    for (const number of [1, 2, 3]) h.runner.submit({ repo: 'o/r', mapNumber: 5, cap: 1, auto: true, items: [item(number)] });
    await h.runner.tick();
    expect(h.started).toEqual([]);
    for (let slot = 0; slot < 3; slot += 1) {
      h.live.count = 0;
      await h.runner.tick();
    }
    expect(h.started).toEqual([3, 2, 1]);
  });

  it('keeps the order of a batch the user confirmed, and its place before a later auto map batch', async () => {
    const h = harness(() => [3, 2, 1]);
    h.live.count = 1;
    h.runner.submit({ repo: 'o/r', mapNumber: 5, cap: 1, items: [item(1), item(2)] });
    h.runner.submit({ repo: 'o/r', mapNumber: 5, cap: 1, auto: true, items: [item(3)] });
    for (let slot = 0; slot < 3; slot += 1) {
      h.live.count = 0;
      await h.runner.tick();
    }
    expect(h.started).toEqual([1, 2, 3]);
  });

  it('observes drained Auto queues after history is trimmed, reports once, and releases terminal observations', async () => {
    vi.useFakeTimers();
    const active = new Set(['h1']);
    const errors = new Map<string, string>();
    const lastErrors = vi.fn(async () => errors);
    const stopped: Batch[] = [];
    const runner = new StartNextRunner({
      keep: 0,
      intervalMs: 100,
      startTicket: async () => ({ kind: 'started', handOffId: 'h1' }),
      running: async () => active.size,
      lastErrors,
      activeHandOffIds: async () => active,
      onUsageStop: (batch) => stopped.push(batch),
    });
    try {
      runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, auto: true, items: [item(1)] });
      await runner.tick();
      expect(runner.snapshot()).toEqual([]);
      errors.set('h1', 'Usage limit reached');
      active.clear();
      await vi.advanceTimersByTimeAsync(100);
      expect(stopped).toHaveLength(1);
      expect(stopped[0]).toMatchObject({ status: 'stopped', stop: { kind: 'usage-limit', ticketNumber: 1 } });
      expect(vi.getTimerCount()).toBe(0);
      const reads = lastErrors.mock.calls.length;
      await vi.advanceTimersByTimeAsync(1000);
      expect(lastErrors).toHaveBeenCalledTimes(reads);
      expect(stopped).toHaveLength(1);
    } finally {
      runner.close();
      vi.useRealTimers();
    }
  });

  it('stops observing completed Auto hand-offs without keeping their batch history', async () => {
    vi.useFakeTimers();
    const active = new Set(['h1']);
    const lastErrors = vi.fn(async () => new Map<string, string>());
    const runner = new StartNextRunner({ keep: 0, intervalMs: 100, startTicket: async () => ({ kind: 'started', handOffId: 'h1' }), running: async () => 0, lastErrors, activeHandOffIds: async () => active });
    try {
      runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, auto: true, items: [item(1)] });
      await runner.tick();
      active.clear();
      await vi.advanceTimersByTimeAsync(100);
      expect(runner.snapshot()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
      const reads = lastErrors.mock.calls.length;
      await runner.tick();
      expect(lastErrors).toHaveBeenCalledTimes(reads);
    } finally {
      runner.close();
      vi.useRealTimers();
    }
  });

  it('hands off a batch of 3 as 3 separate starts, each ticket once', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(10), item(11), item(12)] });
    await h.runner.tick();
    expect([...h.started].sort()).toEqual([10, 11, 12]);
    expect(h.maxInFlight()).toBe(3);
    const [batch] = h.runner.snapshot();
    expect(batch?.status).toBe('done');
    expect(batch?.items.map((entry) => entry.handOffId)).toEqual(['hand-off-10', 'hand-off-11', 'hand-off-12']);
  });

  it('starts only what fits under the cap, counting what already runs on the machine', async () => {
    const h = harness();
    h.live.count = 2;
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [1, 2, 3, 4, 5].map((number) => item(number)) });
    await h.runner.tick();
    expect(h.started).toEqual([1, 2]);
    expect(statuses(h)).toEqual(['1:started', '2:started', '3:queued', '4:queued', '5:queued']);
    expect(h.runner.snapshot()[0]?.status).toBe('running');
  });

  it('starts the next queued tickets as running hand-offs end', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 2, items: [1, 2, 3, 4].map((number) => item(number)) });
    await h.runner.tick();
    expect(h.started).toEqual([1, 2]);

    await h.runner.tick();
    expect(h.started).toEqual([1, 2]);

    h.live.count = 1;
    await h.runner.tick();
    expect(h.started).toEqual([1, 2, 3]);

    h.live.count = 0;
    await h.runner.tick();
    expect(h.started).toEqual([1, 2, 3, 4]);
    expect(h.runner.snapshot()[0]?.status).toBe('done');
  });

  it('stops the whole batch on the first usage-limit error and sends what is queued back to next', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 2, items: [1, 2, 3, 4].map((number) => item(number)) });
    await h.runner.tick();
    h.errors.set('hand-off-2', "You've hit your usage limit. It resets at 4:00 PM.\nTry again later.");
    h.live.count = 0;
    await h.runner.tick();

    const [batch] = h.runner.snapshot();
    expect(batch?.status).toBe('stopped');
    expect(batch?.stop).toEqual({ kind: 'usage-limit', ticketNumber: 2, message: "You've hit your usage limit. It resets at 4:00 PM.", resetsAt: '4:00 PM' });
    expect(statuses(h)).toEqual(['1:started', '2:started', '3:back-to-next', '4:back-to-next']);
    expect(h.runner.snapshot()[0]?.items[2]?.reason).toBe('Went back to next when the batch stopped');
    expect(h.started).toEqual([1, 2]);

    await h.runner.tick();
    expect(h.started).toEqual([1, 2]);
  });

  it('stops on a usage-limit error raised while starting a thread', async () => {
    const h = harness();
    h.outcomes.set(1, { kind: 'failed', reason: 'Could not start the thread (Claude usage limit reached, resets in 3 hours).' });
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [item(1), item(2)] });
    await h.runner.tick();
    const [batch] = h.runner.snapshot();
    expect(batch?.status).toBe('stopped');
    expect(batch?.stop).toMatchObject({ kind: 'usage-limit', ticketNumber: 1, resetsAt: '3 hours' });
    expect(statuses(h)).toEqual(['1:failed', '2:back-to-next']);
  });

  it('hands each ticket its Auto decision when it starts', async () => {
    const seen: Array<[number, unknown]> = [];
    const runner = new StartNextRunner({
      intervalMs: 1_000_000,
      running: async () => 0,
      lastErrors: async () => new Map(),
      startTicket: async ({ item: requested }) => {
        seen.push([requested.ticketNumber, requested.auto]);
        return { kind: 'started', handOffId: null };
      },
    });
    runners.push(runner);
    const auto = { decidedAt: '2026-10-01T12:00:00.000Z' } as unknown as NonNullable<BatchRequestItem['auto']>;
    runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1, { auto }), item(2)] });
    await runner.tick();
    expect(seen).toEqual([[1, auto], [2, null]]);
  });

  it('remembers which provider a usage limit hit, for Auto to steer clear of', async () => {
    const h = harness();
    expect(h.runner.usageLimits()).toEqual([]);
    h.outcomes.set(1, { kind: 'failed', reason: 'Usage limit reached.' });
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [item(1, { model: { instanceId: 'codex', model: 'gpt-5.6-sol' } }), item(2)] });
    await h.runner.tick();
    expect(h.runner.usageLimits()).toEqual([{ instanceId: 'codex', at: expect.any(String) as string }]);
  });

  it('records nothing for a usage limit on a ticket with no chosen model', async () => {
    const h = harness();
    h.outcomes.set(1, { kind: 'failed', reason: 'Usage limit reached.' });
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [item(1)] });
    await h.runner.tick();
    expect(h.runner.usageLimits()).toEqual([]);
  });

  it('marks a batch the auto map submitted, and an auto batch still obeys the cap, the queue and the usage-limit stop', async () => {
    const h = harness();
    expect(h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(9, { skip: 'not now' })] }).auto).toBe(false);
    h.live.count = 3;
    const auto = h.runner.submit({ repo: 'o/r', mapNumber: 2, cap: 4, auto: true, items: [item(20), item(21)] });
    expect(auto.auto).toBe(true);
    await h.runner.tick();
    expect(h.started).toEqual([20]);
    expect(statuses(h)).toEqual(['20:started', '21:queued']);
    expect(h.runner.snapshot()[0]?.auto).toBe(true);
    h.errors.set('hand-off-20', 'Usage limit reached. Resets at 4:00 PM.');
    await h.runner.tick();
    expect(statuses(h)).toEqual(['20:started', '21:back-to-next']);
    expect(h.runner.snapshot()[0]).toMatchObject({ auto: true, status: 'stopped', stop: { kind: 'usage-limit', ticketNumber: 20 } });
  });

  it('reports a usage-limit stop once, whether it came from a running thread or from starting one', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 2, cap: 1, auto: true, items: [item(20), item(21)] });
    await h.runner.tick();
    expect(h.usageStops).toEqual([]);
    h.errors.set('hand-off-20', 'Usage limit reached. Resets at 4:00 PM.');
    await h.runner.tick();
    await h.runner.tick();
    expect(h.usageStops).toHaveLength(1);
    expect(h.usageStops[0]).toMatchObject({ auto: true, mapNumber: 2, status: 'stopped', stop: { kind: 'usage-limit', ticketNumber: 20, resetsAt: '4:00 PM' } });
    // The report is a copy, so the listener cannot change the runner's batch.
    h.usageStops[0]!.status = 'running';
    expect(h.runner.snapshot()[0]?.status).toBe('stopped');

    h.outcomes.set(30, { kind: 'failed', reason: 'Could not start the thread (usage limit reached).' });
    h.runner.submit({ repo: 'o/r', mapNumber: 3, cap: 4, items: [item(30), item(31)] });
    await h.runner.tick();
    expect(h.usageStops.map((batch) => batch.mapNumber)).toEqual([2, 3]);
  });

  it('reports nothing when a batch is stopped by the user or ends without a usage limit', async () => {
    const h = harness();
    const batch = h.runner.submit({ repo: 'o/r', mapNumber: 2, cap: 1, items: [item(20), item(21)] });
    await h.runner.tick();
    h.runner.stop(batch.id);
    h.runner.submit({ repo: 'o/r', mapNumber: 3, cap: 4, items: [item(30)] });
    await h.runner.tick();
    expect(h.usageStops).toEqual([]);
  });

  it('ignores errors that are not usage limits', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1), item(2)] });
    await h.runner.tick();
    h.errors.set('hand-off-1', 'Tool call failed');
    await h.runner.tick();
    expect(h.runner.snapshot()[0]?.status).toBe('done');
  });

  it('knows which tickets the user handled by hand, and clears only the auto map batches a limit stopped', async () => {
    const { runner, live, outcomes } = harness();
    outcomes.set(9, { kind: 'failed', reason: 'Usage limit reached.' });
    outcomes.set(10, { kind: 'failed', reason: 'Usage limit reached.' });
    for (const auto of [true, false]) runner.submit({ repo: 'octo/one', mapNumber: 5, cap: 4, items: [item(auto ? 9 : 10)], auto });
    await runner.tick();
    live.count = 4;
    runner.submit({ repo: 'octo/one', mapNumber: 5, cap: 4, items: [item(1)], auto: true });
    runner.submit({ repo: 'octo/one', mapNumber: 5, cap: 4, items: [item(2)] });
    const queued = runner.submit({ repo: 'octo/one', mapNumber: 5, cap: 4, items: [item(3)], auto: true });
    runner.submit({ repo: 'octo/one', mapNumber: 6, cap: 4, items: [item(4)] });
    await runner.tick();
    runner.stop(queued.id);
    expect(runner.handledByHand('Octo/One', 5)).toEqual([10, 2, 3]);
    const stops = () => runner.snapshot().filter((batch) => batch.stop?.kind === 'usage-limit').map((batch) => batch.auto);
    expect(stops()).toEqual([false, true]);
    runner.clearUsageStops('octo/one', 5);
    expect(stops()).toEqual([false]);
    expect(runner.snapshot()).toHaveLength(5);
  });

  it('marks a failed or skipped start and carries on with the rest', async () => {
    const h = harness();
    h.outcomes.set(1, new Error('no model to use yet'));
    h.outcomes.set(2, { kind: 'skipped', reason: 'Already in T3 Code' });
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1), item(2), item(3)] });
    await h.runner.tick();
    const [batch] = h.runner.snapshot();
    expect(batch?.items.map((entry) => [entry.status, entry.reason])).toEqual([
      ['failed', 'no model to use yet'],
      ['skipped', 'Already in T3 Code'],
      ['started', null],
    ]);
    expect(batch?.status).toBe('done');
  });

  it('skips a ticket another running batch has queued, a repeat in the same batch and a preset skip', async () => {
    const h = harness();
    h.live.count = 4;
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1), item(2)] });
    const second = h.runner.submit({ repo: 'O/R', mapNumber: 1, cap: 4, items: [item(2), item(3), item(3), item(4, { skip: 'Ticket 4 is no longer next.' })] });
    expect(second.items.map((entry) => [entry.status, entry.reason])).toEqual([
      ['skipped', 'Already in a running batch'],
      ['queued', null],
      ['skipped', 'Already in a running batch'],
      ['skipped', 'Ticket 4 is no longer next.'],
    ]);
    expect([...h.runner.pendingTickets('o/r')].sort()).toEqual([1, 2, 3]);
  });

  it('does not start a batch where every ticket is skipped', async () => {
    const h = harness();
    const batch = h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1, { skip: 'Closed' })] });
    expect(batch.status).toBe('done');
    await h.runner.tick();
    expect(h.started).toEqual([]);
  });

  it('stops the queue on request, keeping what already started, then clears the ended batch', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [1, 2, 3].map((number) => item(number)) });
    await h.runner.tick();
    const id = h.runner.snapshot()[0]?.id ?? '';
    expect(h.runner.stop(id)).toBe(true);
    expect(statuses(h)).toEqual(['1:started', '2:back-to-next', '3:back-to-next']);
    expect(h.runner.snapshot()[0]).toMatchObject({ status: 'stopped', stop: { kind: 'user' } });
    expect(h.runner.snapshot()[0]?.items[1]?.reason).toBe('Queue stopped');

    h.live.count = 0;
    await h.runner.tick();
    expect(h.started).toEqual([1]);

    expect(h.runner.stop(id)).toBe(true);
    expect(h.runner.snapshot()).toEqual([]);
    expect(h.runner.stop(id)).toBe(false);
  });

  it('lists batches newest first and keeps only the latest few ended ones', async () => {
    const h = harness();
    for (let index = 1; index <= 8; index += 1) {
      h.runner.submit({ repo: 'o/r', mapNumber: index, cap: 4, items: [item(index)] });
      await h.runner.tick();
      h.live.count = 0;
    }
    const batches = h.runner.snapshot();
    expect(batches).toHaveLength(5);
    expect(batches.map((batch) => batch.mapNumber)).toEqual([8, 7, 6, 5, 4]);
  });
});

describe('re-picking a queued Auto ticket (#189)', () => {
  const FIRST = { instanceId: 'codex', model: 'gpt-5.6-terra' };
  const SECOND = { instanceId: 'claudeAgent', model: 'fable-5' };
  const decision = (selection: 'auto' | 'user'): NonNullable<BatchRequestItem['auto']> => ({ selection }) as unknown as NonNullable<BatchRequestItem['auto']>;
  const moved = { selection: 'auto', substitution: { reason: 'usage-limit' } } as unknown as NonNullable<BatchRequestItem['auto']>;
  const autoItem = (ticketNumber: number): BatchRequestItem => item(ticketNumber, { model: FIRST, auto: decision('auto') });

  function queueHarness(answer: (ticketNumber: number) => Repick | Error): {
    runner: StartNextRunner;
    clock: { at: number };
    /** Hand-offs live on the machine, which a test moves to free a slot. */
    live: { count: number };
    asked: number[];
    started: Array<{ ticket: number; model: unknown; auto: unknown }>;
  } {
    const live = { count: 0 };
    const clock = { at: Date.parse('2026-10-01T12:00:00.000Z') };
    const asked: number[] = [];
    const started: Array<{ ticket: number; model: unknown; auto: unknown }> = [];
    const runner = new StartNextRunner({
      intervalMs: 1_000_000,
      now: () => new Date(clock.at),
      running: async () => live.count,
      lastErrors: async () => new Map(),
      repick: async (queued) => {
        asked.push(queued.ticketNumber);
        const reply = answer(queued.ticketNumber);
        if (reply instanceof Error) throw reply;
        return reply;
      },
      startTicket: async ({ item: requested }) => {
        started.push({ ticket: requested.ticketNumber, model: requested.model, auto: requested.auto });
        live.count += 1;
        return { kind: 'started', handOffId: null };
      },
    });
    runners.push(runner);
    return { runner, clock, live, asked, started };
  }
  const second = (runner: StartNextRunner): BatchItem | undefined => runner.snapshot()[0]?.items[1];

  it.each([
    [60_000, []],
    [60_001, [2]],
  ])('after %i ms of waiting, asks about %j', async (waited, expected) => {
    const q = queueHarness(() => ({ kind: 'keep' }));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [autoItem(1), autoItem(2)] });
    await q.runner.tick();
    // Ticket 1 starts at once and is never asked about. Ticket 2 waits for its slot.
    expect(q.asked).toEqual([]);
    expect(q.started.map((entry) => entry.ticket)).toEqual([1]);
    q.live.count = 0;
    q.clock.at += waited;
    await q.runner.tick();
    expect(q.asked).toEqual(expected);
    expect(q.started.map((entry) => entry.ticket)).toEqual([1, 2]);
  });

  it("starts a ticket on the model it is re-picked to, with the substitution on its decision", async () => {
    const q = queueHarness(() => ({ kind: 'switch', model: SECOND, auto: moved, note: 'Moved to fable-5 while queued' }));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [autoItem(1), autoItem(2)] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.started).toEqual([
      { ticket: 1, model: SECOND, auto: moved },
      { ticket: 2, model: SECOND, auto: moved },
    ]);
    expect(second(q.runner)).toMatchObject({ model: SECOND, auto: moved, reason: 'Moved to fable-5 while queued', status: 'started' });
  });

  it('starts a ticket as it was when its provider is not limited', async () => {
    const q = queueHarness(() => ({ kind: 'keep' }));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [autoItem(1)] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.started).toEqual([{ ticket: 1, model: FIRST, auto: decision('auto') }]);
    expect(second(q.runner)).toBeUndefined();
    expect(q.runner.snapshot()[0]?.items[0]?.reason).toBeNull();
  });

  it('keeps a ticket queued, without using a slot, while its provider is limited and none is set', async () => {
    let limited = true;
    const q = queueHarness((ticket) => (ticket === 1 && limited ? { kind: 'hold', note: 'Held: Codex is at its usage limit' } : { kind: 'keep' }));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [autoItem(1), autoItem(2)] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.started.map((entry) => entry.ticket)).toEqual([2]);
    expect(statuses({ runner: q.runner } as Harness)).toEqual(['1:queued', '2:started']);
    expect(q.runner.snapshot()[0]).toMatchObject({ status: 'running', items: [{ reason: 'Held: Codex is at its usage limit' }, {}] });

    // The limit lifted and ticket 2 finished, so ticket 1 has a slot and may go.
    limited = false;
    q.live.count = 0;
    await q.runner.tick();
    expect(q.started.map((entry) => entry.ticket)).toEqual([2, 1]);
    expect(q.runner.snapshot()[0]).toMatchObject({ status: 'done', items: [{ status: 'started', reason: null }, {}] });
  });

  it('sends a held ticket back to next when the queue is stopped', async () => {
    const q = queueHarness(() => ({ kind: 'hold', note: 'Held: Codex is at its usage limit' }));
    const batch = q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 1, items: [autoItem(1)] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.started).toEqual([]);
    q.runner.stop(batch.id);
    expect(q.runner.snapshot()[0]?.items[0]).toMatchObject({ status: 'back-to-next', reason: 'Queue stopped' });
  });

  it("never asks about a ticket the user set the tier or model of, or one that is not Auto's", async () => {
    const q = queueHarness(() => ({ kind: 'hold', note: 'Held' }));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [item(1, { model: FIRST, auto: decision('user') }), item(2, { model: FIRST }), item(3, { tier: 'hard' })] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.asked).toEqual([]);
    expect(q.started.map((entry) => entry.ticket)).toEqual([1, 2, 3]);
  });

  it('starts a ticket as it was when the re-pick cannot be made', async () => {
    const q = queueHarness(() => new Error('usage unreadable'));
    q.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [autoItem(1)] });
    q.clock.at += 61_000;
    await q.runner.tick();
    expect(q.started).toEqual([{ ticket: 1, model: FIRST, auto: decision('auto') }]);
  });

  it('starts every ticket as chosen where nothing can re-pick', async () => {
    const h = harness();
    h.runner.submit({ repo: 'o/r', mapNumber: 1, cap: 4, items: [autoItem(1)] });
    await h.runner.tick();
    expect(h.started).toEqual([1]);
  });
});

describe('usage limit text', () => {
  it('keeps the first line and finds the reset time when there is one', () => {
    expect(parseUsageLimit('Usage limit reached. Resets at 4:00 PM.\nmore')).toEqual({ message: 'Usage limit reached. Resets at 4:00 PM.', resetsAt: '4:00 PM' });
    expect(parseUsageLimit('Usage limit reached (resets on Monday)')).toEqual({ message: 'Usage limit reached (resets on Monday)', resetsAt: 'Monday' });
    expect(parseUsageLimit("You've hit your 5-hour limit · resets 5:50pm (America/New_York) · out of usage credits")).toEqual({
      message: "You've hit your 5-hour limit · resets 5:50pm (America/New_York) · out of usage credits",
      resetsAt: '5:50pm (America/New_York)',
    });
    expect(parseUsageLimit("You've hit your limit · resets 5:50 p.m. (America/New_York)").resetsAt).toBe('5:50 p.m. (America/New_York)');
    expect(parseUsageLimit('Usage limit reached. Resets at 4 p.m. More words.').resetsAt).toMatch(/^4 p\.m\.?/);
    expect(parseUsageLimit('Rate limit reached. Try again in 2 hours 5 minutes.').resetsAt).toBe('2 hours 5 minutes');
    expect(parseUsageLimit('Codex usage limit reached. Send the message again once the limit resets.').resetsAt).toBeNull();
    expect(parseUsageLimit('Quota exceeded')).toEqual({ message: 'Quota exceeded', resetsAt: null });
  });
});

describe('StartNextRunner after a usage limit', () => {
  const SOL = { instanceId: 'codex', model: 'gpt-5.6-sol' };
  const OPUS = { instanceId: 'claudeAgent', model: 'claude-opus-4-8' };
  const LIMIT = 'Usage limit reached';

  /** A machine where threads really hold slots, and the test says what each one does. */
  function trials(extra: Partial<RunnerDeps> = {}) {
    const clock = { now: Date.parse('2026-10-01T10:00:00.000Z') };
    const started: string[] = [];
    const runs = new Map<string, TrialRun | null>();
    const errors = new Map<string, string>();
    const outcomes = new Map<number, StartOutcome>();
    const usageStops: Batch[] = [];
    const passed: string[] = [];
    const runner = new StartNextRunner({
      intervalMs: 1_000_000,
      now: () => new Date(clock.now),
      running: async () => [...runs.values()].filter((run) => run !== null && ['starting', 'running', 'waiting'].includes(run.status)).length,
      lastErrors: async (ids) => new Map(ids.flatMap((id) => (errors.has(id) ? [[id, errors.get(id) ?? ''] as const] : []))),
      startTicket: async ({ mapNumber, item: requested }) => {
        const outcome = outcomes.get(requested.ticketNumber);
        if (outcome !== undefined) return outcome;
        const handOffId = `${String(mapNumber)}/${String(requested.ticketNumber)}`;
        started.push(handOffId);
        runs.set(handOffId, { status: 'running', claimed: false });
        return { kind: 'started', handOffId };
      },
      trialRun: async ({ handOffId }) => runs.get(handOffId) ?? null,
      onTrialPassed: (repo, mapNumber) => passed.push(`${repo}#${String(mapNumber)}`),
      onUsageStop: (batch) => usageStops.push(batch),
      ...extra,
    });
    runners.push(runner);
    const auto = (mapNumber: number, items: BatchRequestItem[], cap = 4): Batch => runner.submit({ repo: 'o/r', mapNumber, cap, auto: true, items });
    /** Passes the time in steps the runner would tick at. */
    const wait = async (seconds: number, step = 5): Promise<void> => {
      for (let gone = 0; gone < seconds; gone += step) {
        clock.now += step * 1000;
        await runner.tick();
      }
    };
    const fail = (id: string, error = LIMIT): void => {
      errors.set(id, error);
      runs.set(id, { status: 'failed', claimed: false });
    };
    return { runner, clock, started, runs, errors, outcomes, usageStops, passed, auto, wait, fail };
  }

  const solItem = (ticketNumber: number, extra: Partial<BatchRequestItem> = {}): BatchRequestItem => item(ticketNumber, { model: SOL, ...extra });

  it('sends one ticket ahead and starts the rest once it has worked for two minutes', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1), solItem(2), solItem(3)]);
    await h.runner.tick();
    expect(h.runner.snapshot()[0]?.trial).toBe('trying');
    // A ticket that becomes next meanwhile waits as well.
    h.auto(5, [solItem(4)]);
    await h.wait(115);
    expect(h.started).toEqual(['5/1']);
    expect(h.passed).toEqual([]);
    await h.wait(10);
    expect(h.started).toEqual(['5/1', '5/2', '5/3', '5/4']);
    expect(h.passed).toEqual(['o/r#5']);
    expect(h.runner.snapshot().map((batch) => batch.trial)).toEqual(['passed', 'passed']);
  });

  it('starts the rest as soon as the first ticket is claimed, unless its thread was continued', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    await h.runner.tick();
    h.runs.set('5/1', { status: 'running', claimed: true });
    await h.wait(5);
    expect(h.started).toEqual(['5/1', '5/2']);

    const continued = trials();
    continued.runner.beginTrial('o/r', 5, 'codex');
    continued.auto(5, [solItem(1, { continues: 'old' }), solItem(2)]);
    await continued.runner.tick();
    continued.runs.set('5/1', { status: 'running', claimed: true });
    await continued.wait(110);
    expect(continued.started).toEqual(['5/1']);
    await continued.wait(20);
    expect(continued.started).toEqual(['5/1', '5/2']);
  });

  it('sends everything back when the first ticket hits the limit, and reports one stop', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    await h.runner.tick();
    h.auto(5, [solItem(3)]);
    await h.wait(60);
    h.fail('5/1');
    await h.wait(300);
    expect(h.started).toEqual(['5/1']);
    expect(h.usageStops).toHaveLength(1);
    expect(h.usageStops[0]).toMatchObject({ mapNumber: 5, stop: { kind: 'usage-limit', ticketNumber: 1 } });
    expect(h.runner.snapshot().map((batch) => [batch.status, batch.items.map((entry) => entry.status)])).toEqual([
      ['stopped', ['back-to-next']],
      ['stopped', ['started', 'back-to-next']],
    ]);
    expect(h.passed).toEqual([]);
  });

  it('tries one ticket at each check through a night of failures', async () => {
    const h = trials();
    for (let check = 0; check < 16; check += 1) {
      h.runner.beginTrial('o/r', 5, 'codex');
      h.auto(5, [1, 2, 3, 4].map((number) => solItem(number)));
      await h.runner.tick();
      expect(h.started).toHaveLength(check + 1);
      h.fail('5/1');
      await h.wait(5);
      h.errors.clear();
    }
    expect(h.usageStops).toHaveLength(16);
  });

  it('tries the next ticket when the first one fails for another reason or cannot start', async () => {
    const h = trials();
    h.outcomes.set(1, { kind: 'failed', reason: 'Its thread did not take the message (gone).' });
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1, { continues: 'old' }), solItem(2), solItem(3)]);
    await h.runner.tick();
    expect(h.started).toEqual(['5/2']);
    h.fail('5/2', 'The model crashed');
    await h.wait(5);
    expect(h.started).toEqual(['5/2', '5/3']);
    expect(h.usageStops).toEqual([]);
  });

  it('takes on threads that run already without a free slot, and lets one of them be the trial', async () => {
    const h = trials();
    for (const id of ['a', 'b']) h.runs.set(id, { status: 'running', claimed: true });
    h.outcomes.set(1, { kind: 'started', handOffId: 'a' });
    h.outcomes.set(2, { kind: 'started', handOffId: 'b' });
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1, { continues: 'a', runs: true }), solItem(2, { continues: 'b', runs: true }), solItem(3)], 2);
    await h.runner.tick();
    expect(h.runner.snapshot()[0]?.items.map((entry) => entry.status)).toEqual(['started', 'started', 'queued']);
    await h.wait(130);
    expect(h.passed).toEqual(['o/r#5']);
    expect(h.started).toEqual([]);
    h.runs.set('a', { status: 'finished', claimed: true });
    await h.wait(5);
    expect(h.started).toEqual(['5/3']);
  });

  it('waits again when the thread T3 Code continued fails during the trial, and queues one that stopped before it was taken on', async () => {
    const h = trials();
    h.runs.set('a', { status: 'running', claimed: true });
    h.outcomes.set(1, { kind: 'started', handOffId: 'a' });
    h.outcomes.set(2, { kind: 'stopped-again' });
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1, { continues: 'a', runs: true }), solItem(2, { continues: 'b', runs: true })]);
    await h.runner.tick();
    expect(h.runner.snapshot()[0]?.items.map((entry) => entry.status)).toEqual(['started', 'queued']);
    h.fail('a');
    await h.wait(5);
    expect(h.usageStops).toHaveLength(1);
    expect(h.runner.snapshot()[0]?.items.map((entry) => entry.status)).toEqual(['started', 'back-to-next']);
  });

  it('shares one trial between maps that waited on the same provider', async () => {
    const h = trials();
    for (const mapNumber of [5, 6]) h.runner.beginTrial('o/r', mapNumber, 'codex');
    h.runner.beginTrial('o/r', 7, 'claudeAgent');
    h.auto(5, [solItem(1), solItem(2)]);
    h.auto(6, [solItem(11), solItem(12)]);
    h.auto(7, [item(21, { model: OPUS })]);
    await h.wait(30);
    expect(h.started).toEqual(['5/1', '7/21']);
    expect(h.runner.snapshot().find((batch) => batch.mapNumber === 6)?.items[0]?.reason).toBe('Waits for #1 on map #5');
    h.fail('5/1');
    await h.wait(300);
    expect(h.started).toEqual(['5/1', '7/21']);
    expect(h.usageStops).toHaveLength(1);
    // The other map's stop names no ticket of its own.
    expect(h.runner.snapshot().find((batch) => batch.mapNumber === 6)).toMatchObject({ status: 'stopped', stop: { kind: 'usage-limit', ticketNumber: 0 } });
    expect(h.passed).toEqual(['o/r#7']);
  });

  it('starts every map that shared the trial once it passes, within the cap', async () => {
    const h = trials();
    for (const mapNumber of [5, 6]) h.runner.beginTrial('o/r', mapNumber, 'codex');
    h.auto(5, [solItem(1), solItem(2)], 3);
    h.auto(6, [solItem(11), solItem(12)], 3);
    await h.wait(130);
    expect(h.started).toEqual(['5/1', '5/2', '6/11']);
    expect(h.passed).toEqual(['o/r#5', 'o/r#6']);
  });

  it('continues stopped threads before new tickets, even ones that hold up more work', async () => {
    const h = trials({ startOrder: () => [9, 1, 2] });
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(9)], 1);
    h.auto(5, [solItem(1, { continues: 'a' }), solItem(2, { continues: 'b' })], 1);
    await h.wait(130);
    h.runs.set('5/1', { status: 'finished', claimed: true });
    await h.wait(5);
    h.runs.set('5/2', { status: 'finished', claimed: true });
    await h.wait(5);
    expect(h.started).toEqual(['5/1', '5/2', '5/9']);
  });

  it('counts only time it saw the ticket work, not a sleep or T3 Code being away', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    await h.runner.tick();
    await h.wait(5);
    // The computer slept for an hour.
    h.clock.now += 3_600_000;
    await h.wait(60);
    expect(h.started).toEqual(['5/1']);
    h.runs.set('5/1', null);
    await h.wait(600);
    expect(h.started).toEqual(['5/1']);
    h.runs.set('5/1', { status: 'running', claimed: false });
    await h.wait(130);
    expect(h.started).toEqual(['5/1', '5/2']);
  });

  it('sends the held tickets back when the map is turned off during the trial', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    await h.runner.tick();
    h.runner.endTrial('o/r', 5);
    await h.wait(300);
    expect(h.started).toEqual(['5/1']);
    expect(h.runner.snapshot()[0]).toMatchObject({ status: 'stopped', stop: { kind: 'user' } });
  });

  it.each([
    { name: 'has already started', running: true },
    { name: 'is still being started', running: false },
  ])('lets the other map send its own ticket when the map whose ticket went first is turned off and it $name', async ({ running }) => {
    let release = (): void => undefined;
    const started: string[] = [];
    const h = trials(running ? {} : {
      startTicket: async ({ mapNumber, item: requested }) => {
        const handOffId = `${String(mapNumber)}/${String(requested.ticketNumber)}`;
        started.push(handOffId);
        if (mapNumber === 5) await new Promise<void>((resolve) => { release = resolve; });
        h.runs.set(handOffId, { status: 'running', claimed: false });
        return { kind: 'started', handOffId };
      },
    });
    const order = running ? h.started : started;
    for (const mapNumber of [5, 6]) h.runner.beginTrial('o/r', mapNumber, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    h.auto(6, [solItem(11), solItem(12)]);
    if (running) await h.wait(10);
    else await vi.waitFor(() => expect(order).toEqual(['5/1']));
    h.runner.endTrial('o/r', 5);
    release();
    await h.wait(10);
    expect(order).toEqual(['5/1', '6/11']);
    // The ticket of the map that is off says nothing about the other map any more.
    h.fail('5/1');
    await h.wait(10);
    expect(h.usageStops).toEqual([]);
    h.fail('6/11');
    await h.wait(300);
    expect(order).toEqual(['5/1', '6/11']);
    expect(h.usageStops).toHaveLength(1);
    expect(h.usageStops[0]).toMatchObject({ mapNumber: 6, stop: { ticketNumber: 11 } });
  });

  it('keeps the first ticket going when another map that shares it is turned off', async () => {
    const h = trials();
    for (const mapNumber of [5, 6]) h.runner.beginTrial('o/r', mapNumber, 'codex');
    h.auto(5, [solItem(1), solItem(2)]);
    h.auto(6, [solItem(11)]);
    await h.wait(10);
    h.runner.endTrial('o/r', 6);
    await h.wait(130);
    expect(h.started).toEqual(['5/1', '5/2']);
    expect(h.passed).toEqual(['o/r#5']);
  });

  it('leaves a batch the user confirmed out of the trial', async () => {
    const h = trials();
    h.runner.beginTrial('o/r', 5, 'codex');
    h.runner.submit({ repo: 'o/r', mapNumber: 5, cap: 4, items: [solItem(1), solItem(2)] });
    await h.runner.tick();
    expect(h.started).toEqual(['5/1', '5/2']);
  });

  it('tells the map it runs again when nothing was left to try', async () => {
    const h = trials();
    h.outcomes.set(1, { kind: 'skipped', reason: 'Its thread has finished.' });
    h.runner.beginTrial('o/r', 5, 'codex');
    h.auto(5, [solItem(1, { continues: 'old' })]);
    await h.runner.tick();
    await h.wait(5);
    expect(h.passed).toEqual(['o/r#5']);
    // What becomes next later is still the first proof, so it goes alone.
    h.auto(5, [solItem(2), solItem(3)]);
    await h.wait(5);
    expect(h.started).toEqual(['5/2']);
  });
});
