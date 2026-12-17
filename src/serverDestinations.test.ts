import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Config } from './config.js';
import { branchesByMap } from './github.js';
import { HandOffStore } from './handOffTracking.js';
import { prototypeFileUrl, prototypeTicketNumber } from './prototypes.js';
import { startServer } from './server.js';
import type { ServerT3 } from './server.js';
import type { MapSettlement, MapSnapshot, Prototype, Ticket, WayfinderMap } from './types.js';

/** What GitHub holds right now. Tests change it between the cached read and the link. */
const github: { maps: WayfinderMap[]; refs: string[]; down: boolean } = { maps: [], refs: [], down: false };
const SHA = 'c'.repeat(40);
const BOARD = 'prototypes/canvas/index.html';

const fetchMapDetails = vi.fn(async (_options: unknown, unread: readonly WayfinderMap[]) => ({
  maps: unread.map((candidate) => {
    const live = github.maps.find((map) => map.number === candidate.number) ?? candidate;
    return { ...candidate, tickets: live.tickets, outside: live.outside, ticketsLoaded: true };
  }),
  warnings: [],
}));
const fetchPrototypes = vi.fn(async (repo: string, map: WayfinderMap): Promise<Prototype[]> =>
  branchesByMap(github.refs, [map]).flatMap(({ branches }) => branches.map((branch) => ({
    branch,
    sha: SHA,
    ticketNumber: prototypeTicketNumber(branch)!,
    mapNumber: map.number,
    url: `https://github.com/${repo}/tree/${branch}`,
    updatedAt: null,
    files: [BOARD],
    openable: [BOARD],
    canvases: [BOARD],
    preview: BOARD,
    verdict: null,
  }))));

vi.mock('./github.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./github.js')>(),
  fetchPrototypes: (repo: string, map: WayfinderMap) => fetchPrototypes(repo, map),
  fetchMaps: async () => ({ maps: [], warnings: [] }),
  haveMapTicketsChanged: async () => false,
  haveFinishedMapsChanged: async () => false,
  fetchMapDetails: (options: unknown, unread: readonly WayfinderMap[]) => fetchMapDetails(options, unread),
  gh: async () => '',
}));

const config: Config = { repo: null, cwd: process.cwd(), port: 0, host: '127.0.0.1', mapLabel: 'wayfinder:map', typePrefix: 'wayfinder:', promptFile: null, open: false };
const t3: ServerT3 = {
  models: async () => ({ providers: [] }),
  projects: async () => [],
  steps: () => ({ startThread: async () => ({ threadId: 'thread', prompt: 'prompt' }), openApp: async () => undefined, copy: async () => undefined }),
};

function ticket(number: number, open: boolean, type: Ticket['type'] = 'task'): Ticket {
  return { number, title: `#${String(number)}`, url: '', body: '', type, labels: [], open, assignee: null, blockedBy: [], openBlockers: [], state: open ? 'frontier' : 'done', updatedAt: null };
}

function map(tickets: Ticket[], settled: MapSettlement | null, ticketsLoaded = true): WayfinderMap {
  return {
    number: 205, title: 'Map 205', url: 'https://github.com/octo/one/issues/205', body: '', open: settled?.reason !== 'closed', author: 'octo', visibility: 'private',
    sections: { destination: '', fog: '', decisions: '', notes: '', outOfScope: '' },
    tickets, outside: [], criticalPath: { tickets: [], remaining: 0 }, stalled: [], pullRequests: [], settled, ticketsLoaded,
  };
}

const since = '2026-12-01T00:00:00.000Z';
const finished: MapSettlement = { reason: 'finished', since };
const done = [ticket(300, false), ticket(391, false)];
const withNew = [...done.slice(0, 1), ticket(391, true), ticket(392, true, 'prototype')];

