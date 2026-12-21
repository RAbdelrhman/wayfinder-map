import { describe, expect, it } from 'vitest';
import { matchesCanvasRequest } from './source';

describe('fixed phone canvas destinations', () => {
  it('never substitutes a different saved revision or board for an offline fixed link', () => {
    const saved = { sha: 'a'.repeat(40), board: 'prototypes/replies/index.html' };
    expect(matchesCanvasRequest(saved, { revision: 'b'.repeat(40) })).toBe(false);
    expect(matchesCanvasRequest(saved, { board: 'prototypes/other/index.html' })).toBe(false);
    expect(matchesCanvasRequest(saved, { revision: 'A'.repeat(40), board: saved.board })).toBe(true);
  });
});
