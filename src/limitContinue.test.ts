import { describe, expect, it } from 'vitest';

import { USAGE_LIMIT_LABEL } from './handOffTracking.js';
import type { StoredHandOff } from './handOffTracking.js';
import { continueKey, failedAgain, stoppedByLimit, threadMotion } from './limitContinue.js';
import type { Ticket, WayfinderMap } from './types.js';

const SINCE = '2026-10-01T10:30:00.000Z';
const SOL = { instanceId: 'codex', model: 'gpt-5.6-sol' };

type Extra = { [Key in keyof StoredHandOff]?: StoredHandOff[Key] | undefined };

function handOff(ticketNumber: number, extra: Extra = {}): StoredHandOff {
  return {
    id: `h${String(ticketNumber)}`, repo: 'octo/one', mapNumber: 5, mapTitle: 'Roadmap', ticketNumber, ticketTitle: `Ticket ${String(ticketNumber)}`, tier: 'mid',
    environmentId: 'env', projectId: 'p', threadId: `t${String(ticketNumber)}`, requestedBranch: null, observedBranch: null, origin: null, rung: 'thread', status: 'failed',
    createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-01T10:30:00.000Z', terminalAt: '2026-10-01T10:30:00.000Z', acknowledged: false, sequence: null, sessionStatus: null,
    turnState: 'failed', lastError: USAGE_LIMIT_LABEL, pendingApproval: false, pendingUserInput: false, pullRequests: [], autoMap: { model: SOL }, runId: 'run-1', ...extra,
  } as StoredHandOff;
}

function map(...tickets: Array<[number, Ticket['state']]>): Pick<WayfinderMap, 'number' | 'tickets'> {
  return { number: 5, tickets: tickets.map(([number, state]) => ({ number, state }) as Ticket) };
}

describe('stoppedByLimit', () => {
  const numbers = (handOffs: StoredHandOff[], on = map([11, 'claimed']), providers = ['codex']): Array<number | null> => stoppedByLimit(handOffs, 'Octo/One', on, { providers, since: SINCE }).map((item) => item.ticketNumber);

  it('picks the claimed and the unclaimed tickets a limit of this provider stopped', () => {
    expect(numbers([handOff(11), handOff(12)], map([11, 'claimed'], [12, 'frontier']))).toEqual([11, 12]);
    expect(numbers([handOff(11, { autoMap: { model: null } })])).toEqual([11]);
  });

  it.each<[string, Extra]>([
    ['the user started', { autoMap: undefined }],
    ['another error stopped', { lastError: 'The model crashed' }],
    ['runs', { status: 'running', lastError: null, terminalAt: null }],
    ['the user interrupted', { status: 'interrupted' }],
    ['another provider stopped', { autoMap: { model: { instanceId: 'claudeAgent', model: 'opus' } } }],
    ['is on another map', { mapNumber: 6 }],
    ['is in another repository', { repo: 'octo/two' }],
    ['has no thread', { threadId: null }],
    ['belongs to a ticket seen closed', { ticketClosedAt: '2026-10-01T11:00:00.000Z' }],
  ])('leaves a hand-off that %s', (_, extra) => {
    expect(numbers([handOff(11, extra)])).toEqual([]);
  });

  it('leaves closed and blocked tickets', () => {
    expect(numbers([handOff(11), handOff(12)], map([11, 'done'], [12, 'blocked']))).toEqual([]);
  });

  it('goes by the newest thread of a ticket, and leaves a ticket where any thread is live', () => {
    const later = { id: 'later', threadId: 'later', createdAt: '2026-10-01T10:40:00.000Z' };
    expect(numbers([handOff(11), handOff(11, { ...later, autoMap: undefined })])).toEqual([]);
    expect(stoppedByLimit([handOff(11), handOff(11, later)], 'octo/one', map([11, 'claimed']), { providers: ['codex'], since: SINCE }).map((item) => item.id)).toEqual(['later']);
    expect(numbers([handOff(11, { status: 'running', terminalAt: null }), handOff(11, later)])).toEqual([]);
  });
});

