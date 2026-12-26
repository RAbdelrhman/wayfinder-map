import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseUsageLimit, StartNextRunner } from './startNextRunner.js';
import type { Repick } from './autoRepick.js';
import type { Batch, BatchItem, BatchRequestItem, StartOutcome } from './startNextRunner.js';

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
    expect(parseUsageLimit('Rate limit reached. Try again in 2 hours 5 minutes.').resetsAt).toBe('2 hours 5 minutes');
    expect(parseUsageLimit('Codex usage limit reached. Send the message again once the limit resets.').resetsAt).toBeNull();
    expect(parseUsageLimit('Quota exceeded')).toEqual({ message: 'Quota exceeded', resetsAt: null });
  });
});
