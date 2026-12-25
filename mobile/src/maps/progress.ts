import type { Ticket, TicketState } from '../shared';

export const STATE_ORDER: TicketState[] = [
  'done',
  'claimed',
  'frontier',
  'blocked',
];

/** Ticket counts for the progress bar. Without ticket details only "done" is known; the rest is `remaining`. */
export function progressCounts(
  tickets: Pick<Ticket, 'state'>[] | undefined,
  completed: number,
  total: number,
): { counts: { state: TicketState; count: number }[]; remaining: number } {
  if (!tickets)
    return {
      counts: [{ state: 'done', count: completed }],
      remaining: Math.max(0, total - completed),
    };
  return {
    counts: STATE_ORDER.map((state) => ({
      state,
      count: tickets.filter((item) => item.state === state).length,
    })),
    remaining: 0,
  };
}
