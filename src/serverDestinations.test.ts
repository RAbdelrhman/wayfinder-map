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

/** Reads that wait until the test lets them finish. Each read takes the next hold queued for its kind. */
const holds: { listing: Promise<void>[]; details: Promise<void>[] } = { listing: [], details: [] };
function hold(kind: keyof typeof holds): () => void {
  let release = (): void => undefined;
  holds[kind].push(new Promise<void>((resolve) => { release = resolve; }));
  return release;
}

/** Reads GitHub as it is when the read starts, then waits for its hold. */
const fetchMapDetails = vi.fn(async (_options: unknown, unread: readonly WayfinderMap[]) => {
  const maps = unread.map((candidate) => {
    const live = github.maps.find((map) => map.number === candidate.number) ?? candidate;
    return { ...candidate, tickets: live.tickets, outside: live.outside, ticketsLoaded: true };
  });
  await holds.details.shift();
  return { maps, warnings: [] };
});
const fetchPrototypes = vi.fn(async (repo: string, map: WayfinderMap): Promise<Prototype[]> => {
  if (github.down) throw new Error('GitHub unavailable');
  return prototypesOn(repo, map);
});
const prototypesOn = (repo: string, map: WayfinderMap): Prototype[] =>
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
  })));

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

/** The map list leaves an archived map's tickets unread, as `fetchMaps` does. It reads GitHub as it is when it starts. */
const fetcher = vi.fn(async () => {
  const down = github.down;
  const maps = github.maps.map((candidate) => (candidate.ticketsLoaded ? { ...candidate } : { ...candidate, tickets: [] }));
  await holds.listing.shift();
  if (down) throw new Error('GitHub unavailable');
  return { maps, warnings: [] };
});

async function serve(extra: Partial<Parameters<typeof startServer>[0]> = {}): Promise<Awaited<ReturnType<typeof startServer>>> {
  return startServer({
    ...extra,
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

const settledWithin = async <T>(promise: Promise<T>, ms: number): Promise<T | 'pending'> =>
  Promise.race([promise, new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms))]);

afterEach(() => {
  github.down = false;
  holds.listing = [];
  holds.details = [];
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

  it('keeps the last known map and canvas when GitHub is down', async () => {
    github.maps = [map(withNew, finished)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await mapOf(running);
      expect((await openCanvas(running, 392)).status).toBe(302);
      github.down = true;
      const response = await openCanvas(running, 392);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
      expect((await mapOf(running)).settled).toEqual(finished);
    } finally { await close(running); }
  });

  it('waits for a read started after the link instead of joining an older one', async () => {
    github.maps = [map(done, finished)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await mapOf(running);
      const release = hold('listing');
      const older = fetch(`${running.url}/api/repos/octo/one/snapshot?refresh=1`);
      await vi.waitFor(() => { expect(fetcher).toHaveBeenCalledTimes(2); });
      github.maps = [map(withNew, null)];
      const response = openCanvas(running, 392);
      // Let the link reach the re-read while the older read is still out.
      await new Promise((resolve) => setTimeout(resolve, 50));
      release();
      await older;
      expect((await response).headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
      expect((await mapOf(running)).settled).toBeNull();
    } finally { await close(running); }
  });

  it('waits for the first live read rather than answering from a saved snapshot', async () => {
    github.maps = [map(withNew, null)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const saved: MapSnapshot = { repo: 'octo/one', fetchedAt: since, maps: [map(withNew, null)], hiddenMaps: 0, publicMaps: [], warnings: [] };
    const running = await serve({ snapshotCache: { persistence: { load: async () => structuredClone(saved), save: async () => undefined }, identity: async () => 'github.com/octo' } });
    try {
      const release = hold('listing');
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      await vi.waitFor(() => { expect(fetcher).toHaveBeenCalledTimes(1); });
      const response = openCanvas(running, 392);
      expect(await settledWithin(response, 200)).toBe('pending');
      release();
      expect((await response).headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
    } finally { await close(running); }
  });

  it('does not let a ticket read from before the re-read fill the re-read map', async () => {
    const closed: MapSettlement = { reason: 'closed', since };
    github.maps = [map([ticket(300, false)], closed, false)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve();
    try {
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      const releaseOlder = hold('details');
      const releaseLink = hold('details');
      const page = fetch(`${running.url}/api/repos/octo/one/snapshot?map=205`);
      await vi.waitFor(() => { expect(fetchMapDetails).toHaveBeenCalledTimes(1); });
      github.maps = [map([ticket(300, false), ticket(392, true, 'prototype')], closed, false)];
      const response = openCanvas(running, 392);
      await vi.waitFor(() => { expect(fetchMapDetails).toHaveBeenCalledTimes(2); });
      releaseOlder();
      await page;
      releaseLink();
      expect((await response).headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
    } finally { await close(running); }
  });

  it('opens from the cached map when the re-read does not answer in time', async () => {
    github.maps = [map(withNew, finished)];
    github.refs = ['refs/heads/prototype/392-new-canvas'];
    const running = await serve({ destinationReadMs: 100 });
    try {
      await mapOf(running);
      const stuck = hold('listing');
      const response = await settledWithin(openCanvas(running, 392), 2_000);
      stuck();
      expect(response).not.toBe('pending');
      expect((response as Response).headers.get('location')).toBe(canvasTarget(392, 'prototype/392-new-canvas'));
      expect((await mapOf(running)).settled).toEqual(finished);
    } finally { await close(running); }
  });
});

describe('a link onto a map archived by hand', () => {
  it('re-reads once for a ticket the map does not have, not on every open', async () => {
    const manual: MapSettlement = { reason: 'manual', since };
    github.maps = [map(done, manual)];
    const running = await serve();
    try {
      await mapOf(running);
      expect(fetcher).toHaveBeenCalledTimes(1);
      for (let open = 0; open < 3; open += 1) {
        expect((await fetch(`${running.url}/open/ticket/ticket-392`, { redirect: 'manual' })).headers.get('location')).toBe('/repos/octo/one/maps/205?ticket=392');
      }
      expect(fetcher).toHaveBeenCalledTimes(2);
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
