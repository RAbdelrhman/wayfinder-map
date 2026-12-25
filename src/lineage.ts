import type { Ticket } from './types.js';

export interface Lineage {
  /** Every ticket on this map the focused one waits on, directly or through others. */
  upstream: Set<number>;
  /** Every ticket on this map that waits on the focused one, directly or through others. */
  downstream: Set<number>;
}

/** The focused ticket's chain in both directions. Blockers not among `tickets` are ignored; cycles stop at the first repeat. */
export function lineage(tickets: readonly Pick<Ticket, 'number' | 'blockedBy'>[], focus: number): Lineage {
  const onMap = new Set(tickets.map((ticket) => ticket.number));
  const blockers = new Map<number, number[]>();
  const dependents = new Map<number, number[]>();
  for (const ticket of tickets) {
    const own = ticket.blockedBy.filter((number) => onMap.has(number));
    blockers.set(ticket.number, own);
    for (const blocker of own) dependents.set(blocker, [...(dependents.get(blocker) ?? []), ticket.number]);
  }

  const walk = (next: Map<number, number[]>): Set<number> => {
    const seen = new Set<number>();
    const stack = [...(next.get(focus) ?? [])];
    for (let number = stack.pop(); number !== undefined; number = stack.pop()) {
      if (number === focus || seen.has(number)) continue;
      seen.add(number);
      stack.push(...(next.get(number) ?? []));
    }
    return seen;
  };

  return { upstream: walk(blockers), downstream: walk(dependents) };
}
