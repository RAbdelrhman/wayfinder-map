// Sending waiting starts (#222): oldest first, to the desktop they were made for, each with its own
// request ID so a repeat never starts twice. Unreachable stops the round and keeps the rest waiting;
// a confirmed 401 means this pairing is gone.
import type { DesktopClient, Pairing } from './client';
import { settle } from './state';
import type { DesktopState, PendingStart } from './state';

export type SendOutcome = { state: DesktopState; revoked: boolean; reached: boolean; sent: PendingStart[]; turnedDown: PendingStart[] };

export async function sendPending(
  client: Pick<DesktopClient, 'start'>,
  pairing: Pairing,
  initial: DesktopState,
  options: { now: () => number; only?: string; sentLater: boolean; onProgress?: (state: DesktopState) => void },
): Promise<SendOutcome> {
  let state = initial;
  let reached = false;
  const sent: PendingStart[] = [];
  const turnedDown: PendingStart[] = [];
  const queue = [...initial.pending]
    .filter((p) => options.only === undefined || p.requestId === options.only)
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const start of queue) {
    const reply = await client.start(
      pairing,
      { requestId: start.requestId, repo: start.repo, map: start.map, ticket: start.ticket, model: start.model },
      pairing.name,
    );
    if (reply.kind === 'revoked') return { state, revoked: true, reached: true, sent, turnedDown };
    if (reply.kind === 'retry') break;
    reached = true;
    state = settle(state, start, reply, { at: options.now(), desktop: pairing.name, sentLater: options.sentLater });
    (reply.kind === 'started' ? sent : turnedDown).push(start);
    options.onProgress?.(state);
  }
  return { state, revoked: false, reached, sent, turnedDown };
}

/** The toast after a round, as the prototype words it: "Sent #226 to RAMON‑PC. #233 didn’t start." */
export function roundSummary(outcome: Pick<SendOutcome, 'sent' | 'turnedDown'>, desktop: string): string | null {
  const names = (list: PendingStart[]) => list.map((p) => `#${p.ticket}`).join(' and ');
  const parts = [
    outcome.sent.length ? `Sent ${names(outcome.sent)} to ${desktop}.` : '',
    outcome.turnedDown.length ? `${names(outcome.turnedDown)} didn’t start.` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}
