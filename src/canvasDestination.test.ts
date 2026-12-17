import { describe, expect, it, vi } from 'vitest';
import { pinnedCanvasRoute, standaloneCanvasPath } from './canvasDestination.js';
import { standaloneUrl } from './standalone.js';
import { PROTOTYPE_HOST_VERSION } from './prototypes.js';

const revision = 'a'.repeat(40);
const link = { kind: 'prototype', id: 'node', canvas: 'prototypes/removed-board/index.html', revision, page: 'old', item: 'A' } as const;
const destination = { kind: 'prototype', id: 'node', repo: 'o/r', mapNumber: 5, ticketNumber: 11 } as const;

describe('pinned canvas files', () => {
  it('uses the current standalone tile and verifies that the requested revision belongs to the same issue', async () => {
    const issue = { repo: 'o/r', number: 11 };
    const board = { repo: issue.repo, issue: issue.number, board: 'prototypes/11-review/index.html', branch: 'prototype/11-review',
      sha: 'b'.repeat(40), title: 'Review', pages: 1, options: 1, updatedAt: null, poster: null };
    const pinned = { ...link, canvas: board.board, revision: revision.toUpperCase() };
    const read = vi.fn(async (_repo: string, _rev: string, file: string) => Buffer.from(
      file.endsWith('config.js') ? 'window.CANVAS = { ticket: 11 };' : '<html></html>'));
    const route = await standaloneCanvasPath(pinned, issue, [board], read);
    expect(read.mock.calls).toEqual([
      [issue.repo, revision, board.board], [issue.repo, revision, 'prototypes/11-review/config.js'],
    ]);
    expect(route).toBe('/prototypes?' + new URLSearchParams({
      repo: issue.repo, canvas: standaloneUrl(board), canvasRev: revision, canvasPage: 'old', canvasItem: 'A',
    }));
    read.mockClear();
    for (const boards of [[], [board, board], [{ ...board, issue: null }]]) {
      expect(await standaloneCanvasPath(pinned, issue, boards, read)).toBeNull();
    }
    expect(read).not.toHaveBeenCalled();
    const wrongTicket = async (_repo: string, _rev: string, file: string) => Buffer.from(
      file.endsWith('config.js') ? 'window.CANVAS = { ticket: 12 };' : '<html></html>');
    expect(await standaloneCanvasPath(pinned, issue, [board], wrongTicket)).toBeNull();
  });
  it('reads only the requested revision and proves board ownership from its archived config', async () => {
    const read = vi.fn(async (_repo: string, _rev: string, file: string) => Buffer.from(file.endsWith('config.js')
      ? 'window.CANVAS = { ticket: 11, title: "Old board" };' : '<html><body>old revision</body></html>'));
    const route = await pinnedCanvasRoute(link, destination, read);
    expect(read.mock.calls).toEqual([
      ['o/r', revision, link.canvas], ['o/r', revision, 'prototypes/removed-board/config.js'],
    ]);
    expect(route).toMatchObject({ ticket: 11, title: '#11 Old board', page: 'old', variant: 'A' });
    expect(route?.url).toContain(`/prototype%2F11/${revision}/${PROTOTYPE_HOST_VERSION}/${link.canvas}`);
    expect(route?.github).toBe(`https://github.com/o/r/tree/${revision}/${link.canvas}`);
  });
  it('rejects another ticket’s board and incomplete metadata without executing config code', async () => {
    for (const config of ['window.CANVAS = { ticket: 12 };', 'window.CANVAS = {}', 'window.CANVAS = globalThis.stolen = 11']) {
      expect(await pinnedCanvasRoute(link, destination, async (_repo, _rev, file) => Buffer.from(file.endsWith('config.js') ? config : '<html></html>'))).toBeNull();
    }
    await expect(pinnedCanvasRoute(link, destination, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
});