describe('a thread T3 Code continued by itself', () => {
  const live = { status: 'running' as const, lastError: null, terminalAt: null };
  it('counts as continued when that was since the map stopped, and comes first', () => {
    const on = map([11, 'claimed'], [12, 'claimed']);
    const pick = (resumed: string) => stoppedByLimit([handOff(11), handOff(12, { ...live, resumed })], 'octo/one', on, { providers: ['codex'], since: SINCE }).map((item) => item.ticketNumber);
    expect(pick('2026-10-01T12:00:07.000Z')).toEqual([12, 11]);
    expect(pick('2026-10-01T09:00:00.000Z')).toEqual([11]);
  });

  it('shows the limit is still there only when it failed again after the reset', () => {
    const wait = { at: '2026-10-01T12:00:00.000Z', known: true, since: SINCE };
    expect(failedAgain(handOff(11, { resumed: '2026-10-01T12:00:07.000Z' }), wait)).toBe(true);
    expect(failedAgain(handOff(11, { resumed: '2026-10-01T11:00:00.000Z' }), wait)).toBe(false);
    expect(failedAgain(handOff(11, { resumed: '2026-10-01T11:00:00.000Z' }), { ...wait, known: false })).toBe(true);
    expect(failedAgain(handOff(11, { ...live, resumed: '2026-10-01T12:00:07.000Z' }), wait)).toBe(false);
    expect(failedAgain(handOff(11), wait)).toBe(false);
  });
});

describe('continueKey', () => {
  it('is the same for one stop and new for the next', () => {
    const first = handOff(11);
    expect(continueKey(first)).toBe(continueKey({ ...first, updatedAt: 'later' } as StoredHandOff));
    expect(continueKey(first)).not.toBe(continueKey({ ...first, runId: 'run-2' }));
    const old = handOff(11, { runId: undefined });
    expect(continueKey(old)).not.toBe(continueKey({ ...old, terminalAt: '2026-10-01T12:00:00.000Z' }));
  });
});

describe('threadMotion', () => {
  const NOW = new Date('2026-10-01T12:00:00.000Z');
  const thread = (runs: Array<[string, string]>, limitRecovery: unknown = null) => ({ projection: { runs: runs.map(([id, status], ordinal) => ({ id, status, ordinal })), thread: { limitRecovery } } });
  const armed = (resetAt: string, extra: object = {}) => ({ runId: 'b', resetAt, autoResume: true, ...extra });

  it.each([
    ['a failed run', thread([['a', 'completed'], ['b', 'failed']]), 'stopped'],
    ['a running run', thread([['a', 'failed'], ['b', 'running']]), 'running'],
    ['a run waiting on the user', thread([['a', 'waiting']]), 'running'],
    ['a message queued behind the failure', thread([['b', 'failed'], ['c', 'queued']]), 'queued'],
    ['a run that finished since', thread([['a', 'failed'], ['b', 'completed']]), 'finished'],
    ['a thread the user settled', { projection: { runs: [{ id: 'b', status: 'failed', ordinal: 1 }], thread: { settledOverride: 'settled', limitRecovery: armed('2026-10-01T12:05:00.000Z') } } }, 'settled'],
    ['a settled thread that runs again', { projection: { runs: [{ id: 'b', status: 'running', ordinal: 1 }], thread: { settledOverride: 'settled' } } }, 'running'],
    ['a thread the user keeps active', { projection: { runs: [{ id: 'b', status: 'failed', ordinal: 1 }], thread: { settledOverride: 'active' } } }, 'stopped'],
    ['T3 Code continuing it at the reset', thread([['b', 'failed']], armed('2026-10-01T12:05:00.000Z')), 'continues-itself'],
    ['T3 Code about to continue it just after the reset', thread([['b', 'failed']], armed('2026-10-01T11:59:00.000Z')), 'continues-itself'],
    ['a continue of T3 Code that never came', thread([['b', 'failed']], armed('2026-10-01T11:58:00.000Z')), 'stopped'],
    ['a reset T3 Code shows without continuing', thread([['b', 'failed']], armed('2026-10-01T12:05:00.000Z', { autoResume: false })), 'stopped'],
    ['a continue armed for an older run', thread([['b', 'failed']], armed('2026-10-01T12:05:00.000Z', { runId: 'a' })), 'stopped'],
    ['a server that shows no runs', { thread: {} }, 'stopped'],
    ['nothing readable', null, 'stopped'],
  ])('reads %s', (_, detail, expected) => {
    expect(threadMotion(detail, NOW)).toBe(expected);
  });
});
