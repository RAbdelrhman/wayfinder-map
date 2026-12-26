import { criticalFirst } from '../shared';
import type { Ticket } from '../shared';

export type NextFirst = {
  start: Ticket[];
  moving: Ticket[];
  waiting: Ticket[];
  done: Ticket[];
  /** With nothing to start: what changes that. Null when a ticket can start. */
  calm: string | null;
};

const list = (numbers: readonly number[]) =>
  numbers.map((n) => `#${n}`).join(', ').replace(/, (?=[^,]*$)/, ' and ');

/**
 * A map's tickets by what the user can do. "Moving" is GitHub's claim, not a live session. `incomplete` means some of the
 * map's tickets did not load, so nothing is said about all of them.
 */
export function nextFirst(tickets: readonly Ticket[], incomplete = false): NextFirst {
  const byNumber = new Map(tickets.map((ticket) => [ticket.number, ticket]));
  const steps = new Map<number, number>();
  // How many tickets must close, one after another, before this one is free. Infinite on or behind a cycle.
  const stepsLeft = (ticket: Ticket, visiting: Set<number>): number => {
    if (ticket.state !== 'blocked') return 0;
    if (visiting.has(ticket.number)) return Infinity;
    const known = steps.get(ticket.number);
    if (known !== undefined) return known;
    visiting.add(ticket.number);
    const left = 1 + Math.max(0, ...ticket.openBlockers.map((number) => {
      const blocker = byNumber.get(number);
      return blocker ? stepsLeft(blocker, visiting) : 0;
    }));
    visiting.delete(ticket.number);
    steps.set(ticket.number, left);
    return left;
  };
  const left = (ticket: Ticket) => stepsLeft(ticket, new Set());
  const by = (state: Ticket['state']) => tickets.filter((ticket) => ticket.state === state);
  const start = criticalFirst(by('frontier'), tickets);
  const moving = by('claimed');
  const waiting = by('blocked').sort((a, b) => {
    const [x, y] = [left(a), left(b)];
    return x === y ? a.number - b.number : x - y;
  });

  const calm = () => {
    const missing = 'Some tickets on this map couldn’t be loaded. ';
    if (!moving.length && !waiting.length)
      return incomplete ? `${missing}Every other one is done.` : 'Every ticket on this map is done.';
    if (!waiting.length)
      return incomplete ? `${missing}Every other open one is already claimed.` : 'Every open ticket is already claimed.';
    // A claimed ticket that is also waiting goes to whoever claimed it, so it is not the next one to start.
    const soonest = criticalFirst(waiting.filter((ticket) => left(ticket) === 1 && ticket.assignee === null), tickets)
      .sort((a, b) => a.openBlockers.length - b.openBlockers.length)[0];
    if (soonest)
      return `#${soonest.number} is next once ${list(soonest.openBlockers)} ${soonest.openBlockers.length === 1 ? 'closes' : 'close'}.`;
    if (waiting.every((ticket) => left(ticket) === Infinity))
      return 'The waiting tickets wait on each other. Remove one of those links on GitHub to free one.';
    return `${incomplete ? `${missing}Every other open one` : 'Every open ticket'} is claimed or waiting. Closing a claimed one can free the next.`;
  };
  return { start, moving, waiting, done: by('done'), calm: start.length || !tickets.length ? null : calm() };
}
