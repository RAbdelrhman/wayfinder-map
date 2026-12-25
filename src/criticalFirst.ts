import { criticalPath } from './criticalPath.js';
import { lineage } from './lineage.js';
import type { Ticket } from './types.js';

/** All the order needs of a ticket: its number, its state, and what it waits on. */
export type RankedTicket = Pick<Ticket, 'number' | 'state' | 'blockedBy'>;

/**
 * `candidates` with the ticket holding up the most unfinished work first: how many open tickets of `tickets` (one
 * map's) wait on it, directly or through others. Ties go to the longer chain of open tickets, then the lower number.
 * A closed ticket holds nothing up, so what waited on it no longer counts. A candidate not among `tickets` holds up
 * nothing. Cycles stop at the first repeat.
 */
export function criticalFirst<T extends { number: number }>(candidates: readonly T[], tickets: readonly RankedTicket[]): T[] {
  const open = tickets.filter((ticket) => ticket.state !== 'done').map((ticket) => ({ number: ticket.number, open: true, blockedBy: ticket.blockedBy }));
  const ranked = candidates.map((candidate) => {
    const waiting = lineage(open, candidate.number).downstream;
    // Every ticket left in this part of the map descends from the candidate, so its longest chain starts there.
    const chain = criticalPath(open.filter((ticket) => ticket.number === candidate.number || waiting.has(ticket.number))).remaining;
    return { candidate, waiting: waiting.size, chain };
  });
  ranked.sort((a, b) => b.waiting - a.waiting || b.chain - a.chain || a.candidate.number - b.candidate.number);
  return ranked.map(({ candidate }) => candidate);
}
