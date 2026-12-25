import { criticalFirst } from '../criticalFirst.js';
import type { PositionedNode } from '../layout.js';
import type { Ticket } from '../types.js';
import * as icons from './icons.js';
import { icon } from './icons.js';

/** Where the map's canvas should look: a box in canvas coordinates, before zoom. */
export interface CanvasBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A running or next ticket and its card. */
export interface WorkCard {
  number: number;
  next: boolean;
  card: PositionedNode;
}

type WorkTicket = Pick<Ticket, 'number' | 'state' | 'blockedBy'>;

/** The strip along the bottom of the canvas that the Key and zoom controls cover. */
export const CONTROLS_HEIGHT = 56;

/** A map's work: its next tickets, the one holding up the most first, then the running (claimed) ones. */
export function workCards(tickets: readonly WorkTicket[], cards: readonly PositionedNode[]): WorkCard[] {
  const byNumber = new Map(cards.map((card) => [card.number, card]));
  const next = criticalFirst(tickets.filter((ticket) => ticket.state === 'frontier'), tickets);
  const running = tickets.filter((ticket) => ticket.state === 'claimed');
  return [...next, ...running].flatMap((ticket) => {
    const card = byNumber.get(ticket.number);
    return card === undefined ? [] : [{ number: ticket.number, next: ticket.state === 'frontier', card }];
  });
}

export function boxAround(cards: readonly PositionedNode[]): CanvasBox {
  return {
    left: Math.min(...cards.map((card) => card.x)),
    top: Math.min(...cards.map((card) => card.y)),
    right: Math.max(...cards.map((card) => card.x + card.width)),
    bottom: Math.max(...cards.map((card) => card.y + card.height)),
  };
}

/**
 * The most work that shows whole at 100% in a `width` by `height` space. Of equal groups, the one with the earliest
 * ticket in `work`'s order wins. A space smaller than a card still gets a group of one.
 */
export function largestWorkGroup(work: readonly WorkCard[], space: { width: number; height: number }): WorkCard[] {
  let best: WorkCard[] = [];
  let bestRank = Infinity;
  const lefts = new Set(work.map(({ card }) => card.x));
  const tops = new Set(work.map(({ card }) => card.y));
  for (const left of lefts) {
    for (const top of tops) {
      const group = work.filter(({ card }) =>
        card.x >= left && card.x + card.width <= left + Math.max(space.width, card.width) &&
        card.y >= top && card.y + card.height <= top + Math.max(space.height, card.height));
      const rank = group[0] === undefined ? Infinity : work.indexOf(group[0]);
      if (group.length > best.length || (group.length === best.length && rank < bestRank)) {
        best = group;
        bestRank = rank;
      }
    }
  }
  return best;
}

/** The zoom, never above 100%, that shows all of `box` in a `width` by `height` space. */
export function fitZoom(box: CanvasBox, space: { width: number; height: number }): number {
  const zoom = Math.min(1, space.width / (box.right - box.left), space.height / (box.bottom - box.top));
  return Math.max(0.01, Math.floor(zoom * 100) / 100);
}

export const WORK_SIDES = ['left', 'up', 'down', 'right'] as const;
export type WorkSide = (typeof WORK_SIDES)[number];

/** Work whose card is mostly outside `view`, by the way to it. A card off to a side counts there, not above or below. */
export function workOffScreen(work: readonly WorkCard[], view: CanvasBox): Record<WorkSide, WorkCard[]> {
  const off: Record<WorkSide, WorkCard[]> = { left: [], up: [], down: [], right: [] };
  for (const item of work) {
    const x = item.card.x + item.card.width / 2;
    const y = item.card.y + item.card.height / 2;
    if (x < view.left) off.left.push(item);
    else if (x > view.right) off.right.push(item);
    else if (y < view.top) off.up.push(item);
    else if (y > view.bottom) off.down.push(item);
  }
  return off;
}

const SIDE_WORDS: Record<WorkSide, string> = { left: 'to the left', up: 'above', down: 'below', right: 'to the right' };

/** The small buttons that point to work off screen, such as "2 more next". */
export function workPointersHtml(off: Record<WorkSide, readonly WorkCard[]>): string {
  return WORK_SIDES.filter((side) => off[side].length > 0).map((side) => {
    const words = `${String(off[side].length)} more ${off[side].every((item) => item.next) ? 'next' : 'running or next'}`;
    const label = `<span>${words}<span class="sr-only">, ${SIDE_WORDS[side]}</span></span>`;
    const arrow = icon(icons.ARROW);
    return `<button type="button" class="floatbox work-pointer is-${side}" data-work-side="${side}">${side === 'left' ? arrow + label : label + arrow}</button>`;
  }).join('');
}
