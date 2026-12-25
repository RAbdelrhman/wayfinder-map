import type { Lineage } from '../lineage.js';
import type { Ticket, TicketState, TicketType } from '../types.js';

export { lineage } from '../lineage.js';
export type { Lineage } from '../lineage.js';

/** What the filter chips narrow the map to: a state, a type, or the tickets with no type label. */
export type TicketFilter = TicketState | TicketType | 'untyped' | 'in-t3';

export function matchesFilter(ticket: Ticket, filter: TicketFilter | null, inT3Tickets: ReadonlySet<number> = new Set()): boolean {
  if (filter === null) return true;
  if (filter === 'in-t3') return inT3Tickets.has(ticket.number);
  return ticket.state === filter || (ticket.type ?? 'untyped') === filter;
}

/** The jump box: a number (with or without `#`) matches by prefix, anything else by title. */
export function matchesQuery(ticket: Ticket, query: string): boolean {
  const needle = query.trim().toLowerCase().replace(/^#/, '');
  if (needle.length === 0) return true;
  if (/^\d+$/.test(needle)) return String(ticket.number).startsWith(needle);
  return ticket.title.toLowerCase().includes(needle);
}

/** Whether a blocker edge lies on the focused ticket's chain, upstream or downstream. */
export function onLineage(edge: { from: number; to: number }, focus: number, chain: Lineage): boolean {
  const up = chain.upstream.has(edge.from) && (edge.to === focus || chain.upstream.has(edge.to));
  const down = chain.downstream.has(edge.to) && (edge.from === focus || chain.downstream.has(edge.from));
  return up || down;
}

/** How long ago the snapshot was read from GitHub, coarse enough not to tick every second. */
export function syncedLabel(ageMs: number): string {
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${String(minutes)}m ago`;
  return `Synced ${String(Math.floor(minutes / 60))}h ago`;
}
