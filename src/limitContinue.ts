import { isLiveHandOff } from './handOffLiveness.js';
import { USAGE_LIMIT_LABEL } from './handOffTracking.js';
import type { StoredHandOff } from './handOffTracking.js';
import type { AutoMapWait } from './autoMapWait.js';
import type { WayfinderMap } from './types.js';

/* Continuing the T3 Code threads a usage limit stopped, once the limit resets. Pure: which hand-offs, and whether a thread still waits for a message. */

export const CONTINUE_MESSAGE = 'The usage limit has reset. Continue this ticket from where you stopped. Check git status first and keep the work already there.';

/** T3 Code sends its own "Continue where you left off." within seconds of a reset, so an armed one older than this will not come. */
const OWN_CONTINUE_LATE_MS = 90_000;
const ACTIVE_RUNS = new Set(['preparing', 'starting', 'running', 'waiting']);

/**
 * This map's hand-offs an auto map started that a usage limit of one of `providers` stopped, whose ticket is still
 * open and not blocked. No provider means any. A ticket's newest thread decides: one started by hand since, or one
 * that runs, leaves the ticket alone. The exception is a thread T3 Code or the user continued since the map stopped,
 * which counts as continued. Those come first.
 */
export function stoppedByLimit(handOffs: readonly StoredHandOff[], repo: string, map: Pick<WayfinderMap, 'number' | 'tickets'>, wait: Pick<AutoMapWait, 'providers' | 'since'>): StoredHandOff[] {
  const { providers } = wait;
  const own = handOffs.filter((item) => item.repo.toLowerCase() === repo.toLowerCase() && item.threadId !== null);
  const found = map.tickets.flatMap((ticket): StoredHandOff[] => {
    if (ticket.state !== 'claimed' && ticket.state !== 'frontier') return [];
    const threads = own.filter((item) => item.ticketNumber === ticket.number);
    const newest = threads.reduce<StoredHandOff | null>((best, item) => (best === null || item.createdAt.localeCompare(best.createdAt) >= 0 ? item : best), null);
    if (newest === null || threads.some((item) => item !== newest && isLiveHandOff(item)) || newest.mapNumber !== map.number || newest.ticketClosedAt !== undefined) return [];
    const goesOn = isLiveHandOff(newest) && newest.resumed !== undefined && Date.parse(newest.resumed) >= Date.parse(wait.since);
    if (newest.autoMap === undefined || !(goesOn || (newest.status === 'failed' && newest.lastError === USAGE_LIMIT_LABEL))) return [];
    const provider = newest.autoMap.model?.instanceId ?? null;
    return providers.length === 0 || provider === null || providers.includes(provider) ? [newest] : [];
  });
  return found.sort((a, b) => Number(isLiveHandOff(b)) - Number(isLiveHandOff(a)));
}

/** Whether T3 Code, or the user, continued this thread once the limit should have reset and it hit the limit again. */
export function failedAgain(handOff: StoredHandOff, wait: Pick<AutoMapWait, 'at' | 'known' | 'since'>): boolean {
  return handOff.status === 'failed' && handOff.lastError === USAGE_LIMIT_LABEL && handOff.resumed !== undefined && Date.parse(handOff.resumed) >= Date.parse(wait.known ? wait.at : wait.since);
}

/** One key per stop, so a restart, a retry or a second Wayfinder posts the message once. The next limit fails another run. */
export function continueKey(handOff: Pick<StoredHandOff, 'threadId' | 'runId' | 'terminalAt' | 'continued'>): string {
  return `usage-limit\n${handOff.threadId ?? ''}\n${handOff.runId ?? `${handOff.terminalAt ?? ''}/${handOff.continued?.at ?? ''}`}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export type ThreadMotion = 'stopped' | 'running' | 'queued' | 'finished' | 'settled' | 'continues-itself';

/**
 * What a thread is about to do, from its full state. T3 Code's thread list still shows the failed run while a message
 * waits behind it, so only the runs tell. A server without runs (protocol 1) has no queue to look for.
 */
export function threadMotion(detail: unknown, now: Date): ThreadMotion {
  const root = record(detail);
  const projection = record(root?.['projection']) ?? root;
  const runs = (Array.isArray(projection?.['runs']) ? projection['runs'] : []).map(record).filter((run) => run !== null);
  if (runs.some((run) => ACTIVE_RUNS.has(String(run['status'])))) return 'running';
  if (runs.some((run) => run['status'] === 'queued')) return 'queued';
  const last = runs.reduce<Record<string, unknown> | null>((best, run) => (best === null || Number(run['ordinal']) >= Number(best['ordinal']) ? run : best), null);
  if (last?.['status'] === 'completed') return 'finished';
  const thread = record(projection?.['thread']);
  // The user put the thread away. T3 Code's own resume skips these too. Settled by itself sets no override.
  if (thread?.['settledOverride'] === 'settled') return 'settled';
  if (last === null) return 'stopped';
  const recovery = record(thread?.['limitRecovery']);
  const resetAt = Date.parse(String(recovery?.['resetAt']));
  const armed = recovery?.['autoResume'] === true && recovery['runId'] === last['id'] && now.getTime() < resetAt + OWN_CONTINUE_LATE_MS;
  return armed ? 'continues-itself' : 'stopped';
}
