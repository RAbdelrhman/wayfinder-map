// What the phone keeps about its paired desktop, besides the token: the catalog it last sent, starts
// waiting for it, starts it took, and starts it turned down. All of it belongs to one pairing (#222):
// unpairing, replacing or a confirmed 401 discards it.
import type { ModelChoice } from '../shared';
import type { PhoneCatalog, StartReply } from './client';

export type TicketRef = { repo: string; map: number; ticket: number };

export type PendingStart = TicketRef & {
  requestId: string;
  title: string;
  model: ModelChoice;
  /** The model as the alert named it, e.g. "GPT‑6.1 · Medium". */
  label: string;
  /** When the catalog this model came from was received. */
  catalogAt: number;
  createdAt: number;
};

export type StartedTicket = TicketRef & {
  at: number;
  threadId: string | null;
  handOffId: string | null;
  label: string;
  /** Sent from the waiting list rather than straight from the alert. */
  sentLater: boolean;
};

export type TurnedDown = TicketRef & {
  unknown?: true;
  title: string;
  at: number;
  why: string;
  /** M2: the start's model is no longer offered; Choose a model asks again. */
  model?: true;
};

export type DesktopNotice = { tone: 'ok' | 'warn'; text: string; more?: string };

export type DesktopState = {
  /** The pairing this state belongs to; a different one means it is stale. */
  phoneId: string | null;
  lastReachedAt: number | null;
  catalog: { data: PhoneCatalog; at: number } | null;
  pending: PendingStart[];
  started: StartedTicket[];
  turnedDown: TurnedDown[];
  notice: DesktopNotice | null;
};

export const emptyState = (phoneId: string | null = null): DesktopState => ({
  phoneId,
  lastReachedAt: null,
  catalog: null,
  pending: [],
  started: [],
  turnedDown: [],
  notice: null,
});

export const sameTicket = (a: TicketRef, b: TicketRef): boolean =>
  a.repo.toLowerCase() === b.repo.toLowerCase() && a.map === b.map && a.ticket === b.ticket;

const without = <T extends TicketRef>(list: T[], ref: TicketRef): T[] => list.filter((item) => !sameTicket(item, ref));

/** A start is saved before it is sent, so it survives a crash or a closed app; one per ticket. */
export function enqueue(state: DesktopState, start: PendingStart): DesktopState {
  return {
    ...state,
    pending: [...without(state.pending, start), start],
    turnedDown: without(state.turnedDown, start),
  };
}

export function cancel(state: DesktopState, ref: TicketRef): DesktopState {
  return { ...state, pending: without(state.pending, ref) };
}

export function dismiss(state: DesktopState, ref: TicketRef): DesktopState {
  return { ...state, turnedDown: without(state.turnedDown, ref) };
}

/** Record what the desktop said about a pending start. `retry` leaves it waiting. */
export function settle(
  state: DesktopState,
  start: PendingStart,
  reply: Exclude<StartReply, { kind: 'revoked' }>,
  context: { at: number; desktop: string; sentLater: boolean },
): DesktopState {
  if (reply.kind === 'retry') return state;
  const pending = state.pending.filter((p) => p.requestId !== start.requestId);
  if (reply.kind === 'started') {
    const started: StartedTicket = {
      repo: start.repo,
      map: start.map,
      ticket: start.ticket,
      at: context.at,
      threadId: reply.threadId,
      handOffId: reply.handOffId,
      label: start.label,
      sentLater: context.sentLater,
    };
    return { ...state, pending, started: [...without(state.started, start), started] };
  }
  const why =
    reply.kind === 'rejected' && reply.model
      ? `${start.label} isn’t offered on ${context.desktop} any more. Nothing was started.`
      : reply.why;
  const down: TurnedDown = {
    repo: start.repo,
    map: start.map,
    ticket: start.ticket,
    title: start.title,
    at: context.at,
    why,
    ...(reply.kind === 'unknown' ? { unknown: true as const } : {}),
    ...(reply.kind === 'rejected' && reply.model ? { model: true as const } : {}),
  };
  return { ...state, pending, turnedDown: [...without(state.turnedDown, start), down] };
}

/** Unpairing, replacing, or the desktop removing this phone: nothing of this pairing is kept. */
export function forget(state: DesktopState, notice: DesktopNotice | null): DesktopState {
  return { ...emptyState(null), notice };
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRef = (v: Record<string, unknown>): boolean =>
  typeof v.repo === 'string' && typeof v.map === 'number' && typeof v.ticket === 'number';
const isChoice = (v: unknown): v is ModelChoice =>
  isRecord(v) && typeof v.instanceId === 'string' && typeof v.model === 'string';

/** Read back what was saved, dropping anything malformed and anything from another pairing. */
export function parseState(raw: string | null, phoneId: string | null): DesktopState {
  if (!raw) return emptyState(phoneId);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptyState(phoneId);
  }
  if (!isRecord(value)) return emptyState(phoneId);
  const notice = isRecord(value.notice) && typeof value.notice.text === 'string' ? (value.notice as DesktopNotice) : null;
  if (value.phoneId !== phoneId) return { ...emptyState(phoneId), notice };
  const list = (key: string) => (Array.isArray(value[key]) ? (value[key] as unknown[]).filter(isRecord).filter(isRef) : []);
  const catalog =
    isRecord(value.catalog) && typeof value.catalog.at === 'number' && isRecord(value.catalog.data) && Array.isArray(value.catalog.data.providers)
      ? (value.catalog as DesktopState['catalog'])
      : null;
  return {
    phoneId,
    lastReachedAt: typeof value.lastReachedAt === 'number' ? value.lastReachedAt : null,
    catalog,
    pending: list('pending').filter(
      (p) => typeof p.requestId === 'string' && isChoice(p.model) && typeof p.createdAt === 'number',
    ) as PendingStart[],
    started: list('started').filter((s) => typeof s.at === 'number') as StartedTicket[],
    turnedDown: list('turnedDown').filter((s) => typeof s.why === 'string') as TurnedDown[],
    notice,
  };
}
