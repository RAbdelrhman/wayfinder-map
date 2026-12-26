import { describe, expect, it } from 'vitest';
import { ticketStateOf } from '../shared';
import type { Ticket } from '../shared';
import { nextFirst } from './nextFirst';

const ticket = (number: number, openBlockers: number[] = [], more: Partial<Ticket> = {}): Ticket => {
  const { open = true, assignee = null } = more;
  return {
    number, title: `T${number}`, body: '', url: '', labels: [], type: 'task', updatedAt: null,
    blockedBy: openBlockers, openBlockers, ...more, open, assignee, state: ticketStateOf(open, openBlockers, assignee),
  };
};
const numbers = (tickets: Ticket[]) => tickets.map(({ number }) => number);

describe('nextFirst', () => {
  it('groups by what can be done, with the most held-up work and the soonest wait first', () => {
    const groups = nextFirst([
      ticket(1, [], { open: false }), ticket(2, [], { assignee: 'me' }),
      ticket(3), ticket(4), ticket(5, [4, 6]), ticket(6, [4]), ticket(7, [2]),
    ]);
    expect(numbers(groups.start)).toEqual([4, 3]);
    expect(numbers(groups.moving)).toEqual([2]);
    expect(numbers(groups.waiting)).toEqual([6, 7, 5]);
    expect(numbers(groups.done)).toEqual([1]);
    expect(groups.calm).toBeNull();
  });

  it('puts tickets that wait on each other last and still finishes', () => {
    expect(numbers(nextFirst([ticket(1, [2]), ticket(2, [1]), ticket(3, [2]), ticket(9, [99])]).waiting)).toEqual([9, 1, 2, 3]);
  });

  const claimed = (n: number) => ticket(n, [], { assignee: 'me' });
  it.each<[string, Ticket[], string | null]>([
    ['the ticket freed soonest', [claimed(1), claimed(2), ticket(3, [1, 2]), ticket(4, [2]), ticket(5, [4])], '#4 is next once #2 closes.'],
    ['every blocker of it', [claimed(1), claimed(2), claimed(3), ticket(4, [1, 2, 3])], '#4 is next once #1, #2 and #3 close.'],
    ['a blocker that is not on the map', [ticket(4, [80])], '#4 is next once #80 closes.'],
    ['only claimed tickets', [claimed(1), ticket(2, [], { open: false })], 'Every open ticket is already claimed.'],
    ['a finished map', [ticket(2, [], { open: false })], 'Every ticket on this map is done.'],
    ['a circle', [ticket(1, [2]), ticket(2, [1])], 'The waiting tickets wait on each other. Remove one of those links on GitHub to free one.'],
    ['a freed ticket someone holds', [claimed(1), ticket(2, [1], { assignee: 'me' })], 'Every open ticket is claimed or waiting. Closing a claimed one can free the next.'],
    ['an empty map', [], null],
  ])('with nothing to start, names %s', (_name, tickets, calm) => {
    expect(nextFirst(tickets).calm).toBe(calm);
  });

  it.each([
    [[ticket(2, [], { open: false })], 'Some tickets on this map couldn’t be loaded. Every other one is done.'],
    [[claimed(1)], 'Some tickets on this map couldn’t be loaded. Every other open one is already claimed.'],
  ])('does not speak for tickets that did not load', (tickets, calm) => {
    expect(nextFirst(tickets, true).calm).toBe(calm);
  });
});
