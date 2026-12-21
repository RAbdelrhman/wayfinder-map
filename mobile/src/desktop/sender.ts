// Sending waiting starts (#222): oldest first, to the desktop they were made for, each with its own
// request ID so a repeat never starts twice. Unreachable stops the round and keeps the rest waiting;
// a confirmed 401 means this pairing is gone.
import type { DesktopClient, Pairing } from './client';
import { settle } from './state';
import type { DesktopState, PendingStart } from './state';

export type SendOutcome = { state: DesktopState; revoked: boolean; reached: boolean; sent: PendingStart[]; turnedDown: PendingStart[]; unknown: PendingStart[] };

export async function sendPending(
  client: Pick<DesktopClient, 'start'>,
  pairing: Pairing,
  initial: DesktopState,
  options: { now: () => number; only?: string; sentLater: boolean; onProgress?: (state: DesktopState, apply: (base: DesktopState) => DesktopState) => void;
    current?: () => DesktopState | null; onDispatch?: (start: PendingStart) => void;
    persisted?: (requestId: string) => boolean },
): Promise<SendOutcome> {
  let state = initial;
  let reached = false;
  const sent: PendingStart[] = [];
  const turnedDown: PendingStart[] = [];
  const unknown: PendingStart[] = [];
  const queue = [...initial.pending]
    .filter((p) => options.only === undefined || p.requestId === options.only)
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const start of queue) {
    // Never dispatch the rest of a stale queue after cancellation or a
    // pairing/account change while the previous request was in flight.
    const before = options.current ? options.current() : state;
    if (!before) break;
    state = before;
    if (!state.pending.some(item => item.requestId === start.requestId)) continue;
    if (options.persisted && !options.persisted(start.requestId)) continue;
    options.onDispatch?.(start);
    const reply = await client.start(
      pairing,
      { requestId: start.requestId, repo: start.repo, map: start.map, ticket: start.ticket, model: start.model },
      pairing.name,
    );
    const latest = options.current ? options.current() : state;
    if (!latest) break;
    state = latest;
    if (reply.kind === 'revoked') return { state, revoked: true, reached: true, sent, turnedDown, unknown };
    if (reply.kind === 'retry') break;
    reached = true;
    const context = { at: options.now(), desktop: pairing.name, sentLater: options.sentLater };
    const apply = (base: DesktopState) => settle(base, start, reply, context);
    state = apply(state);
    (reply.kind === 'started' ? sent : reply.kind === 'unknown' ? unknown : turnedDown).push(start);
    options.onProgress?.(state, apply);
  }
  return { state, revoked: false, reached, sent, turnedDown, unknown };
}

/** The toast after a round, as the prototype words it: "Sent #226 to RAMON‑PC. #233 didn’t start." */
export function roundSummary(outcome: Pick<SendOutcome, 'sent' | 'turnedDown' | 'unknown'>, desktop: string): string | null {
  const names = (list: PendingStart[]) => list.map((p) => `#${p.ticket}`).join(' and ');
  const parts = [
    outcome.sent.length ? `Sent ${names(outcome.sent)} to ${desktop}.` : '',
    outcome.turnedDown.length ? `${names(outcome.turnedDown)} didn’t start.` : '',
    outcome.unknown.length ? `Check ${names(outcome.unknown)} on ${desktop} before trying again. Start unconfirmed.` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}
