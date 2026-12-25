import { describe, expect, it } from 'vitest';

import { layoutTickets } from '../layout.js';
import type { TicketState } from '../types.js';
import { boxAround, fitZoom, largestWorkGroup, workCards, workOffScreen, workPointersHtml } from './workView.js';

const ticket = (number: number, state: TicketState, blockedBy: number[] = []) => ({ number, state, blockedBy });
type TestTicket = ReturnType<typeof ticket>;
const work = (tickets: TestTicket[]) => workCards(tickets, layoutTickets(tickets).nodes);
const numbers = (cards: readonly { number: number }[]) => cards.map((card) => card.number);

/** One chain, so each ticket is one column (304 px) right of the one before. */
const chain = (states: TicketState[]) => states.map((state, index) => ticket(index + 1, state, index === 0 ? [] : [index]));

describe('workCards', () => {
  it('lists next tickets critical first, then running ones, and leaves out done and blocked', () => {
    const tickets = [ticket(1, 'claimed'), ticket(2, 'frontier'), ticket(3, 'frontier'), ticket(4, 'blocked', [3]), ticket(5, 'done')];
    expect(numbers(work(tickets))).toEqual([3, 2, 1]);
  });

  it('is empty on a finished map', () => {
    expect(work(chain(['done', 'done']))).toEqual([]);
  });
});

describe('largestWorkGroup', () => {
  it('takes the most work that fits side by side', () => {
    const cards = work(chain(['frontier', 'done', 'done', 'done', 'claimed', 'frontier']));
    expect(numbers(largestWorkGroup(cards, { width: 800, height: 600 })).sort()).toEqual([5, 6]);
    expect(largestWorkGroup(cards, { width: 1800, height: 600 })).toHaveLength(3);
  });

  it('counts only cards that fit the height too', () => {
    const cards = work([1, 2, 3, 4, 5, 6].map((number) => ticket(number, 'frontier')));
    expect(largestWorkGroup(cards, { width: 800, height: 720 })).toHaveLength(6);
    expect(largestWorkGroup(cards, { width: 800, height: 230 })).toHaveLength(2);
  });

  it('breaks a tie toward the next ticket holding up the most work', () => {
    const tickets = [ticket(1, 'frontier'), ticket(2, 'done'), ticket(3, 'done', [2]), ticket(4, 'done', [3]), ticket(5, 'frontier', [4]), ticket(6, 'blocked', [5])];
    expect(numbers(largestWorkGroup(work(tickets), { width: 400, height: 600 }))).toEqual([5]);
  });

  it('still picks one ticket when the space is smaller than a card, and none without work', () => {
    expect(largestWorkGroup(work(chain(['frontier', 'claimed'])), { width: 100, height: 40 })).toHaveLength(1);
    expect(largestWorkGroup([], { width: 800, height: 600 })).toEqual([]);
  });
});

describe('fitZoom', () => {
  it('shows a whole map of over 90 tickets, and never zooms in', () => {
    const cards = layoutTickets(Array.from({ length: 96 }, (_, index) => ticket(index + 1, 'done', index < 4 ? [] : [index - 3]))).nodes;
    const box = boxAround(cards);
    const zoom = fitZoom(box, { width: 900, height: 600 });
    expect((box.right - box.left) * zoom).toBeLessThanOrEqual(900);
    expect(zoom).toBeGreaterThan(0.1);
    expect(fitZoom({ left: 0, top: 0, right: 200, bottom: 100 }, { width: 900, height: 600 })).toBe(1);
  });
});

describe('work off screen', () => {
  const cards = work([ticket(1, 'claimed'), ticket(2, 'frontier'), ticket(3, 'done'), ticket(4, 'frontier', [3]), ticket(5, 'frontier', [3])]);

  it('sorts it by the way to go, and leaves out what is mostly visible', () => {
    const off = workOffScreen(cards, { left: 0, top: 0, right: 300, bottom: 160 });
    expect(numbers(off.right).sort()).toEqual([4, 5]);
    expect(numbers(off.down)).toEqual([2]);
    expect([...off.left, ...off.up]).toEqual([]);
  });

  it('says next only when all of it is next, and names the direction for screen readers', () => {
    const [running, next] = [cards.filter((card) => !card.next), cards.filter((card) => card.next)];
    const html = workPointersHtml({ left: [...running, ...next], up: [], down: [], right: next.slice(0, 2) });
    expect(html).toContain('4 more running or next<span class="sr-only">, to the left</span>');
    expect(html).toContain('2 more next<span class="sr-only">, to the right</span>');
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(workPointersHtml({ left: [], up: [], down: [], right: [] })).toBe('');
  });
});
