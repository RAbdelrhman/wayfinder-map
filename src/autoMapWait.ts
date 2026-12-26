import type { UsageReading } from './providerUsage.js';

/* Resume after limits: when an auto map that a usage limit stopped starts again. Pure, so the service only keeps time. */

/** With no reset time to go by, how often the limit is checked. Also the least time between two resumes by itself. */
export const RECHECK_MS = 30 * 60_000;
/** T3 Code continues a stopped thread by itself seconds after the reset. A known time gets this long, so that has happened and shows. */
const GRACE_MS = 2 * 60_000;
/** A clock further back than this since the last look was changed, not corrected by a time server. */
const CLOCK_SLACK_MS = 60_000;

export interface AutoMapWait {
  /** The provider instance whose limit it waits for, or null when the ticket had no chosen model. */
  provider: string | null;
  /** When the map stopped, or when the wait was last put off. */
  since: string;
  /** When it resumes, or when it next checks. */
  at: string;
  /** Whether `at` is the provider's own reset time. */
  known: boolean;
  /** Every provider instance whose limit stopped the map since it last ran, so all their threads continue. Empty when none was chosen. */
  providers: string[];
  /** Tickets of a batch the user confirmed or stopped by hand. Resuming leaves them alone. */
  byHand: number[];
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** A saved wait, or null when it is not a usable one, which leaves the auto map off. */
export function parseAutoMapWait(value: unknown): AutoMapWait | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (!isTime(raw['since']) || !isTime(raw['at'])) return null;
  return {
    provider: typeof raw['provider'] === 'string' ? raw['provider'] : null,
    providers: (Array.isArray(raw['providers']) ? raw['providers'] : [raw['provider']]).filter((id): id is string => typeof id === 'string'),
    since: raw['since'],
    at: raw['at'],
    known: raw['known'] === true,
    byHand: (Array.isArray(raw['byHand']) ? raw['byHand'] : []).filter((number): number is number => Number.isSafeInteger(number)),
  };
}

/**
 * The wait for a limit that resets at `resetsAt`, or that did not say. A map that resumed by itself and hit the limit
 * again within `RECHECK_MS` waits at least that long, whatever the provider says, so it can never loop.
 */
export function waitFor(input: { provider: string | null; resetsAt: Date | null; byHand: readonly number[]; now: Date; resumedAt?: string | null }): AutoMapWait {
  const now = input.now.getTime();
  const recheck = now + RECHECK_MS;
  const resets = input.resetsAt?.getTime() ?? 0;
  const justResumed = input.resumedAt != null && now - Date.parse(input.resumedAt) < RECHECK_MS;
  const known = resets > now && !(justResumed && resets < recheck);
  return { provider: input.provider, providers: input.provider === null ? [] : [input.provider], since: input.now.toISOString(), at: new Date(known ? resets : recheck).toISOString(), known, byHand: [...input.byHand] };
}

/**
 * One wait from two limits on the same map. A newer word from the same provider replaces the old one unless it knows
 * less. Two providers wait for the later, so one's reset never starts the other's tickets.
 */
export function mergeWaits(current: AutoMapWait, next: AutoMapWait): AutoMapWait {
  const byHand = [...new Set([...current.byHand, ...next.byHand])];
  const providers = [...new Set([...current.providers, ...next.providers])];
  const takeNext = current.provider === next.provider ? next.known || !current.known : Date.parse(next.at) > Date.parse(current.at);
  return { ...(takeNext ? next : current), byHand, providers };
}

export function waitIsDue(wait: AutoMapWait, now: Date): boolean {
  return now.getTime() >= Date.parse(wait.at) + (wait.known ? GRACE_MS : 0);
}

/** Whether the computer's clock went back since `lastSeen`, so times worked out before then mean nothing now. */
export function clockWentBack(lastSeen: Date, now: Date): boolean {
  return now.getTime() < lastSeen.getTime() - CLOCK_SLACK_MS;
}

/** The reset time of a limit a provider reading still shows, `null` when it shows one without a time, or undefined when it shows none. */
export function limitInReading(reading: UsageReading | null, holds: boolean): Date | null | undefined {
  if (reading === null || reading.state !== 'limited' || !holds) return undefined;
  return reading.resetsAt === null ? null : new Date(reading.resetsAt);
}