const mapNode = { __typename: 'Issue', id: 'map-node', number: 205, body: '', author: { login: 'octo' }, repository: { nameWithOwner: 'octo/one' }, labels: { nodes: [{ name: 'wayfinder:map' }], pageInfo: { hasNextPage: false } } };
const ticketNode = (number: number) => ({ ...mapNode, id: `ticket-${String(number)}`, number, labels: { nodes: [{ name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: false } }, parent: mapNode });

/** The map list leaves an archived map's tickets unread, as `fetchMaps` does. */
const fetcher = vi.fn(async () => {
  if (github.down) throw new Error('GitHub unavailable');
  return { maps: github.maps.map((candidate) => (candidate.ticketsLoaded ? { ...candidate } : { ...candidate, tickets: [] })), warnings: [] };
});

async function serve(): Promise<Awaited<ReturnType<typeof startServer>>> {
  return startServer({
    config, repo: null, template: 'prompt', workspaceRoot: null, t3,
    handOffStore: new HandOffStore(),
    mapWatchStore: { load: async () => null, save: async () => undefined },
    fetcher,
    homeLoader: async () => { throw new Error('not used'); },
    lookupObjectNode: async (id) => (id === 'map-node' ? mapNode : ticketNode(Number(id.replace('ticket-', '')))),
    following: { login: async () => 'octo', store: { follows: async () => [], set: async () => [] } },
  });
}

const close = (running: Awaited<ReturnType<typeof startServer>>): Promise<void> => new Promise((resolve) => running.server.close(() => resolve()));
const openCanvas = (running: Awaited<ReturnType<typeof startServer>>, number: number): Promise<Response> =>
  fetch(`${running.url}/open/prototype/ticket-${String(number)}?${new URLSearchParams({ canvas: BOARD })}`, { redirect: 'manual' });
const mapOf = async (running: Awaited<ReturnType<typeof startServer>>): Promise<WayfinderMap> =>
  ((await (await fetch(`${running.url}/api/repos/octo/one/snapshot?map=205`)).json()) as MapSnapshot).maps.find((candidate) => candidate.number === 205)!;
const canvasTarget = (number: number, branch: string): string =>
  `/repos/octo/one/maps/205?${new URLSearchParams({ ticket: String(number), canvas: prototypeFileUrl('octo/one', branch, BOARD, SHA) })}`;

afterEach(() => {
  github.down = false;
  fetcher.mockClear();
  fetchMapDetails.mockClear();
  fetchPrototypes.mockClear();
});

describe('a destination link onto a map the cache has out of date', () => {
  it('(a) re-reads a map cached as finished, tickets unread, and opens it active on the new prototype', async () => {
    github.maps = [map(done, finished, false)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      github.maps = [map(withNew, null)];
      const response = await openCanvas(running, 392);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
      const opened = await mapOf(running);
      expect(opened.settled).toBeNull();
      expect(opened.tickets.map((candidate) => candidate.number)).toContain(392);
    } finally { await close(running); }
  });

  it('(b) re-reads a finished map whose cached tickets lack the new one', async () => {
    github.maps = [map(done, finished)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      expect((await mapOf(running)).tickets.map((candidate) => candidate.number)).toEqual([300, 391]);
      github.maps = [map(withNew, null)];
      const response = await openCanvas(running, 392);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
      const opened = await mapOf(running);
      expect(opened.settled).toBeNull();
      expect(opened.tickets.map((candidate) => candidate.number)).toContain(392);
    } finally { await close(running); }
  });

  it('(b) re-reads an active map whose cached tickets lack the linked ticket', async () => {
    github.maps = [map(done.map((candidate) => ({ ...candidate, open: true, state: 'frontier' as const })), null)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await mapOf(running);
      github.maps = [map(withNew, null)];
      const ticketLink = await fetch(`${running.url}/open/ticket/ticket-392`, { redirect: 'manual' });
      expect(ticketLink.headers.get('location')).toBe('/repos/octo/one/maps/205?ticket=392');
      expect((await mapOf(running)).tickets.map((candidate) => candidate.number)).toContain(392);
      expect((await openCanvas(running, 392)).headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
    } finally { await close(running); }
  });

  it('opens an ordinary link from a cache that is already right without reading GitHub again', async () => {
    github.maps = [map(withNew, null)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await mapOf(running);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect((await fetch(`${running.url}/open/ticket/ticket-392`, { redirect: 'manual' })).status).toBe(302);
      expect((await openCanvas(running, 392)).status).toBe(302);
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { await close(running); }
  });

  it('keeps the last known map when the re-read fails', async () => {
    github.maps = [map(withNew, finished)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await mapOf(running);
      github.down = true;
      const response = await openCanvas(running, 392);
      expect(response.status).toBe(302);
      expect((await mapOf(running)).settled).toEqual(finished);
    } finally { await close(running); }
  });
});

describe('a canvas link onto a map that really is archived', () => {
  it.each([
    ['manual', { reason: 'manual', since } as MapSettlement],
    ['closed', { reason: 'closed', since } as MapSettlement],
  ])('(c) opens the canvas on a %s map and keeps it archived', async (_name, settled) => {
    github.maps = [map([ticket(300, false), ticket(11, false, 'prototype')], settled, false)];
    github.refs = ['refs/heads/prototype/11-old'];
    const running = await serve();
    try {
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      const response = await openCanvas(running, 11);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(canvasTarget(11, 'prototype/11-old'));
      expect((await mapOf(running)).settled).toEqual(settled);
      // A hand-made archive is this computer's choice: GitHub cannot undo it, so there is nothing to re-read.
      if (settled.reason === 'manual') expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { await close(running); }
  });
});
