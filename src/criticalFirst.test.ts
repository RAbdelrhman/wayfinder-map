import { describe, expect, it } from 'vitest';

import { criticalFirst } from './criticalFirst.js';
import type { RankedTicket } from './criticalFirst.js';

const next = (number: number): RankedTicket => ({ number, state: 'frontier', blockedBy: [] });
const blocked = (number: number, blockedBy: number[]): RankedTicket => ({ number, state: 'blocked', blockedBy });
const done = (number: number, blockedBy: number[] = []): RankedTicket => ({ number, state: 'done', blockedBy });

const order = (tickets: RankedTicket[]): number[] => criticalFirst(tickets.filter((ticket) => ticket.state === 'frontier'), tickets).map((ticket) => ticket.number);

describe('criticalFirst', () => {
  it('puts the ticket the most tickets wait on first', () => {
    expect(order([next(1), next(2), next(3), blocked(4, [3]), blocked(5, [3]), blocked(6, [2])])).toEqual([3, 2, 1]);
  });

  it('counts tickets that wait through others, once each', () => {
    // #2 has one direct dependent but three in all; #1 has two. #6 is reached twice.
    expect(order([next(1), blocked(3, [1]), blocked(4, [1]), next(2), blocked(5, [2]), blocked(6, [2, 5]), blocked(7, [6])])).toEqual([2, 1]);
  });

  it('breaks a tie by the longer chain, then by number, whatever order the map lists them in', () => {
    // #1, #2 and #3 each hold up two tickets; only #3 holds them up one after the other.
    const tickets = [next(2), blocked(6, [2]), blocked(7, [2]), next(3), blocked(8, [3]), blocked(9, [8]), next(1), blocked(4, [1]), blocked(5, [1])];
    expect(order(tickets)).toEqual([3, 1, 2]);
    expect(order([...tickets].reverse())).toEqual([3, 1, 2]);
  });

  it('counts no closed ticket, nor what waited on one', () => {
    expect(order([next(1), done(3, [1]), done(4, [1]), next(5), next(2), blocked(6, [2]), { ...next(7), blockedBy: [3] }])).toEqual([2, 1, 5, 7]);
  });

  it('ignores blockers that are not on the map', () => {
    expect(order([next(1), next(2), blocked(3, [2, 99])])).toEqual([2, 1]);
    expect(criticalFirst([{ number: 99 }, next(2)], [next(2), blocked(3, [2, 99])]).map((ticket) => ticket.number)).toEqual([2, 99]);
  });

  it('ends on a cycle and counts each ticket in it once', () => {
    // #2 holds up #4 and #5, which wait on each other; #1 holds up three.
    expect(order([next(2), blocked(4, [2, 5]), blocked(5, [4]), next(1), blocked(6, [1]), blocked(7, [1]), blocked(8, [1])])).toEqual([1, 2]);
    expect(criticalFirst([blocked(1, [2]), blocked(2, [1])], [blocked(1, [2]), blocked(2, [1])]).map((ticket) => ticket.number)).toEqual([1, 2]);
  });
});
