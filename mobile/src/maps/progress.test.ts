import { describe, expect, it } from 'vitest';
import { progressCounts } from './progress';

describe('progress counts', () => {
  it('leaves unfinished tickets neutral when their details are unknown', () => {
    expect(progressCounts(undefined, 3, 10)).toEqual({
      counts: [{ state: 'done', count: 3 }],
      remaining: 7,
    });
    expect(progressCounts(undefined, 4, 4).remaining).toBe(0);
    expect(progressCounts(undefined, 5, 4).remaining).toBe(0);
  });

  it('counts each state from the tickets when they are known', () => {
    const tickets = (['done', 'blocked', 'frontier', 'blocked'] as const).map(
      (state) => ({ state }),
    );
    expect(progressCounts(tickets, 1, 4)).toEqual({
      counts: [
        { state: 'done', count: 1 },
        { state: 'claimed', count: 0 },
        { state: 'frontier', count: 1 },
        { state: 'blocked', count: 2 },
      ],
      remaining: 0,
    });
  });
});
