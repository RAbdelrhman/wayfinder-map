import { afterEach, describe, expect, it, vi } from 'vitest';
import { get as httpGet } from 'node:http';
import type { Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Config } from './config.js';
import { PROTOTYPE_HOST_VERSION, prototypeFileUrl } from './prototypes.js';
import type { HomeState } from './home.js';
import { DEFAULT_PROGRESS_SETTINGS, ProgressError } from './progress.js';
import type { ProgressState } from './progress.js';
import { DEFAULT_TEMPLATE, startServer as startRealServer } from './server.js';
import type { ServerT3 } from './server.js';
import type { RepositoryFetcher } from './repositoryStore.js';
import { WorkspaceResolver } from './workspaces.js';
import type { WorkspaceDependencies } from './workspaces.js';
import { RepositoryCloneError } from './clone.js';
import type { MapSnapshot, Ticket, WayfinderMap } from './types.js';
import { HandOffStore, HandOffTracker } from './handOffTracking.js';
import { PhonePairingStore } from './phonePairing.js';
import { MapWatcher } from './mapWatcher.js';
import type { MapRead } from './mapWatcher.js';
import { memoryNotificationSettings } from './notifications.js';
import { memoryAutoMapStore } from './autoMapStore.js';
import { SettleStore } from './settling.js';
import type { SettleAccount } from './settling.js';

const externalProcess = vi.hoisted(() => vi.fn(() => { throw new Error('Server route tests must fake external processes.'); }));
vi.mock('node:child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile: externalProcess,
  execFileSync: externalProcess,
  exec: externalProcess,
  execSync: externalProcess,
  spawn: externalProcess,
  spawnSync: externalProcess,
}));
afterEach(() => {
  const calls = externalProcess.mock.calls.map((call) => (call as unknown[]).slice(0, 2));
  externalProcess.mockClear();
  expect(calls, 'No child process may escape the server fixture').toEqual([]);
});

vi.mock('./handOffTracking.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./handOffTracking.js')>();
  return {
    ...actual,
    HandOffTracker: class extends actual.HandOffTracker {
      constructor(...[store, client, options]: ConstructorParameters<typeof actual.HandOffTracker>) {
        super(store, client, {
          lookupPullRequests: async () => [],
          lookupPullRequestState: async () => null,
          lookupTicketClosed: async () => null,
          ...options,
        });
      }
    },
  };
});

vi.mock('./clipboard.js', () => ({ copyToClipboard: vi.fn(async () => undefined) }));

it('blocks and records synchronous subprocess attempts before they can run', () => {
  expect(() => execFileSync('gh', ['--version'])).toThrow('Server route tests must fake external processes.');
  expect(externalProcess.mock.calls).toEqual([['gh', ['--version']]]);
  // This test deliberately exercises the boundary; route tests must still leave it untouched.
  externalProcess.mockClear();
});

const config: Config = {
  repo: null,
  cwd: process.cwd(),
  port: 0,
  host: '127.0.0.1',
  mapLabel: 'wayfinder:map',
  typePrefix: 'wayfinder:',
  promptFile: null,
  open: false,
};

const t3: ServerT3 = {
  detect: async () => ({ origin: 'http://127.0.0.1:3773', pid: null, stateDir: '' }),
  models: async () => ({ providers: [] }),
  projects: async () => [],
  steps: () => ({
    startThread: async () => ({ threadId: 'thread', prompt: 'prompt' }),
    openApp: async () => undefined,
    copy: async () => undefined,
  }),
};

const home: HomeState = {
  version: '0.0.0-dev',
  account: {
    status: 'ready',
    host: 'github.com',
    login: 'octo',
    accounts: ['octo'],
    missingScopes: [],
    tokenSource: 'keyring',
    message: null,
  },
  repositories: ['octo/one'],
  skippedOrganizations: [],
  warning: null,
};

async function closeServer(server: Server): Promise<void> {
  const closed = new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  // Fetch pools keep-alive sockets, including responses whose bodies a status-only assertion leaves unread.
  server.closeAllConnections();
  await closed;
}

/** Route tests use real HTTP, but never the account, GitHub, or disk-backed watch state. */
function startServer(options: Parameters<typeof startRealServer>[0]) {
  return startRealServer({
    fetcher: async () => ({ maps: [], warnings: [] }),
    homeLoader: async () => home,
    repoLister: async () => home.repositories,
    autoMapStore: memoryAutoMapStore(),
    accountReader: async () => home.account,
    changeChecker: async () => false,
    mapWatcher: new MapWatcher({
      readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }),
      readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }),
    }),
    handOffStore: new HandOffStore({ filePath: null }),
    ...options,
  });
}
const sampleTicket: Ticket = {
  number: 11,
  title: 'Retire API agents',
  url: 'https://github.com/octo/one/issues/11',
  body: 'Body text here',
  type: 'task',
  labels: ['wayfinder:task'],
  open: true,
  assignee: null,
  blockedBy: [],
  openBlockers: [],
  state: 'frontier',
  updatedAt: null,
};

const sampleMap: WayfinderMap = {
  number: 5,
  title: 'Roadmap v1',
  url: 'https://github.com/octo/one/issues/5',
  body: '## Destination\nLaunch product',
  open: true,
  author: 'octocat',
  visibility: 'private',
  sections: {
    destination: 'Launch product',
    notes: '',
    decisions: '',
    fog: '',
    outOfScope: '',
  },
  tickets: [sampleTicket],
  outside: [],
  criticalPath: { tickets: [], remaining: 0 },
  stalled: [],
  pullRequests: [],
  settled: null,
  ticketsLoaded: true,
};

describe('repository-scoped server', () => {
  it.each([false, true])('starts once, watches its exact session and revokes (tracker unavailable: %s)', async unavailable => {
    const directory = await mkdtemp(join(tmpdir(), 'wf-phone-server-'));
    const phonePairingStore = new PhonePairingStore(join(directory, 'phones.json'));
    let state: Ticket['state'] = 'frontier';
    let offered = true;
    const started = vi.fn(async () => ({ threadId: 'phone-thread', prompt: 'prompt' }));
    const read = vi.fn(async () => ({ thread: { id: 'phone-thread', messages: [{ text: 'Completed' }], status: 'completed' } }));
    const copy = vi.fn(async () => undefined);
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null,
      phonePairingStore, phoneConnectionOptions: { address: async () => '127.0.0.1', port: 0 },
      fetcher: async () => ({ maps: [{ ...sampleMap, tickets: [{ ...sampleTicket, state }] }], warnings: [] }),
      workspaces: new WorkspaceResolver({ knownProjects: async () => ['/fixture'], verify: async path => path, readRemembered: async () => ({}), writeRemembered: async () => undefined }),
      t3: { ...t3, models: async () => ({ providers: offered ? [{ instanceId: 'codex', name: 'Codex', ready: true, models: [{ slug: 'exact', name: 'Exact', isDefault: true, effort: null }] }] : [] }),
        steps: () => ({ startThread: started, openApp: copy, copy }), readPhoneThread: read },
    });
    try {
      const codeResponse = await fetch(running.url + '/api/phones/code', { method: 'POST' });
      expect(codeResponse.status).toBe(200);
      const code = await codeResponse.json() as { code: string; address: string; qr: string };
      expect(code.qr).toMatch(/^data:image\/svg\+xml;base64,/);
      const paired = await (await fetch(code.address + '/v1/pair', { method: 'POST', body: JSON.stringify({ code: code.code, name: 'Phone', model: 'Android' }) })).json() as { token: string; phone: { id: string } };
      const headers = { authorization: `Bearer ${paired.token}` };
      const input = { requestId: 'stable', repo: 'octo/one', map: 5, ticket: 11, model: { instanceId: 'codex', model: 'exact' } };
      const start = () => fetch(code.address + '/v1/start', { method: 'POST', headers, body: JSON.stringify(input) });
      if (unavailable) {
        vi.spyOn(HandOffTracker.prototype, 'record').mockRejectedValue(new Error('Tracking store unavailable'));
        vi.spyOn(HandOffTracker.prototype, 'ticketThread').mockRejectedValue(new Error('Tracking store unavailable'));
      }
      const result = await start();
      expect(result.status).toBe(200);
      const first = await result.json();
      expect(first).toMatchObject({ threadId: 'phone-thread' });
      if (unavailable) expect(first).toMatchObject({ handOffId: null, trackingWarning: expect.any(String) });
      offered = false; // A lost response is still recoverable after the catalog changes.
      expect(await (await start()).json()).toEqual(first);
      offered = true;
      expect(started).toHaveBeenCalledTimes(1);
      expect(copy).not.toHaveBeenCalled();
      expect(await (await fetch(code.address + '/v1/watch?repo=octo/one&map=5&ticket=11', { headers })).json()).toMatchObject({ handOff: { threadId: 'phone-thread', ticketNumber: 11, mapNumber: 5 }, session: { thread: { status: 'completed' } } });
      expect(read).toHaveBeenCalledWith('phone-thread', await t3.detect!());
      expect((await fetch(code.address + '/v1/watch?repo=octo/one&map=6&ticket=11', { headers })).status).toBe(503);
      expect(read).toHaveBeenCalledTimes(1);
      state = 'blocked';
      expect((await fetch(code.address + '/v1/start', { method: 'POST', headers, body: JSON.stringify({ ...input, requestId: 'blocked' }) })).status).toBe(409);
      expect(started).toHaveBeenCalledTimes(1);
      await fetch(running.url + '/api/phones/revoke', { method: 'POST', body: JSON.stringify({ id: paired.phone.id }) });
      expect((await start()).status).toBe(401);
    } finally {
      vi.restoreAllMocks();
      await closeServer(running.server);
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 30_000);
  it.each(['missing clone', 'failed thread', 'archived map', 'read failure'] as const)('rejects a phone start with %s without reporting success', async reason => {
    const directory = await mkdtemp(join(tmpdir(), 'wf-phone-failure-'));
    const pairing = new PhonePairingStore(join(directory, 'phones.json'));
    let failRead = reason === 'read failure';
    const started = vi.fn(async (): Promise<never> => { throw new Error('No thread confirmed'); });
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null,
      phonePairingStore: pairing, phoneConnectionOptions: { address: async () => '127.0.0.1', port: 0 },
      fetcher: async () => { if (failRead) throw new Error('GitHub unavailable'); return { maps: [{ ...sampleMap, settled: reason === 'archived map' ? { reason: 'manual', since: new Date().toISOString() } : null }], warnings: [] }; },
      workspaces: new WorkspaceResolver({ knownProjects: async () => reason === 'missing clone' ? [] : ['/fixture'], verify: async path => path, readRemembered: async () => ({}), writeRemembered: async () => undefined }),
      t3: { ...t3, models: async () => ({ providers: [{ instanceId: 'codex', name: 'Codex', ready: true, models: [{ slug: 'exact', name: 'Exact', isDefault: true, effort: null }] }] }), steps: () => ({ startThread: started, openApp: async () => { throw new Error('No fallback'); }, copy: async () => { throw new Error('No fallback'); } }) },
    });
    try {
      const code = await (await fetch(running.url + '/api/phones/code', { method: 'POST' })).json() as { code: string; address: string };
      const { token } = (await pairing.pair(code.code, 'Phone', 'Android'))!;
      const headers = { authorization: `Bearer ${token}` };
      const input = { requestId: 'stable', repo: 'octo/one', map: 5, ticket: 11, model: { instanceId: 'codex', model: 'exact' } };
      const start = () => fetch(code.address + '/v1/start', { method: 'POST', headers, body: JSON.stringify(input) });
      const response = await start();
      expect(response.status).toBe(reason === 'missing clone' || reason === 'archived map' ? 409 : 503);
      if (reason === 'read failure') {
        expect(await response.json()).toMatchObject({ code: 'start_not_dispatched' });
        failRead = false;
        // The retry gets as far as dispatch; it is not stuck on the earlier read failure.
        expect((await start()).status).toBe(503);
        expect(started).toHaveBeenCalledTimes(1);
      } else expect(started).toHaveBeenCalledTimes(reason === 'failed thread' ? 1 : 0);
      const status = await (await fetch(running.url + '/api/phones')).json();
      expect(status).toMatchObject({ phones: [{ name: 'Phone' }], code: { usedBy: expect.any(String) } });
      expect((await fetch(running.url + '/api/phones/code', { method: 'DELETE' })).status).toBe(200);
    } finally { await closeServer(running.server); await rm(directory, { recursive: true, force: true, maxRetries: 3 }); }
  }, 30_000);
  it('opens a pinned board removed from latest without reading current prototypes or relying on a current tile', async () => {
    let login = 'octo';
    const revision = 'a'.repeat(40);
    const board = 'prototypes/removed-board/index.html';
    const map = { __typename: 'Issue', id: 'map-node', number: 5, body: '', author: { login: 'octo' }, repository: { nameWithOwner: 'octo/one' }, labels: { nodes: [{ name: 'wayfinder:map' }], pageInfo: { hasNextPage: false } } };
    const node = { ...map, id: 'proto-node', number: 11, labels: { nodes: [{ name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: false } }, parent: map };
    const read = vi.fn(async (_repo: string, ref: string, file: string) => {
      expect(ref).toBe(revision);
      return Buffer.from(file.endsWith('config.js') ? 'window.CANVAS = { ticket: 11, title: "Removed board" };' : '<html><body>pinned</body></html>');
    });
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      lookupObjectNode: async () => node, prototypeFileReader: read,
      following: { login: async () => login, store: { follows: async () => [], set: async () => [] } } });
    try {
      const query = new URLSearchParams({ canvas: board, rev: revision, page: 'old', item: 'A' });
      const opened = await fetch(`${running.url}/open/prototype/proto-node?${query}`, { redirect: 'manual' });
      expect(opened.status).toBe(302);
      const location = new URL(opened.headers.get('location')!, running.url);
      expect(location.pathname).toBe('/repos/octo/one/maps/5');
      const target = location.searchParams.get('canvasDestination')!;
      const endpoint = `${running.url}/api/canvas-destination?${new URLSearchParams({ target })}`;
      const response = await fetch(endpoint);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ repo: 'octo/one', mapNumber: 5, ticketNumber: 11,
        canvas: { ticket: 11, page: 'old', variant: 'A', url: `/proto/octo/one/prototype%2F11/${revision}/${PROTOTYPE_HOST_VERSION}/${board}` } });
      expect(read).toHaveBeenCalledTimes(2);
      login = 'someone-else';
      expect((await fetch(endpoint)).status).toBe(404);
      expect(read).toHaveBeenCalledTimes(2);
      expect((await fetch(endpoint, { headers: { Origin: 'null' } })).status).toBe(403);
    } finally { await closeServer(running.server); }
  });
  it('honors configured labels for map, ticket and pinned prototype destinations', async () => {
    const map = { __typename: 'Issue', id: 'map-node', number: 5, body: '', author: { login: 'octo' }, repository: { nameWithOwner: 'octo/one' }, labels: { nodes: [{ name: 'custom:map' }], pageInfo: { hasNextPage: false } } };
    const node = { ...map, id: 'proto-node', number: 11, labels: { nodes: [{ name: 'custom:prototype' }], pageInfo: { hasNextPage: false } }, parent: map };
    const running = await startServer({ config: { ...config, mapLabel: 'custom:map', typePrefix: 'custom:' }, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      lookupObjectNode: async id => id === 'map-node' ? map : node,
      prototypeFileReader: async (_repo, _ref, file) => Buffer.from(file.endsWith('config.js') ? 'window.CANVAS = { ticket: 11 };' : '<html></html>'),
      following: { login: async () => 'octo', store: { follows: async () => [], set: async () => [] } } });
    try {
      for (const path of ['/open/map/map-node', '/open/ticket/proto-node', `/open/prototype/proto-node?canvas=prototypes%2Fold%2Findex.html&rev=${'a'.repeat(40)}`]) {
        expect((await fetch(running.url + path, { redirect: 'manual' })).status).toBe(302);
      }
    } finally { await closeServer(running.server); }
  });
  it('opens a former map prototype through the current standalone gallery with its exact screen', async () => {
    const board = { repo: 'octo/one', branch: 'prototype/453-review', sha: 'b'.repeat(40), issue: 453,
      board: 'prototypes/453-review/index.html', title: 'Review', poster: null, updatedAt: null, pages: 2, options: 3 };
    const node = { __typename: 'Issue', id: 'proto-node', number: 453, parent: null, body: '', author: { login: 'octo' },
      repository: { nameWithOwner: board.repo }, labels: { nodes: [{ name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: false } } };
    const lookup = vi.fn(async (): Promise<unknown> => node);
    const discover = vi.fn(async () => [board]);
    let account = home.account;
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      lookupObjectNode: lookup, standaloneReader: discover, accountReader: async () => account });
    try {
      const query = new URLSearchParams({ canvas: board.board, page: 'current', item: 'CheckProtection' });
      const url = `${running.url}/open/prototype/proto-node?${query}`;
      const open = () => fetch(url, { redirect: 'manual' });
      const result = await open();
      expect(result.status).toBe(302);
      const location = new URL(result.headers.get('location')!, running.url);
      expect(location.pathname).toBe('/prototypes');
      expect(Object.fromEntries(location.searchParams)).toEqual({
        repo: board.repo, canvas: prototypeFileUrl(board.repo, board.branch, board.board, board.sha), canvasPage: 'current', canvasItem: 'CheckProtection',
      });
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(discover).toHaveBeenCalledWith(board.repo);
      // A missing or different board, including a legacy map ticket filtered out by discovery, cannot reuse the first result.
      for (const list of [[], [{ ...board, issue: 99 }], [{ ...board, board: 'prototypes/453-other/index.html' }], [{ ...board, repo: 'octo/other' }]]) {
        discover.mockResolvedValueOnce(list);
        expect((await open()).status).toBe(404);
      }
      discover.mockClear();
      for (const patch of [{ parent: undefined }, { parent: {} }, { labels: { nodes: [], pageInfo: { hasNextPage: false } } },
        { labels: { nodes: [{ name: 'wayfinder:map' }, { name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: false } } },
        { labels: { nodes: [{ name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: true } } }]) {
        lookup.mockResolvedValueOnce({ ...node, ...patch });
        expect((await open()).status).toBe(404);
      }
      expect((await fetch(`${running.url}/open/ticket/proto-node`, { redirect: 'manual' })).status).toBe(404);
      expect(discover).not.toHaveBeenCalled();
      // Neither an in-flight read nor its cache can open a board after the user signs out.
      discover.mockImplementationOnce(async () => {
        account = { ...account, status: 'signed-out', login: null };
        await fetch(running.url + '/api/auth/status?refresh=1');
        return [board];
      });
      expect((await open()).status).toBe(404);
      expect((await open()).status).toBe(404);
      expect(discover).toHaveBeenCalledOnce();
    } finally { await closeServer(running.server); }
  });
  it('keeps broken browser links inside Wayfinder and preserves errors for API clients', async () => {
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      lookupObjectNode: async id => { if (id === 'offline') throw new Error('private detail'); return null; } });
    try {
      for (const [path, status, page] of [
        ['/open/unknown/id', 400, '/'], ['/open/map/unknown', 404, '/'], ['/open/ticket/offline', 502, '/'],
        ['/open/prototype/missing?canvas=prototypes/a/index.html', 404, '/prototypes'],
      ] as const) {
        const api = await fetch(running.url + path, { redirect: 'manual' });
        expect(api.status).toBe(status);
        expect(await api.json()).toHaveProperty('error');
        const nav = await fetch(running.url + path, { headers: { Accept: 'text/html,application/xhtml+xml' }, redirect: 'manual' });
        expect(nav.status).toBe(302);
        expect(nav.headers.get('location')).toBe(page + '?linkError=unavailable');
        expect(nav.headers.get('cache-control')).toBe('no-store');
      }
    } finally { await closeServer(running.server); }
  });
  it('resolves opaque object links with current ownership and no cached permission', async () => {
    let login: string | null = 'octo';
    const map = { __typename: 'Issue', id: 'map-node', number: 5, body: '', author: { login: 'octo' }, repository: { nameWithOwner: 'renamed/repo' }, labels: { nodes: [{ name: 'wayfinder:map' }], pageInfo: { hasNextPage: false } } };
    const lookup = vi.fn(async (id: string): Promise<unknown> => id === 'repo-node'
      ? { __typename: 'Repository', id, nameWithOwner: 'renamed/repo' }
      : id === 'map-node' ? map
      : id === 'ticket-node' ? { ...map, id, number: 11, labels: { nodes: [{ name: 'wayfinder:task' }], pageInfo: { hasNextPage: false } }, parent: map } : null);
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      lookupObjectNode: lookup, following: { login: async () => login, store: { follows: async () => [], set: async () => [] } } });
    try {
      for (const [kind, id, location] of [['repo', 'repo-node', '/repos/renamed/repo'], ['map', 'map-node', '/repos/renamed/repo/maps/5'], ['ticket', 'ticket-node', '/repos/renamed/repo/maps/5?ticket=11']]) {
        const response = await fetch(`${running.url}/open/${kind}/${id}`, { redirect: 'manual' });
        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toBe(location);
        expect(response.headers.get('cache-control')).toBe('no-store');
      }
      login = 'someone-else';
      expect((await fetch(`${running.url}/open/map/map-node`, { redirect: 'manual' })).status).toBe(404);
      login = null;
      expect((await fetch(`${running.url}/open/ticket/ticket-node`, { redirect: 'manual' })).status).toBe(404);
      lookup.mockClear();
      expect((await fetch(`${running.url}/open/ticket/ticket-node?command=run`)).status).toBe(400);
      expect(lookup).not.toHaveBeenCalled();
    } finally { await closeServer(running.server); }
  });
  it('keeps discovery cached when the account mark is read and shares its scope across every document route', async () => {
    const homeLoader = vi.fn(async () => home);
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader, accountReader: async () => home.account, fetcher: async () => ({ maps: [], warnings: [] }), handOffStore: new HandOffStore({ filePath: null }) });
    try {
      await fetch(`${running.url}/api/home`);
      await fetch(`${running.url}/api/auth/status`);
      await fetch(`${running.url}/api/home`);
      expect(homeLoader).toHaveBeenCalledTimes(1);
      const scopes: Array<string | undefined> = [];
      for (const path of ['/', '/settings', '/new-map', '/repos/octo/one', '/repos/octo/one/maps/5', '/repos/octo/one/maps/draft-11111111-1111-4111-8111-111111111111']) {
        const response = await fetch(running.url + path);
        const html = await response.text();
        scopes.push(html.match(/name="wayfinder-cache-scope" content="([^"]+)"/)?.[1]);
        expect(response.status).toBe(200);
      }
      expect(scopes.every((scope) => scope !== undefined && scope === scopes[0])).toBe(true);
    } finally { await closeServer(running.server); }
  });

  it('deduplicates Home discovery and changes the cache scope when the GitHub identity changes', async () => {
    let account = home.account;
    const homeLoader = vi.fn(async () => ({ ...home, account }));
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader, accountReader: async () => account, fetcher: async () => ({ maps: [], warnings: [] }), handOffStore: new HandOffStore({ filePath: null }) });
    try {
      const [before] = await Promise.all([fetch(`${running.url}/api/home`), fetch(`${running.url}/api/home`)]);
      expect(homeLoader).toHaveBeenCalledTimes(1);
      account = { ...account, login: 'another' };
      const changed = await fetch(`${running.url}/api/auth/status?refresh=1`);
      expect(changed.headers.get('x-wayfinder-cache-scope')).not.toBeNull();
      expect(changed.headers.get('x-wayfinder-cache-scope')).not.toBe(before!.headers.get('x-wayfinder-cache-scope'));
      await fetch(`${running.url}/api/home`);
      expect(homeLoader).toHaveBeenCalledTimes(2);
    } finally { await closeServer(running.server); }
  });
  it('answers every request that shares one in-flight Home discovery', async () => {
    let finish: (value: HomeState) => void = () => undefined;
    const homeLoader = vi.fn(() => new Promise<HomeState>((resolve) => { finish = resolve; }));
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader, accountReader: async () => home.account, fetcher: async () => ({ maps: [], warnings: [] }), handOffStore: new HandOffStore({ filePath: null }) });
    try {
      // The packaged app's window and its startup check both ask for Home before discovery finishes.
      const first = fetch(`${running.url}/api/home`);
      const second = fetch(`${running.url}/api/home`);
      await vi.waitFor(() => expect(homeLoader).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      finish(home);
      expect([(await first).status, (await second).status]).toEqual([200, 200]);
      expect(homeLoader).toHaveBeenCalledTimes(1);
    } finally { finish(home); await closeServer(running.server); }
  });
  it('rotates repository scope on a live host change even without Home discovery', async () => {
    let account = home.account;
    const fetcher = vi.fn(async () => ({ maps: [], warnings: [] }));
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, accountReader: async () => account, fetcher, handOffStore: new HandOffStore({ filePath: null }), autoMapStore: memoryAutoMapStore() });
    try {
      const before = await fetch(`${running.url}/api/auth/status`);
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      account = { ...account, host: 'other.github.test' };
      const changed = await fetch(`${running.url}/api/auth/status`);
      expect(changed.headers.get('x-wayfinder-cache-scope')).not.toBeNull();
      expect(changed.headers.get('x-wayfinder-cache-scope')).not.toBe(before.headers.get('x-wayfinder-cache-scope'));
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { await closeServer(running.server); }
  });

  it('starts fresh Home discovery for manual Sync and rejects the replaced read', async () => {
    let finish: (value: HomeState) => void = () => undefined;
    const pending = new Promise<HomeState>((resolve) => { finish = resolve; });
    const homeLoader = vi.fn().mockImplementationOnce(() => pending).mockResolvedValue({ ...home, repositories: ['octo/fresh'] });
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader, fetcher: async () => ({ maps: [], warnings: [] }), handOffStore: new HandOffStore({ filePath: null }), autoMapStore: memoryAutoMapStore() });
    try {
      const old = fetch(`${running.url}/api/home`);
      await vi.waitFor(() => expect(homeLoader).toHaveBeenCalledTimes(1));
      const fresh = await fetch(`${running.url}/api/home?refresh=1`);
      expect(await fresh.json()).toMatchObject({ repositories: ['octo/fresh'] });
      finish(home);
      expect((await old).ok).toBe(false);
      expect(await (await fetch(`${running.url}/api/home`)).json()).toMatchObject({ repositories: ['octo/fresh'] });
    } finally { finish(home); await closeServer(running.server); }
  });

  it('serves a dedicated Settings document for direct category links', async () => {
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader: async () => home, fetcher: async () => ({ maps: [], warnings: [] }), handOffStore: new HandOffStore({ filePath: null }) });
    try {
      const response = await fetch(`${running.url}/settings?section=tasks`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(response.headers.get('content-security-policy')).toContain("object-src 'none'");
      const html = await response.text();
      expect(html).toContain('<title>Settings · Wayfinder</title>');
      expect(html).toContain('src="/settingsPage.js"');
      expect(html).not.toContain('settings-dialog');
      expect(html).not.toContain('models-dialog');
    } finally {
      await closeServer(running.server);
    }
  });

  // Node's fetch can replace Host, so use raw HTTP to exercise the received header.
  function getWithHeaders(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const request = httpGet(url, { headers }, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => { body += chunk; });
        response.once('error', reject);
        response.once('end', () => resolve({ status: response.statusCode ?? 0, body }));
      });
      request.once('error', reject);
    });
  }

  it.each(['/api/home', '/api/snapshot', '/api/repos/octo/one/snapshot', '/'])('rejects a foreign Host without Origin on %s', async (path) => {
    const homeLoader = vi.fn(async () => home);
    const fetcher = vi.fn<RepositoryFetcher>(async () => ({ maps: [], warnings: [] }));
    const running = await startServer({ config, repo: 'octo/one', template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader, fetcher });

    try {
      const response = await getWithHeaders(`${running.url}${path}`, { host: 'attacker.example' });
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body)).toEqual({ error: 'Only loopback hosts are accepted.' });
      expect(homeLoader).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      await closeServer(running.server);
    }
  });

  it.each(['attacker.example@localhost', 'localhost#attacker.example', 'localhost/path', 'localhost?query', 'localhost:abc', 'localhost:99999'])('rejects malformed authority %s', async (host) => {
    const running = await startServer({ config, repo: 'octo/one', template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader: async () => home, fetcher: async () => ({ maps: [], warnings: [] }) });
    try {
      expect((await getWithHeaders(`${running.url}/api/home`, { host })).status).toBe(403);
    } finally {
      await closeServer(running.server);
    }
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('accepts the loopback Host %s while preserving the Origin check', async (host) => {
    const running = await startServer({
      config,
      repo: 'octo/one',
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      fetcher: async () => ({ maps: [], warnings: [] }),
    });
    const port = new URL(running.url).port;

    try {
      for (const path of ['/api/home', '/api/snapshot', '/api/repos/octo/one/snapshot', '/']) {
        const response = await getWithHeaders(`${running.url}${path}`, { host: `${host}:${port}` });
        expect(response.status).toBe(200);
      }
      const sameOrigin = await getWithHeaders(`${running.url}/api/home`, { host: `${host}:${port}`, origin: `http://${host}:${port}` });
      expect(sameOrigin.status).toBe(200);
      const foreignOrigin = await getWithHeaders(`${running.url}/api/home`, { host: `${host}:${port}`, origin: 'https://attacker.example' });
      expect(foreignOrigin.status).toBe(403);
    } finally {
      await closeServer(running.server);
    }
  });

  it('serves notification choices and bridges notifications to the desktop shell when present', async () => {
    const desktopNotification = vi.fn();
    const notificationsRead = vi.fn();
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      notificationSettings: memoryNotificationSettings(),
      onDesktopNotification: desktopNotification,
      onNotificationsRead: notificationsRead,
    });

    try {
      const defaults = await fetch(running.url + '/api/notification-settings').then((response) => response.json());
      expect(defaults).toMatchObject({ unblocked: true, stalled: true });
      const saved = await fetch(running.url + '/api/notification-settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ unblocked: false }),
      });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({ unblocked: false });

      const notice = {
        kind: 'unblocked',
        title: 'octo/one · Map #5',
        body: '#11 Retire API agents',
        repo: 'octo/one',
        mapNumber: 5,
        ticketNumber: 11,
      };
      expect((await fetch(running.url + '/api/desktop/notification', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(notice),
      })).status).toBe(200);
      expect(desktopNotification).toHaveBeenCalledWith(notice);
      await fetch(running.url + '/api/desktop/notifications/read', { method: 'POST' });
      expect(notificationsRead).toHaveBeenCalledOnce();
    } finally {
      await closeServer(running.server);
    }
  });

  it('keeps browser-only CLI notifications local when there is no desktop shell', async () => {
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      notificationSettings: memoryNotificationSettings(),
    });

    try {
      const response = await fetch(running.url + '/api/desktop/notification', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind: 'unblocked',
          title: 'octo/one · Map #5',
          body: '#11 Retire API agents',
          repo: 'octo/one',
          mapNumber: 5,
          ticketNumber: 11,
        }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ shown: false });
    } finally {
      await closeServer(running.server);
    }
  });

  it('serves Home, repository, and map page routes', async () => {
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
    });

    try {
      const homePage = await fetch(`${running.url}/`);
      const repositoryPage = await fetch(`${running.url}/repos/octo/one`);
      const mapPage = await fetch(`${running.url}/repos/octo/one/maps/12`);
      const draftPage = await fetch(`${running.url}/repos/octo/one/maps/draft-123e4567-e89b-12d3-a456-426614174000`);
      expect(await homePage.text()).toContain('src="/home.js"');
      expect(await repositoryPage.text()).toContain('src="/home.js"');
      expect(await draftPage.text()).toContain('src="/home.js"');
      expect(await mapPage.text()).toContain('src="/app.js"');
    } finally {
      await closeServer(running.server);
    }
  });

  it('streams a watched map’s events and stops watching when the server closes', async () => {
    const reads: MapRead[] = [
      { status: 'changed', etag: 'W/"1"', tickets: [{ number: 11, title: 'Retire API agents', state: 'blocked', pullRequests: [] }], rateLimit: null, pollIntervalSeconds: null },
      { status: 'changed', etag: 'W/"2"', tickets: [{ number: 11, title: 'Retire API agents', state: 'frontier', pullRequests: [] }], rateLimit: null, pollIntervalSeconds: null },
    ];
    const readMap = vi.fn(async (): Promise<MapRead> => reads.shift() ?? { status: 'unchanged', rateLimit: null, pollIntervalSeconds: null });
    const mapWatcher = new MapWatcher(
      { readMap, readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) },
      { intervalMs: 10 },
    );
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader: async () => home, fetcher: async () => ({ maps: [sampleMap], warnings: [] }), mapWatcher, autoMapStore: memoryAutoMapStore(), handOffStore: new HandOffStore({ filePath: null }) });

    try {
      expect((await fetch(`${running.url}/api/repos/octo/one/events`)).status).toBe(400);
      const response = await fetch(`${running.url}/api/repos/octo/one/events?map=5`);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const reader = response.body!.getReader();
      let text = '';
      while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
      expect(text.startsWith('id: 1\nevent: map\ndata: ')).toBe(true);
      expect(JSON.parse(text.split('data: ')[1]!.trim())).toMatchObject({ type: 'ticket-next', repo: 'octo/one', mapNumber: 5, ticket: { number: 11 }, from: 'blocked' });
      void reader.cancel().catch(() => undefined);

      // A page that reconnects gets the history after the last id it saw.
      const again = await fetch(`${running.url}/api/repos/octo/one/events?map=5`, { headers: { 'last-event-id': '0' } });
      const replay = again.body!.getReader();
      const replayText = new TextDecoder().decode((await replay.read()).value);
      expect(replayText).toContain('id: 1\n');
      expect(JSON.parse(replayText.split('data: ')[1]!.trim())).not.toHaveProperty('whileYouWereAway');
      void replay.cancel().catch(() => undefined);
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
    const readsAtClose = readMap.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(readMap.mock.calls.length).toBe(readsAtClose);
  });

  it('multiplexes every opened map into one event stream', async () => {
    const mapWatcher = new MapWatcher({
      readMap: async (_repo, mapNumber, etag) => ({
        status: 'changed',
        etag: `W/"${String(mapNumber)}-${etag === null ? 'old' : 'new'}"`,
        tickets: [{ number: mapNumber, title: `Ticket ${String(mapNumber)}`, state: etag === null ? 'blocked' : 'frontier', pullRequests: [] }],
        rateLimit: null,
        pollIntervalSeconds: null,
      }),
      readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }),
    }, { intervalMs: 10 });
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, homeLoader: async () => home, fetcher: async () => ({ maps: [sampleMap, { ...sampleMap, number: 6 }], warnings: [] }), mapWatcher });

    try {
      expect((await fetch(`${running.url}/api/events`)).status).toBe(400);
      const response = await fetch(`${running.url}/api/events?watch=octo%2Fone%3A5&watch=octo%2Fone%3A6&after=0`);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const reader = response.body!.getReader();
      let text = '';
      while (text.match(/event: map/g)?.length !== 2) text += new TextDecoder().decode((await reader.read()).value);
      const events = text.split('\n\n').flatMap((block) => {
        const data = block.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
        return data === undefined ? [] : [JSON.parse(data) as { mapNumber: number; type: string }];
      });
      expect(events.map((event) => [event.mapNumber, event.type])).toEqual([[5, 'ticket-next'], [6, 'ticket-next']]);
      await reader.cancel();
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
  });

  it('marks stalled tickets on the snapshot and follows the stall settings', async () => {
    const claimed = { ...sampleTicket, assignee: 'octo', state: 'claimed' as const, updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString() };
    const fetcher: RepositoryFetcher = vi.fn(async () => ({ maps: [{ ...sampleMap, tickets: [claimed] }], warnings: [] }));
    const readPullRequests = vi.fn(async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }));
    const mapWatcher = new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests });
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      mapWatcher,
    });
    const stalled = async (): Promise<unknown> =>
      ((await fetch(`${running.url}/api/repos/octo/one/snapshot`).then((response) => response.json())) as { maps: WayfinderMap[] }).maps[0]?.stalled;
    const save = (body: unknown): Promise<Response> =>
      fetch(`${running.url}/api/stall-settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    try {
      expect(await fetch(`${running.url}/api/stall-settings`).then((response) => response.json())).toEqual({ untouchedClaimDays: 7, deadHandOffDays: 7 });
      expect(await stalled()).toEqual([]);
      // The claimed ticket's PR state (#130) is the one repository read; stalls share it.
      expect(readPullRequests).toHaveBeenCalledTimes(1);

      expect((await save({ untouchedClaimDays: 4 })).status).toBe(400);
      const saved = await save({ untouchedClaimDays: 3 });
      expect(await saved.json()).toEqual({ untouchedClaimDays: 3, deadHandOffDays: 7 });
      expect(await stalled()).toEqual([{ ticket: 11, kind: 'untouched-claim', since: claimed.updatedAt }]);
      expect(readPullRequests).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally {
      mapWatcher.close();
      await closeServer(running.server);
    }
  });

  it('puts the pull request of each open ticket on the snapshot (#130)', async () => {
    const claimed = { ...sampleTicket, assignee: 'octo', state: 'claimed' as const };
    const fetcher: RepositoryFetcher = vi.fn(async () => ({ maps: [{ ...sampleMap, tickets: [claimed] }], warnings: [] }));
    const open = { number: 232, url: 'https://github.com/octo/one/pull/232', state: 'open' as const, checks: 'failing' as const, review: 'changes_requested' as const, checkCounts: { passed: 3, failed: 2, pending: 0 }, reviewer: 'sam-k' };
    const readPullRequests = vi.fn(async () => ({ byTicket: new Map([[11, [open]]]), lastCommits: new Map(), rateLimit: null }));
    const mapWatcher = new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests });
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      mapWatcher,
    });

    try {
      const snapshot = (await fetch(`${running.url}/api/repos/octo/one/snapshot`).then((response) => response.json())) as { maps: WayfinderMap[] };
      expect(snapshot.maps[0]?.pullRequests).toEqual([{ ticket: 11, ...open }]);
    } finally {
      mapWatcher.close();
      await closeServer(running.server);
    }
  });

  it('isolates snapshots for repositories requested through scoped endpoints', async () => {
    const fetcher: RepositoryFetcher = vi.fn(async ({ repo }) => ({
      maps: [],
      warnings: [`loaded ${repo}`],
    }));
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
    });

    try {
      const one = await fetch(`${running.url}/api/repos/octo/one/snapshot`).then((response) => response.json());
      const two = await fetch(`${running.url}/api/repos/octo/two/snapshot`).then((response) => response.json());
      const oneAgain = await fetch(`${running.url}/api/repos/octo/one/snapshot`).then((response) => response.json());
      expect(one).toMatchObject({ repo: 'octo/one', warnings: ['loaded octo/one'] });
      expect(two).toMatchObject({ repo: 'octo/two', warnings: ['loaded octo/two'] });
      expect(oneAgain).toEqual(one);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      await closeServer(running.server);
    }
  });

  it('checks for map changes in the background and keeps manual sync forced', async () => {
    let reads = 0;
    const fetcher: RepositoryFetcher = vi.fn(async () => {
      reads += 1;
      const open = reads < 3;
      const state = open ? 'frontier' as const : 'done' as const;
      return {
        maps: [{ ...sampleMap, tickets: [{ ...sampleTicket, open, state }] }],
        warnings: [`read ${String(reads)}`],
      };
    });
    const checks = [false, true];
    const changeChecker = vi.fn(async () => checks.shift() ?? false);
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      changeChecker,
      homeLoader: async () => home,
    });

    try {
      const initial = await fetch(`${running.url}/api/repos/octo/one/snapshot`).then((response) => response.json());
      const background = await fetch(`${running.url}/api/repos/octo/one/snapshot?check=1`).then((response) => response.json());
      const manual = await fetch(`${running.url}/api/repos/octo/one/snapshot?refresh=1`).then((response) => response.json());
      const changed = await fetch(`${running.url}/api/repos/octo/one/snapshot?check=1`).then((response) => response.json());

      expect(initial).toMatchObject({ warnings: ['read 1'], maps: [{ tickets: [{ state: 'frontier', open: true }] }] });
      expect(background).toEqual(initial);
      expect(manual).toMatchObject({ warnings: ['read 2'] });
      expect(changed).toMatchObject({ warnings: ['read 3'], maps: [{ tickets: [{ state: 'done', open: false }] }] });
      expect(changeChecker).toHaveBeenCalledTimes(2);
      expect(changeChecker).toHaveBeenNthCalledWith(1, 'octo/one', [5]);
      expect(changeChecker).toHaveBeenNthCalledWith(2, 'octo/one', [5]);
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      await closeServer(running.server);
    }
  });

  it('inspects a ticket and returns its ticket data and parent map info', async () => {
    const fetcher: RepositoryFetcher = vi.fn(async () => ({
      maps: [sampleMap],
      warnings: [],
    }));
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
    });

    try {
      const res = await fetch(`${running.url}/api/repos/octo/one/ticket?number=11`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as { ticket: Ticket; map: { number: number; title: string } | null };
      expect(data.ticket.number).toBe(11);
      expect(data.ticket.title).toBe('Retire API agents');
      expect(data.map).toEqual({ number: 5, title: 'Roadmap v1' });
    } finally {
      await closeServer(running.server);
    }
  });

  it('handles hand-off for a singular ticket without specifying map', async () => {
    const fetcher: RepositoryFetcher = vi.fn(async () => ({
      maps: [sampleMap],
      warnings: [],
    }));
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
    });

    try {
      const res = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: running.url,
        },
        body: JSON.stringify({ ticket: 11, copyOnly: true }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { prompt: string; copied: boolean };
      expect(data.prompt).toContain('#11 Retire API agents');
      expect(data.prompt).toContain('octo/one');
    } finally {
      await closeServer(running.server);
    }
  });

  it('copies grilling cards through the hand-off route even with a legacy saved template', async () => {
    const grillingMap = {
      ...sampleMap,
      tickets: sampleMap.tickets.map((ticket) => ({ ...ticket, type: 'grilling' as const })),
    };
    const running = await startServer({
      config, repo: null, template: 'Ticket #{{ticketNumber}}', workspaceRoot: null, t3,
      fetcher: async () => ({ maps: [grillingMap], warnings: [] }), homeLoader: async () => home,
    });
    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ map: 5, ticket: 11, copyOnly: true }),
      });
      expect(response.status).toBe(200);
      const data = await response.json() as { prompt: string; copied: boolean };
      expect(data.copied).toBe(true);
      expect(data.prompt).toContain("Use T3 Code's structured question cards");
      expect(data.prompt).toContain('Submit exactly one question per card');
      expect(data.prompt).toContain('actual user response');
      expect(data.prompt).toContain('is not agreement');
      expect(data.prompt).toContain('Ticket #11');
    } finally {
      await closeServer(running.server);
    }
  });

  it('keeps the Home shell available when discovery reports an account error', async () => {
    const signedOut = { ...home, account: { ...home.account, status: 'signed-out' as const, login: null } };
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => signedOut,
    });

    try {
      const response = await fetch(`${running.url}/api/home`);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ account: { status: 'signed-out' } });
    } finally {
      await closeServer(running.server);
    }
  });

  it('lists the account repositories once and relists on refresh', async () => {
    const repoLister = vi.fn(async () => ['octo/one', 'acme/two']);
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      repoLister,
    });

    try {
      await expect((await fetch(`${running.url}/api/repositories`)).json()).resolves.toEqual(['octo/one', 'acme/two']);
      await fetch(`${running.url}/api/repositories`);
      expect(repoLister).toHaveBeenCalledTimes(1);
      await fetch(`${running.url}/api/repositories?refresh=1`);
      expect(repoLister).toHaveBeenCalledTimes(2);
    } finally {
      await closeServer(running.server);
    }
  });

  it('hands an explicit shutdown to the desktop owner after responding', async () => {
    const onShutdown = vi.fn();
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      onShutdown,
    });

    try {
      const response = await fetch(`${running.url}/api/shutdown`, {
        method: 'POST',
        headers: { origin: running.url },
      });
      expect(response.status).toBe(200);
      await vi.waitFor(() => expect(onShutdown).toHaveBeenCalledTimes(1));
    } finally {
      await closeServer(running.server);
    }
  });

  it('serves updater status and handles check and install requests', async () => {
    const check = vi.fn(async () => ({
      status: 'available' as const,
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
    }));
    const install = vi.fn(async () => undefined);
    const status = vi.fn(() => ({
      status: 'ready' as const,
      currentVersion: '0.1.0',
      latestVersion: '0.2.0',
    }));

    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      updater: { check, install, status },
    });

    try {
      const getRes = await fetch(`${running.url}/api/updater`);
      expect(getRes.status).toBe(200);
      await expect(getRes.json()).resolves.toEqual({
        status: 'ready',
        currentVersion: '0.1.0',
        latestVersion: '0.2.0',
      });
      expect(status).toHaveBeenCalledTimes(1);

      const checkRes = await fetch(`${running.url}/api/updater/check`, {
        method: 'POST',
        headers: { origin: running.url },
      });
      expect(checkRes.status).toBe(200);
      await expect(checkRes.json()).resolves.toEqual({
        status: 'available',
        currentVersion: '0.1.0',
        latestVersion: '0.2.0',
      });
      expect(check).toHaveBeenCalledTimes(1);

      const installRes = await fetch(`${running.url}/api/updater/install`, {
        method: 'POST',
        headers: { origin: running.url },
      });
      expect(installRes.status).toBe(200);
      await expect(installRes.json()).resolves.toEqual({ installing: true });
      expect(install).toHaveBeenCalledTimes(1);
    } finally {
      await closeServer(running.server);
    }
  });

  it.each(['up-to-date', 'available', 'error', 'disabled'] as const)(
    'rejects an install request when the updater is %s',
    async (updateStatus) => {
      const install = vi.fn(async () => undefined);
      const status = () => ({ status: updateStatus, currentVersion: '0.2.12' });
      const running = await startServer({
        config,
        repo: null,
        template: DEFAULT_TEMPLATE,
        workspaceRoot: null,
        t3,
        homeLoader: async () => home,
        updater: { check: async () => status(), status, install },
      });
      try {
        const response = await fetch(`${running.url}/api/updater/install`, {
          method: 'POST',
          headers: { origin: running.url },
        });
        expect(response.status).toBe(409);
        await expect(response.json()).resolves.toEqual({
          error: 'No update is ready to install.',
        });
        expect(install).not.toHaveBeenCalled();
      } finally {
        await new Promise<void>((resolve) =>
          running.server.close(() => resolve()),
        );
      }
    },
  );

  it('retains owner-validated installation for legacy services without a status callback', async () => {
    const install = vi.fn(async () => undefined);
    const running = await startServer({
      config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3,
      updater: { check: async () => ({ status: 'ready', currentVersion: '0.2.12' }), install },
    });
    try {
      const response = await fetch(`${running.url}/api/updater/install`, {
        method: 'POST', headers: { origin: running.url },
      });
      expect(response.status).toBe(200);
      await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    } finally {
      await closeServer(running.server);
    }
  });

  it('consumes an asynchronous installation failure and keeps serving requests', async () => {
    const install = vi.fn(async () => {
      throw new Error('Restart preparation failed');
    });
    const status = () => ({
      status: 'ready' as const,
      currentVersion: '0.2.12',
    });
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      updater: { check: async () => status(), status, install },
    });
    try {
      const response = await fetch(`${running.url}/api/updater/install`, {
        method: 'POST',
        headers: { origin: running.url },
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ installing: true });
      await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
      const readback = await fetch(`${running.url}/api/updater`);
      expect(readback.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) =>
        running.server.close(() => resolve()),
      );
    }
  });

  it('provides default updater when none configured', async () => {
    const actualFetch = globalThis.fetch;
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      String(input) === 'https://api.github.com/repos/RAbdelrhman/wayfinder-map/releases/latest'
        ? Promise.resolve(new Response(JSON.stringify({ tag_name: 'v0.0.0-dev', html_url: 'https://github.com/RAbdelrhman/wayfinder-map/releases' })))
        : actualFetch(input, init),
    );
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
    });

    try {
      const getRes = await fetch(`${running.url}/api/updater`);
      expect(getRes.status).toBe(200);
      const data = (await getRes.json()) as { status: string; currentVersion: string };
      expect(data).toHaveProperty('status');
      expect(data).toHaveProperty('currentVersion');
    } finally {
      await closeServer(running.server);
      requests.mockRestore();
    }
  });
});

describe('local clone for a hand-off', () => {
  /** A resolver that knows the given checkouts and remembers in memory, never touching disk. */
  function resolver(clones: Record<string, string>, projects: string[]): WorkspaceResolver {
    const remembered: Record<string, string> = {};
    const dependencies: WorkspaceDependencies = {
      knownProjects: async () => projects,
      verify: async (path, repo) => (repo === 'octo/one' ? (clones[path] ?? null) : null),
      readRemembered: async () => ({ ...remembered }),
      writeRemembered: async (all) => {
        Object.assign(remembered, all);
      },
    };
    return new WorkspaceResolver(dependencies);
  }

  async function serve(options: Partial<Parameters<typeof startServer>[0]> = {}) {
    return startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher: async () => ({ maps: [sampleMap], warnings: [] }),
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      ...options,
    });
  }

  it('reports the clone T3 Code already has a project for', async () => {
    const running = await serve({ workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/workspace`);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ status: 'ready', path: '/clone', canChoose: false });
    } finally {
      await closeServer(running.server);
    }
  });

  it('offers a folder picker when nothing verifies, and takes what it answers', async () => {
    const chooseDirectory = vi.fn(async () => '/picked');
    const running = await serve({ workspaces: resolver({ '/picked': '/picked' }, []), chooseDirectory });

    try {
      const before = await fetch(`${running.url}/api/repos/octo/one/workspace`);
      await expect(before.json()).resolves.toEqual({ status: 'choose', candidates: [], canChoose: true });

      const picked = await fetch(`${running.url}/api/repos/octo/one/workspace`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ choose: true }),
      });
      expect(picked.status).toBe(200);
      await expect(picked.json()).resolves.toEqual({ status: 'ready', path: '/picked', canChoose: true });
      expect(chooseDirectory).toHaveBeenCalledTimes(1);
    } finally {
      await closeServer(running.server);
    }
  });

  it('leaves the state alone when the picker is cancelled', async () => {
    const running = await serve({ workspaces: resolver({}, []), chooseDirectory: async () => null });

    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/workspace`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ choose: true }),
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ cancelled: true, status: 'choose' });
    } finally {
      await closeServer(running.server);
    }
  });

  it('asks for a fresh clone destination on each request', async () => {
    const destinations = ['C:/projects/one', 'D:/work/one'];
    const chooseDirectory = vi.fn(async (_purpose: 'workspace' | 'clone'): Promise<string | null> => destinations.shift() ?? null);
    const running = await serve({ workspaces: resolver({}, []), chooseDirectory });

    try {
      for (const target of ['C:/projects/one', 'D:/work/one']) {
        const response = await fetch(`${running.url}/api/repos/octo/one/workspace`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: running.url },
          body: JSON.stringify({ cloneTarget: true }),
        });
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ target });
      }
      expect(chooseDirectory).toHaveBeenNthCalledWith(1, 'clone');
      expect(chooseDirectory).toHaveBeenNthCalledWith(2, 'clone');
    } finally {
      await closeServer(running.server);
    }
  });

  it('clones into the selected destination and makes it the hand-off workspace', async () => {
    const chooseDirectory = vi.fn(async () => '/destination');
    const cloneRepository = vi.fn(async (_repo: string, target: string) => target);
    const running = await serve({
      workspaces: resolver({ '/destination': '/destination' }, []),
      chooseDirectory,
      cloneRepository,
    });

    try {
      const picker = await fetch(`${running.url}/api/repos/octo/one/workspace`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ cloneTarget: true }),
      });
      await expect(picker.json()).resolves.toEqual({ target: '/destination' });

      const response = await fetch(`${running.url}/api/repos/octo/one/clone`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ target: '/destination' }),
      });
      expect(response.status).toBe(201);
      await expect(response.json()).resolves.toEqual({ status: 'ready', path: '/destination', canChoose: true });
      expect(chooseDirectory).toHaveBeenCalledWith('clone');
      expect(cloneRepository).toHaveBeenCalledWith('octo/one', '/destination');
    } finally {
      await closeServer(running.server);
    }
  });

  const cloneFailures = [
    {
      name: 'a non-empty destination',
      failure: new RepositoryCloneError('destination', 'Choose an empty folder for the clone.', 400),
      status: 400,
      message: 'Choose an empty folder for the clone.',
    },
    {
      name: 'GitHub authentication failure',
      failure: new RepositoryCloneError('authentication', 'GitHub could not access octo/one. Check your GitHub sign-in and repository access.', 502),
      status: 502,
      message: 'GitHub could not access octo/one. Check your GitHub sign-in and repository access.',
    },
    {
      name: 'GitHub network failure',
      failure: new RepositoryCloneError('network', 'Could not reach GitHub. Check your network and try again.', 502),
      status: 502,
      message: 'Could not reach GitHub. Check your network and try again.',
    },
  ];

  it.each(cloneFailures)('reports $name on the clone endpoint', async ({ failure, status, message }) => {
    const cloneRepository = vi.fn(async () => {
      throw failure;
    });
    const running = await serve({ workspaces: resolver({}, []), cloneRepository });

    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/clone`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ target: '/destination' }),
      });
      expect(response.status).toBe(status);
      await expect(response.json()).resolves.toMatchObject({ error: message, status: 'choose', canChoose: false });
      expect(cloneRepository).toHaveBeenCalledWith('octo/one', '/destination');
    } finally {
      await closeServer(running.server);
    }
  });

  it('refuses a folder that is not a checkout of the repository', async () => {
    const running = await serve({ workspaces: resolver({ '/clone': '/clone' }, []) });

    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/workspace`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ path: '/downloads' }),
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({ error: 'That folder is not a checkout of octo/one.', status: 'choose' });
    } finally {
      await closeServer(running.server);
    }
  });

  it('previews the prompt a start would send without starting, copying or recording anything', async () => {
    const startThread = vi.fn(async () => ({ threadId: 'thread', prompt: 'prompt' }));
    const openApp = vi.fn(async () => undefined);
    const copy = vi.fn(async () => undefined);
    const previewWorktree = vi.fn(async (_runtime: unknown, _root: string, branch: string) => ({ branch: `${branch}-2`, baseBranch: 'trunk' }));
    const handOffStore = new HandOffStore({ filePath: null });
    const blocked = { ...sampleMap.tickets[0]!, number: 12, state: 'blocked' as const, openBlockers: [11] };
    const running = await serve({
      t3: { ...t3, previewWorktree, steps: () => ({ startThread, openApp, copy }) },
      workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
      handOffStore,
      fetcher: async () => ({ maps: [{ ...sampleMap, tickets: [...sampleMap.tickets, blocked] }], warnings: [] }),
    });
    const preview = async (ticket: number): Promise<Record<string, unknown>> => {
      const response = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ map: 5, ticket, preview: true, copyOnly: true }),
      });
      expect(response.status).toBe(200);
      return await response.json() as Record<string, unknown>;
    };

    try {
      const body = await preview(11);
      expect(Object.keys(body)).toEqual(['prompt']);
      expect(body['prompt']).toContain('#11 Retire API agents');
      expect(body['prompt']).toContain('wayfinder/11-retire-api-agents-2');
      expect(previewWorktree).toHaveBeenCalledWith(expect.anything(), '/clone', 'wayfinder/11-retire-api-agents');

      // A blocked ticket can only be copied, which sends the prompt without a prepared worktree.
      expect((await preview(12))['prompt']).not.toContain('-2');
      expect(previewWorktree).toHaveBeenCalledTimes(1);
      for (const step of [startThread, openApp, copy]) expect(step).not.toHaveBeenCalled();
      await expect(handOffStore.list()).resolves.toEqual([]);
    } finally {
      await closeServer(running.server);
    }
  });

  it('starts the thread in the verified clone rather than the launch directory', async () => {
    const startThread = vi.fn(async () => ({ threadId: 'thread', prompt: 'prompt' }));
    const running = await serve({
      t3: { ...t3, steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }) },
      workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
    });

    try {
      const response = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ ticket: 11 }),
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ rung: 'thread' });
      expect(startThread).toHaveBeenCalledWith(expect.objectContaining({ workspaceRoot: '/clone' }));
    } finally {
      await closeServer(running.server);
    }
  });

  it('records ticket hand-offs and exposes current T3 status through /api/hand-offs', async () => {
    const trackingT3: ServerT3 = {
      ...t3,
      steps: () => ({
        startThread: async () => ({ threadId: 'tracked-thread', prompt: 'do not expose this prompt' }),
        openApp: async () => undefined,
        copy: async () => undefined,
      }),
      readHandOffSnapshot: async () => ({
        environmentId: 't3-env',
        origin: 'http://127.0.0.1:3773',
        snapshot: {
          snapshotSequence: 8,
          threads: [
            {
              id: 'tracked-thread',
              projectId: 't3-project',
              branch: 'wayfinder/11-retire-api-agents-2',
              session: { status: 'running' },
              pullRequests: [{ number: 42, url: 'https://github.com/octo/one/pull/42', state: 'open' }],
            },
          ],
        },
      }),
      subscribeShell: async () => () => undefined,
    };
    const running = await serve({ t3: trackingT3, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

    try {
      const handOffResponse = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ map: 5, ticket: 11 }),
      });
      expect(handOffResponse.status).toBe(200);
      await expect(handOffResponse.json()).resolves.toMatchObject({ rung: 'thread', threadId: 'tracked-thread', handOffId: expect.any(String) });

      const statusResponse = await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } });
      const status = (await statusResponse.json()) as { handOffs: Array<Record<string, unknown>>; t3: { available: boolean } };
      expect(statusResponse.status).toBe(200);
      expect(status.t3.available).toBe(true);
      expect(status.handOffs).toMatchObject([
        {
          repo: 'octo/one',
          mapNumber: 5,
          ticketNumber: 11,
          threadId: 'tracked-thread',
          status: 'running',
          stale: false,
          branch: 'wayfinder/11-retire-api-agents-2',
          pullRequests: [{ number: 42, url: 'https://github.com/octo/one/pull/42' }],
        },
      ]);
      expect(JSON.stringify(status)).not.toContain('do not expose this prompt');
      expect(status.handOffs[0]).not.toHaveProperty('worktreePath');
      expect(status.handOffs[0]).not.toHaveProperty('environmentId');
      expect(status.handOffs[0]).not.toHaveProperty('projectId');
      expect(status.handOffs[0]).not.toHaveProperty('lastError');

      const handOffId = status.handOffs[0]?.['id'];
      expect(typeof handOffId).toBe('string');
      const acknowledgeResponse = await fetch(`${running.url}/api/hand-offs/acknowledge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ id: handOffId }),
      });
      expect(acknowledgeResponse.status).toBe(200);
      await expect(acknowledgeResponse.json()).resolves.toEqual({ acknowledged: true });
      const acknowledgedResponse = await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } });
      await expect(acknowledgedResponse.json()).resolves.toMatchObject({ handOffs: [{ id: handOffId, acknowledged: true }] });
    } finally {
      await closeServer(running.server);
    }
  });

  describe('one live hand-off per ticket (#98)', () => {
    /** T3 Code whose threads report whatever session status the test sets. */
    function liveT3() {
      const sessions = new Map<string, string>();
      let started = 0;
      const startThread = vi.fn(async () => {
        const threadId = `thread-${String((started += 1))}`;
        sessions.set(threadId, 'running');
        return { threadId, prompt: 'prompt' };
      });
      const server: ServerT3 = {
        ...t3,
        steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }),
        readHandOffSnapshot: async () => ({
          environmentId: 't3-env',
          origin: 'http://127.0.0.1:3773',
          snapshot: {
            threads: [...sessions].map(([id, status]) =>
              status === 'finished'
                ? { id, session: { status: 'ready' }, latestTurn: { state: 'completed', settledAt: '2026-09-24T00:00:00.000Z' } }
                : { id, session: { status } },
            ),
          },
        }),
        subscribeShell: async () => () => undefined,
      };
      return { server, sessions, startThread };
    }

    const start = (url: string) =>
      fetch(`${url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify({ map: 5, ticket: 11 }),
      });

    it('refuses a second hand-off while the first is live, and allows one once it ends', async () => {
      const { server, sessions, startThread } = liveT3();
      const running = await serve({ t3: server, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

      try {
        const first = await start(running.url);
        expect(first.status).toBe(200);
        const { handOffId } = (await first.json()) as { handOffId: string };

        const second = await start(running.url);
        expect(second.status).toBe(409);
        await expect(second.json()).resolves.toEqual({
          error: '#11 already has a hand-off in T3 Code. Open that thread instead of starting another.',
          handOffId,
        });
        expect(startThread).toHaveBeenCalledTimes(1);

        sessions.set('thread-1', 'finished');
        const again = await start(running.url);
        expect(again.status).toBe(200);
        await expect(again.json()).resolves.toMatchObject({ threadId: 'thread-2' });
        expect(startThread).toHaveBeenCalledTimes(2);

        // The retry is live even while it is still starting and the thread before it has ended.
        sessions.set('thread-2', 'starting');
        expect((await start(running.url)).status).toBe(409);
        expect(startThread).toHaveBeenCalledTimes(2);
      } finally {
        await closeServer(running.server);
      }
    });

    it('lets only one of two simultaneous requests start a thread', async () => {
      const { server, startThread } = liveT3();
      const running = await serve({ t3: server, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

      try {
        const statuses = (await Promise.all([start(running.url), start(running.url)])).map((response) => response.status);
        expect(statuses.sort()).toEqual([200, 409]);
        expect(startThread).toHaveBeenCalledTimes(1);
      } finally {
        await closeServer(running.server);
      }
    });

    it('still copies the prompt for a ticket with a live hand-off', async () => {
      const { server } = liveT3();
      const running = await serve({ t3: server, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

      try {
        expect((await start(running.url)).status).toBe(200);
        const copy = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: running.url },
          body: JSON.stringify({ map: 5, ticket: 11, copyOnly: true }),
        });
        expect(copy.status).toBe(200);
      } finally {
        await closeServer(running.server);
      }
    });
  });

  describe('start next', () => {
    const ticketAt = (number: number, overrides: Partial<Ticket> = {}): Ticket => ({
      ...sampleTicket,
      number,
      title: `Ticket ${String(number)}`,
      url: `https://github.com/octo/one/issues/${String(number)}`,
      ...overrides,
    });
    const startMap: WayfinderMap = {
      ...sampleMap,
      tickets: [ticketAt(11), ticketAt(12), ticketAt(13), ticketAt(14, { state: 'claimed', assignee: 'someone' })],
    };

    function liveT3() {
      const sessions = new Map<string, string>();
      const titles: string[] = [];
      const startThread = vi.fn(async (input: { title: string }) => {
        const threadId = `thread-${String(sessions.size + 1)}`;
        sessions.set(threadId, 'running');
        titles.push(input.title);
        return { threadId, prompt: 'prompt', tracking: { environmentId: 't3-env', projectId: 'p', branch: `branch-${threadId}`, worktreePath: `/wt/${threadId}` } };
      });
      const server: ServerT3 = {
        ...t3,
        steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }),
        readHandOffSnapshot: async () => ({
          environmentId: 't3-env',
          origin: 'http://127.0.0.1:3773',
          snapshot: { threads: [...sessions].map(([id, status]) => ({ id, session: { status } })) },
        }),
        subscribeShell: async () => () => undefined,
      };
      return { server, startThread, titles, sessions };
    }

    const post = (url: string, path: string, body: unknown) =>
      fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) });
    const batches = async (url: string): Promise<Array<{ id: string; status: string; stop: unknown; items: Array<{ ticketNumber: number; status: string; reason: string | null; handOffId: string | null }> }>> =>
      ((await (await fetch(`${url}/api/start-next`, { headers: { origin: url } })).json()) as { batches: never }).batches;
    async function settled(url: string, until: (items: Array<{ status: string }>) => boolean) {
      return settledBatch(url, (batch) => until(batch.items));
    }
    async function settledBatch(url: string, until: (batch: Awaited<ReturnType<typeof batches>>[number]) => boolean) {
      return vi.waitFor(async () => {
        const [batch] = await batches(url);
        expect(batch, 'The server should publish a batch').toBeDefined();
        expect(until(batch!), 'The batch should reach the requested state').toBe(true);
        return batch!;
      }, { timeout: 4000 });
    }
    const serveNext = (server: ServerT3) => serve({ startNextIntervalMs: 20, t3: server, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });

    it('hands off a batch of 3 as 3 separate threads, recorded with their tier', async () => {
      const { server, startThread, sessions } = liveT3();
      const running = await serveNext(server);
      try {
        const response = await post(running.url, '/api/repos/octo/one/start-next', {
          map: 5,
          cap: 4,
          tickets: [{ ticket: 11, tier: 'hard' }, { ticket: 12 }, { ticket: 13, tier: 'simple' }],
        });
        expect(response.status).toBe(202);
        const batch = await settled(running.url, (items) => items.every((item) => item.status === 'started'));
        expect(batch.items.map((item) => item.ticketNumber)).toEqual([11, 12, 13]);
        expect(startThread).toHaveBeenCalledTimes(3);
        expect(new Set(sessions.keys()).size).toBe(3);

        const status = (await (await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } })).json()) as { handOffs: Array<{ ticketNumber: number; tier: string; threadId: string }> };
        expect(status.handOffs.map((item) => [item.ticketNumber, item.tier]).sort()).toEqual([[11, 'hard'], [12, 'mid'], [13, 'simple']]);
        expect(new Set(status.handOffs.map((item) => item.threadId)).size).toBe(3);
      } finally {
        await closeServer(running.server);
      }
    });

    it('starts up to the cap, queues the rest and sends them back to next when stopped', async () => {
      const { server, startThread } = liveT3();
      const running = await serveNext(server);
      try {
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, cap: 1, tickets: [{ ticket: 11 }, { ticket: 12 }, { ticket: 13 }] });
        const batch = await settled(running.url, (items) => items.some((item) => item.status === 'started'));
        expect(batch.items.map((item) => item.status)).toEqual(['started', 'queued', 'queued']);
        expect(startThread).toHaveBeenCalledTimes(1);

        const stopped = await post(running.url, '/api/start-next/stop', { id: batch.id });
        expect(stopped.status).toBe(200);
        const [after] = await batches(running.url);
        expect(after?.status).toBe('stopped');
        expect(after?.items.map((item) => item.status)).toEqual(['started', 'back-to-next', 'back-to-next']);
        expect((await post(running.url, '/api/start-next/stop', { id: 'nope' })).status).toBe(404);
      } finally {
        await closeServer(running.server);
      }
    });

    it('skips a ticket with a live hand-off, a ticket that is no longer next and a repeat in another batch, saying why', async () => {
      const { server, startThread } = liveT3();
      const running = await serveNext(server);
      try {
        expect((await post(running.url, '/api/repos/octo/one/hand-off', { map: 5, ticket: 11 })).status).toBe(200);
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, cap: 4, tickets: [{ ticket: 11 }, { ticket: 14 }, { ticket: 12 }] });
        const batch = await settled(running.url, (items) => items.every((item) => item.status !== 'queued' && item.status !== 'starting'));
        expect(batch.items.map((item) => [item.ticketNumber, item.status, item.reason])).toEqual([
          [11, 'skipped', '#11 already has a hand-off in T3 Code. Open that thread instead of starting another.'],
          [14, 'skipped', '#14 is claimed, not next.'],
          [12, 'started', null],
        ]);
        expect(startThread).toHaveBeenCalledTimes(2);
      } finally {
        await closeServer(running.server);
      }
    });

    it('stops the batch on a usage-limit error and reports what went back to next', async () => {
      const { server, sessions } = liveT3();
      const failing: ServerT3 = {
        ...server,
        readHandOffSnapshot: async () => ({
          environmentId: 't3-env',
          origin: 'http://127.0.0.1:3773',
          snapshot: { threads: [...sessions].map(([id, status]) => ({ id, session: { status, ...(status === 'error' ? { lastError: 'Usage limit reached. Resets at 4:00 PM.' } : {}) } })) },
        }),
      };
      const running = await serveNext(failing);
      try {
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, cap: 1, tickets: [{ ticket: 11 }, { ticket: 12 }] });
        const batch = await settled(running.url, (items) => items.some((item) => item.status === 'started'));
        sessions.set('thread-1', 'error');
        const stopped = await settledBatch(running.url, (current) => current.status === 'stopped');
        expect(batch.status).toBe('running');
        expect(stopped.status).toBe('stopped');
        expect(stopped.stop).toMatchObject({ kind: 'usage-limit', ticketNumber: 11, resetsAt: '4:00 PM' });
        expect(stopped.items.map((item) => item.status)).toEqual(['started', 'back-to-next']);
      } finally {
        await closeServer(running.server);
      }
    });

    it('starts each Auto ticket on its chosen model and records the proposal, with an override as an override', async () => {
      const { server, startThread } = liveT3();
      const store = new HandOffStore({ filePath: null });
      const running = await serve({ startNextIntervalMs: 20, t3: server, handOffStore: store, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      const pick = (tier: string, model: string) => ({ tier, provider: 'codex', model, effort: null });
      const auto = (proposed: ReturnType<typeof pick>, final: ReturnType<typeof pick>) => ({ scoring: { version: 'rules-1', reason: 'touches 6 files' }, proposed, final, usage: { state: 'unknown', observedAt: null } });
      try {
        const response = await post(running.url, '/api/repos/octo/one/start-next', {
          map: 5,
          cap: 4,
          tickets: [
            { ticket: 11, tier: 'hard', model: { instanceId: 'codex', model: 'gpt-5.6-sol' }, auto: auto(pick('hard', 'gpt-5.6-sol'), pick('hard', 'gpt-5.6-sol')) },
            { ticket: 12, tier: 'simple', model: { instanceId: 'codex', model: 'gpt-5.6-luna' }, auto: auto(pick('hard', 'gpt-5.6-sol'), pick('simple', 'gpt-5.6-luna')) },
          ],
        });
        expect(response.status).toBe(202);
        await settled(running.url, (items) => items.every((item) => item.status === 'started'));

        const models = (startThread.mock.calls as unknown as Array<[{ title: string; model: { model: string } | null }]>).map(([input]) => [input.title, input.model?.model]);
        // The two threads start in parallel, so their order is not fixed.
        expect([...models].sort()).toEqual([['#11 Ticket 11', 'gpt-5.6-sol'], ['#12 Ticket 12', 'gpt-5.6-luna']]);

        const records = await store.list();
        const byTicket = (number: number) => records.find((record) => record.ticketNumber === number);
        expect(byTicket(11)).toMatchObject({ tier: 'hard', auto: { scoring: { reason: 'touches 6 files' }, overrides: [] } });
        expect(byTicket(12)).toMatchObject({ tier: 'simple', auto: { proposed: { tier: 'hard' }, final: { tier: 'simple' }, overrides: ['tier', 'model'] } });
      } finally {
        await closeServer(running.server);
      }
    });

    it('saves the paired predictions for a task, the ticket type the server read, and none for a prototype (#186)', async () => {
      const { server } = liveT3();
      const store = new HandOffStore({ filePath: null });
      const typed: WayfinderMap = { ...startMap, tickets: [ticketAt(11, { type: 'task' }), ticketAt(12, { type: 'prototype' })] };
      const running = await serve({ startNextIntervalMs: 20, t3: server, handOffStore: store, fetcher: async () => ({ maps: [typed], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      const method = (patch: Record<string, unknown> = {}) => ({ tier: 'mid', version: 'rules-1', rubric: null, rater: null, inputId: 'in-1', elapsedMs: 0.5, status: 'ok', tokens: null, cost: { kind: 'actual', usd: 0 }, ...patch });
      const pick = { tier: 'mid', provider: 'codex', model: 'gpt-5.6-terra', effort: null };
      const auto = {
        scoring: { version: 'rules-1', reason: 'touches 3 files' },
        proposed: pick,
        final: pick,
        usage: { state: 'unknown', observedAt: null },
        ticketType: 'research',
        selection: 'user',
        tierMapping: { mid: pick },
        calibration: { rules: method(), shadow: method({ tier: 'hard', version: 'model-1:gpt-5.6-luna', rubric: 'rubric-1', rater: { provider: 'codex', model: 'gpt-5.6-luna', effort: 'low' } }), proposedBy: 'logic', fallback: false },
      };
      try {
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, cap: 4, tickets: [{ ticket: 11, tier: 'mid', auto }, { ticket: 12, tier: 'mid', auto }] });
        await settled(running.url, (items) => items.every((item) => item.status === 'started'));
        const records = await store.list();
        const byTicket = (number: number) => records.find((record) => record.ticketNumber === number)?.auto;
        expect(byTicket(11)).toMatchObject({ ticketType: 'task', selection: 'user', tierMapping: { mid: { model: 'gpt-5.6-terra' } }, calibration: { shadow: { tier: 'hard', rater: { model: 'gpt-5.6-luna' } } } });
        expect(byTicket(12)).toMatchObject({ ticketType: 'prototype', calibration: null });
      } finally {
        await closeServer(running.server);
      }
    });

    it('confirms the reason for a model change, and refuses an unknown reason or change (#186)', async () => {
      const { server } = liveT3();
      const store = new HandOffStore({ filePath: null });
      const running = await serve({ startNextIntervalMs: 20, t3: server, handOffStore: store, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      try {
        expect((await post(running.url, '/api/hand-offs/model-change', { id: 'nope', at: '2026-10-01T00:00:00.000Z', reason: 'preference' })).status).toBe(404);
        expect((await post(running.url, '/api/hand-offs/model-change', { id: 'nope', at: '2026-10-01T00:00:00.000Z', reason: 'because' })).status).toBe(400);
        expect((await post(running.url, '/api/hand-offs/model-change', { id: 7, reason: 'preference' })).status).toBe(400);
      } finally {
        await closeServer(running.server);
      }
    });

    it('reports a provider as limited after a batch hit its usage limit, so Auto can avoid it', async () => {
      const { server, sessions } = liveT3();
      const failing: ServerT3 = {
        ...server,
        readHandOffSnapshot: async () => ({
          environmentId: 't3-env',
          origin: 'http://127.0.0.1:3773',
          snapshot: { threads: [...sessions].map(([id, status]) => ({ id, session: { status, ...(status === 'error' ? { lastError: 'Usage limit reached. Resets at 4:00 PM.' } : {}) } })) },
        }),
      };
      const running = await serveNext(failing);
      try {
        const usage = async () => ((await (await fetch(`${running.url}/api/provider-usage`, { headers: { origin: running.url } })).json()) as { providers: Record<string, { state: string; observedAt: string | null }> }).providers;
        expect(await usage()).toEqual({});
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, cap: 1, tickets: [{ ticket: 11, model: { instanceId: 'codex', model: 'gpt-5.6-sol' } }, { ticket: 12 }] });
        await settled(running.url, (items) => items.some((item) => item.status === 'started'));
        sessions.set('thread-1', 'error');
        await settledBatch(running.url, (current) => current.status === 'stopped');
        expect(await usage()).toEqual({ codex: { state: 'limited', observedAt: expect.any(String) as string } });
      } finally {
        await closeServer(running.server);
      }
    });

    describe('auto map (#182)', () => {
      const wasBlocked = (state: 'blocked' | 'frontier', numbers: number[]): MapRead => ({
        status: 'changed',
        etag: `W/"${state}"`,
        tickets: numbers.map((number) => ({ number, title: `Ticket ${String(number)}`, state, pullRequests: [] })),
        rateLimit: null,
        pollIntervalSeconds: null,
      });
      const noPullRequests = async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null });
      /** A watcher whose map has these tickets blocked on the first read and next from the second. */
      const watcherWhere = (numbers: number[]) => {
        const reads: MapRead[] = [wasBlocked('blocked', numbers), wasBlocked('frontier', numbers)];
        const readMap = vi.fn(async (): Promise<MapRead> => reads.shift() ?? { status: 'unchanged', rateLimit: null, pollIntervalSeconds: null });
        // GitHub shows them blocked too until the watcher's second read, so turning the map on finds nothing next yet.
        const fetcher = async () => ({
          maps: [{ ...startMap, tickets: startMap.tickets.map((item) => (readMap.mock.calls.length < 2 && item.state === 'frontier' ? { ...item, state: 'blocked' as const } : item)) }],
          warnings: [],
        });
        return { readMap, fetcher, mapWatcher: new MapWatcher({ readMap, readPullRequests: noPullRequests }, { intervalMs: 10 }) };
      };
      const autoMap = async (url: string, body: unknown = { repo: 'octo/one', map: 5, op: 'enable' }) => post(url, '/api/auto-map/map', body);
      const view = async (url: string) =>
        (await (await fetch(`${url}/api/auto-map`, { headers: { origin: url } })).json()) as {
          maps: Array<{ repo: string; mapNumber: number; enabled: boolean; tier: string; stop: { message: string; resetsAt: string | null } | null }>;
          settings: { cap: number | null };
          notices: Array<{ id: string; kind: string; ticketNumber: number }>;
        };

      it('starts a ticket that becomes next with no page open', async () => {
        const { server, startThread } = liveT3();
        const { mapWatcher, fetcher } = watcherWhere([12]);
        const running = await serve({ startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher, t3: server, fetcher, changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          // The page turns it on, then goes away. Nothing listens to the event stream from here on.
          expect((await autoMap(running.url)).status).toBe(200);
          const batch = await settledBatch(running.url, (current) => current.items.every((item) => item.status === 'started'));
          expect(batch.items.map((item) => item.ticketNumber)).toEqual([12]);
          expect(startThread).toHaveBeenCalledTimes(1);
          expect((await batches(running.url))[0]).toMatchObject({ auto: true });
          const status = (await (await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } })).json()) as { handOffs: Array<{ ticketNumber: number; tier: string }> };
          expect(status.handOffs.map((item) => [item.ticketNumber, item.tier])).toEqual([[12, 'mid']]);
        } finally {
          await closeServer(running.server);
        }
      });

      it('starts the tickets that were next already when the map is turned on', async () => {
        const { server, startThread } = liveT3();
        const running = await serve({ startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher: new MapWatcher({ readMap: async () => wasBlocked('frontier', [11, 12, 13]), readPullRequests: noPullRequests }, { intervalMs: 10 }), t3: server, fetcher: async () => ({ maps: [startMap], warnings: [] }), changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          expect((await autoMap(running.url)).status).toBe(200);
          const batch = await settledBatch(running.url, (current) => current.items.every((item) => item.status === 'started'));
          expect(batch.items.map((item) => item.ticketNumber)).toEqual([11, 12, 13]);
          expect(startThread).toHaveBeenCalledTimes(3);
        } finally {
          await closeServer(running.server);
        }
      });

      it('starts nothing for a map whose auto map is off, even while its map is read', async () => {
        const { server, startThread } = liveT3();
        const { readMap, mapWatcher, fetcher } = watcherWhere([12]);
        const running = await serve({ startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher, t3: server, fetcher, changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          // Something else watches the map, so it is read, but its auto map is off.
          let next!: () => void;
          const becameNext = new Promise<void>((resolve) => { next = resolve; });
          const stop = mapWatcher.watch('octo/one', 5, (event) => { if (event.type === 'ticket-next') next(); });
          await becameNext;
          expect(readMap).toHaveBeenCalledTimes(2);
          stop();
          expect(startThread).not.toHaveBeenCalled();
          expect(await batches(running.url)).toEqual([]);
        } finally {
          await closeServer(running.server);
        }
      });

      it('keeps going after a restart: a map that was on is watched again with no page', async () => {
        const store = memoryAutoMapStore();
        const first = await serve({ autoMapStore: store, t3, ...(({ mapWatcher, fetcher }) => ({ mapWatcher, fetcher }))(watcherWhere([12])) });
        try {
          await autoMap(first.url, { repo: 'octo/one', map: 5, op: 'enable', tier: 'hard' });
        } finally {
          await closeServer(first.server);
        }
        const { server, startThread } = liveT3();
        const { readMap, mapWatcher, fetcher } = watcherWhere([12]);
        const second = await serve({ autoMapStore: store, startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher, t3: server, fetcher, changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          expect((await view(second.url)).maps).toMatchObject([{ repo: 'octo/one', mapNumber: 5, enabled: true, tier: 'hard' }]);
          await vi.waitFor(() => expect(readMap).toHaveBeenCalled());
          // The first read is a baseline; the second shows the ticket next, which starts it.
          await settledBatch(second.url, (current) => current.items.every((item) => item.status === 'started'));
          expect(startThread).toHaveBeenCalledTimes(1);
        } finally {
          await closeServer(second.server);
        }
      });

      it('after a restart, watches nothing on a map archived since, and keeps its auto map on', async () => {
        const store = memoryAutoMapStore();
        const first = await serve({ autoMapStore: store, t3, ...(({ mapWatcher, fetcher }) => ({ mapWatcher, fetcher }))(watcherWhere([12])) });
        try {
          await autoMap(first.url, { repo: 'octo/one', map: 5, op: 'enable', tier: 'hard' });
        } finally {
          await closeServer(first.server);
        }
        const { server, startThread } = liveT3();
        const readMap = vi.fn(async (): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
        // The watcher also saved a baseline for the map before the restart.
        const saved = { repo: 'octo/one', mapNumber: 5, etag: null, tickets: [], history: [], pullRequestsRead: [], lastPolledAt: 0 };
        const stateStore = { load: async () => ({ nextEventId: 1, maps: [saved] }), save: vi.fn(async () => undefined) };
        const mapWatcher = new MapWatcher({ readMap, readPullRequests: noPullRequests }, { intervalMs: 10, stateStore });
        const archived = { ...startMap, settled: { reason: 'manual' as const, since: '2026-10-01T09:00:00.000Z' } };
        const second = await serve({ autoMapStore: store, startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher, t3: server, fetcher: async () => ({ maps: [archived], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          await vi.waitFor(() => expect(stateStore.save).toHaveBeenCalled());
          expect(stateStore.save).toHaveBeenLastCalledWith(expect.objectContaining({ maps: [] }));
          await new Promise((resolve) => setTimeout(resolve, 100));
          expect(readMap).not.toHaveBeenCalled();
          expect(startThread).not.toHaveBeenCalled();
          expect((await view(second.url)).maps).toMatchObject([{ repo: 'octo/one', mapNumber: 5, enabled: true, tier: 'hard' }]);
        } finally {
          await closeServer(second.server);
        }
      });

      it('after a restart with GitHub unreachable, watches nothing on a map the saved snapshot shows archived', async () => {
        const store = memoryAutoMapStore();
        const first = await serve({ autoMapStore: store, t3, ...(({ mapWatcher, fetcher }) => ({ mapWatcher, fetcher }))(watcherWhere([12])) });
        try {
          await autoMap(first.url, { repo: 'octo/one', map: 5, op: 'enable' });
        } finally {
          await closeServer(first.server);
        }
        const readMap = vi.fn(async (): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
        const mapWatcher = new MapWatcher({ readMap, readPullRequests: noPullRequests }, { intervalMs: 10 });
        // Idle-archived when it was saved: no hand-made choice says so.
        const saved: MapSnapshot = { repo: 'octo/one', fetchedAt: '2026-10-01T09:00:00.000Z', maps: [{ ...startMap, settled: { reason: 'idle', since: '2026-09-30T09:00:00.000Z' } }], hiddenMaps: 0, publicMaps: [], warnings: [] };
        const fetcher = vi.fn<RepositoryFetcher>(async () => { throw new Error('offline'); });
        const second = await serve({
          autoMapStore: store,
          mapWatcher,
          t3,
          fetcher,
          snapshotCache: { persistence: { load: async () => structuredClone(saved), save: async () => undefined }, identity: async () => 'github.com/octo' },
        });
        try {
          await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
          await new Promise((resolve) => setTimeout(resolve, 100));
          expect(readMap).not.toHaveBeenCalled();
          expect((await view(second.url)).maps).toMatchObject([{ repo: 'octo/one', mapNumber: 5, enabled: true }]);
        } finally {
          await closeServer(second.server);
        }
      });

      it.each([1, 4])('turns the map off on a later usage-limit error with cap %i, including a drained queue', async (cap) => {
        const { server, sessions } = liveT3();
        const limited: ServerT3 = {
          ...server,
          readHandOffSnapshot: async () => ({
            environmentId: 't3-env',
            origin: 'http://127.0.0.1:3773',
            snapshot: { threads: [...sessions].map(([id, status]) => ({ id, session: { status, ...(status === 'error' ? { lastError: 'Usage limit reached. Resets at 4:00 PM.' } : {}) } })) },
          }),
        };
        const desktop = vi.fn();
        const { readMap, mapWatcher, fetcher } = watcherWhere([11, 12]);
        const running = await serve({ startNextIntervalMs: 20, autoMapBatchMs: 5, mapWatcher, onDesktopNotification: desktop, t3: limited, fetcher, changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
        try {
          expect((await post(running.url, '/api/auto-map/settings', { cap })).status).toBe(200);
          await autoMap(running.url);
          await settledBatch(running.url, (current) => cap === 4 ? current.status === 'done' : current.items.some((item) => item.status === 'started'));
          sessions.set('thread-1', 'error');
          const stopped = await settledBatch(running.url, (current) => current.status === 'stopped');
          expect(stopped.items.map((item) => item.status)).toEqual(cap === 4 ? ['started', 'started'] : ['started', 'back-to-next']);

          await vi.waitFor(async () => expect((await view(running.url)).maps[0]?.enabled).toBe(false));
          const after = await view(running.url);
          expect(after.maps[0]).toMatchObject({ enabled: false, stop: { resetsAt: '4:00 PM' } });
          expect(after.notices).toEqual([expect.objectContaining({ kind: 'handOffError', ticketNumber: 11 })]);
          expect(desktop).toHaveBeenCalledTimes(1);
          expect(desktop).toHaveBeenCalledWith(expect.objectContaining({ kind: 'handOffError', repo: 'octo/one', mapNumber: 5, ticketNumber: 11 }));

          // It no longer watches the map, so the next ticket to become next starts nothing.
          const readsAtStop = readMap.mock.calls.length;
          await new Promise((resolve) => setTimeout(resolve, 60));
          expect(readMap.mock.calls.length).toBe(readsAtStop);
        } finally {
          await closeServer(running.server);
        }
      });

      it('keeps each map’s setting and the machine settings, and rejects what is not one', async () => {
        const running = await serve();
        try {
          expect((await view(running.url)).maps).toEqual([]);
          expect((await autoMap(running.url, { repo: 'octo/one', map: 5, op: 'enable', tier: 'hard' })).status).toBe(200);
          expect((await view(running.url)).maps).toMatchObject([{ repo: 'octo/one', mapNumber: 5, enabled: true, tier: 'hard' }]);
          expect((await autoMap(running.url, { repo: 'octo/one', map: 5, op: 'disable' })).status).toBe(200);
          expect((await view(running.url)).maps[0]?.enabled).toBe(false);

          expect((await autoMap(running.url, { repo: 'nope', map: 5, op: 'enable' })).status).toBe(400);
          expect((await autoMap(running.url, { repo: 'octo/one', map: 0, op: 'enable' })).status).toBe(400);
          expect((await autoMap(running.url, { repo: 'octo/one', map: 5, op: 'explode' })).status).toBe(400);

          expect((await post(running.url, '/api/auto-map/settings', { cap: 6, tierModels: { hard: { instanceId: 'codex', model: 'gpt-5.6-sol' } }, rater: { kind: 'logic' }, calibration: { kind: 'off' } })).status).toBe(200);
          expect((await view(running.url)).settings).toEqual({ cap: 6, tierModels: { hard: { instanceId: 'codex', model: 'gpt-5.6-sol' } }, rater: { kind: 'logic' }, calibration: { kind: 'off' } });
          expect((await post(running.url, '/api/auto-map/settings', { cap: 99 })).status).toBe(400);
        } finally {
          await closeServer(running.server);
        }
      });

      it('refuses a request from another origin', async () => {
        const running = await serve();
        try {
          const response = await fetch(`${running.url}/api/auto-map/map`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ repo: 'octo/one', map: 5, op: 'enable' }) });
          expect(response.status).toBe(403);
          expect((await view(running.url)).maps).toEqual([]);
        } finally {
          await closeServer(running.server);
        }
      });
    });

    it('reports a fresh Codex reading and a Claude status-line reading, and leaves a missing one unknown', async () => {
      const { server } = liveT3();
      const reset = Math.floor(Date.now() / 1000) + 3600;
      const codexLimits = vi.fn(async () => ({ accountId: 'acct-secret', rateLimits: { primary: { usedPercent: 100, resetsAt: reset }, secondary: { usedPercent: 12, resetsAt: reset } } }));
      const running = await serve({ t3: server, codexLimits, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      try {
        const read = async () => await (await fetch(`${running.url}/api/provider-usage`, { headers: { origin: running.url } })).text();
        const first = JSON.parse(await read()) as { providers: Record<string, { state: string; observedAt: string | null }> };
        expect(first.providers).toEqual({ codex: { state: 'limited', observedAt: expect.any(String) as string } });
        expect(Math.abs(Date.now() - Date.parse(first.providers['codex']?.observedAt ?? ''))).toBeLessThan(10_000);
        // A second read inside the freshness window reuses the reading.
        await read();
        expect(codexLimits).toHaveBeenCalledTimes(1);

        const claude = (payload: unknown) => post(running.url, '/api/provider-usage/claude', payload);
        await expect((await claude({ model: { display_name: 'Opus' } })).json()).resolves.toEqual({ recorded: false });
        await expect((await claude({ rate_limits: { five_hour: { used_percentage: 20, resets_at: reset } } })).json()).resolves.toEqual({ recorded: true });
        const body = await read();
        expect(JSON.parse(body)).toMatchObject({ providers: { claudeAgent: { state: 'available' } } });
        // Percentages and account IDs never reach the response.
        expect(body).not.toMatch(/acct-secret|usedPercent|used_percentage/);
      } finally {
        await closeServer(running.server);
      }
    });

    it('keeps a provider unknown when Codex cannot be read', async () => {
      const { server } = liveT3();
      const running = await serve({ t3: server, codexLimits: async () => { throw new Error('codex: not found'); }, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      try {
        const response = await fetch(`${running.url}/api/provider-usage`, { headers: { origin: running.url } });
        await expect(response.json()).resolves.toEqual({ providers: {} });
      } finally {
        await closeServer(running.server);
      }
    });

    it('rates tickets with the chosen model and says which could not be rated', async () => {
      const { server } = liveT3();
      const ratingRunner = vi.fn(async (_command: string, _args: readonly string[], input: string) => (input.includes('Title: Ticket 11') ? '{"tier":"hard","reason":"touches 6 files"}' : 'no idea'));
      const running = await serve({ t3: server, ratingRunner, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({ '/clone': '/clone' }, ['/clone']) });
      try {
        const rate = (body: unknown) => post(running.url, '/api/repos/octo/one/auto-rate', body);
        const response = await rate({ map: 5, tickets: [11, 12, 99], model: { instanceId: 'codex', model: 'gpt-5.6-luna' } });
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          ratings: [
            { ticket: 11, ok: true, rating: { tier: 'hard', reason: 'touches 6 files', by: 'model', version: 'model-1:gpt-5.6-luna' }, prediction: { tier: 'hard', status: 'ok', rubric: 'rubric-1' } },
            { ticket: 12, ok: false, error: 'gpt-5.6-luna did not answer with a tier', prediction: { tier: null, status: 'unparseable' } },
          ],
        });
        expect((await rate({ map: 5, tickets: [11] })).status).toBe(400);
        expect((await rate({ map: 6, tickets: [11], model: { instanceId: 'codex', model: 'm' } })).status).toBe(404);
      } finally {
        await closeServer(running.server);
      }
    });

    it('reads the map fresh for an auto map batch, so a ticket that only just became next starts', async () => {
      const { server, startThread } = liveT3();
      let reads = 0;
      const running = await serve({
        startNextIntervalMs: 20,
        t3: server,
        // The first read has #12 blocked, as the page's cached snapshot did before its blocker closed.
        fetcher: async () => {
          reads += 1;
          return { maps: [{ ...startMap, tickets: [ticketAt(11), ticketAt(12, reads === 1 ? { state: 'blocked', openBlockers: [3] } : {})] }], warnings: [] };
        },
        changeChecker: async () => true,
        workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
      });
      try {
        await post(running.url, '/api/repos/octo/one/start-next', { map: 5, tickets: [{ ticket: 12 }] });
        const plain = await settled(running.url, (items) => items.every((item) => item.status !== 'queued'));
        expect(plain.items.map((item) => [item.status, item.reason])).toEqual([['skipped', '#12 is blocked, not next.']]);

        const response = await post(running.url, '/api/repos/octo/one/start-next', { map: 5, auto: true, tickets: [{ ticket: 12, tier: 'mid' }] });
        expect(response.status).toBe(202);
        expect(((await response.json()) as { batch: { auto: boolean } }).batch.auto).toBe(true);
        await settledBatch(running.url, (batch) => batch.items.every((item) => item.status === 'started'));
        expect(startThread).toHaveBeenCalledTimes(1);
        expect((await batches(running.url))[0]).toMatchObject({ auto: true });
      } finally {
        await closeServer(running.server);
      }
    });

    it('refuses an auto map batch for an archived map, but not a start by hand', async () => {
      const { server } = liveT3();
      const archived = { ...startMap, settled: { reason: 'manual' as const, since: '2026-10-01T09:00:00.000Z' } };
      const mapWatcher = new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) });
      const running = await serve({ startNextIntervalMs: 20, t3: server, fetcher: async () => ({ maps: [archived], warnings: [] }), changeChecker: async () => true, workspaces: resolver({ '/clone': '/clone' }, ['/clone']), mapWatcher });
      try {
        const auto = await post(running.url, '/api/repos/octo/one/start-next', { map: 5, auto: true, tickets: [{ ticket: 12, tier: 'mid' }] });
        expect(auto.status).toBe(409);
        expect(((await auto.json()) as { error: string }).error).toBe('This map is archived.');
        expect(await batches(running.url)).toEqual([]);
        expect((await post(running.url, '/api/repos/octo/one/start-next', { map: 5, tickets: [{ ticket: 12 }] })).status).toBe(202);
      } finally {
        await closeServer(running.server);
      }
    });

    it('refuses an auto map batch for a map archived while its clone was looked up', async () => {
      const { server, startThread } = liveT3();
      const saved = new Map<number, { settled: boolean; at: string }>();
      const store = {
        choices: async () => Object.fromEntries(saved),
        set: async (_account: SettleAccount, _repo: string, mapNumber: number, choice: { settled: boolean; at: string }) => void saved.set(mapNumber, choice),
      };
      const workspaces = resolver({ '/clone': '/clone' }, ['/clone']);
      const resolve = workspaces.resolve.bind(workspaces);
      let looking: () => void = () => undefined;
      const lookingUp = new Promise<void>((done) => { looking = done; });
      let release: () => void = () => undefined;
      const released = new Promise<void>((done) => { release = done; });
      workspaces.resolve = async (repo) => {
        looking();
        await released;
        return resolve(repo);
      };
      const running = await serve({
        startNextIntervalMs: 20,
        t3: server,
        fetcher: async ({ choices }) => ({ maps: [{ ...startMap, settled: choices?.[5]?.settled === true ? { reason: 'manual', since: choices[5].at } : null }], warnings: [] }),
        changeChecker: async () => true,
        workspaces,
        settling: { account: async () => ({ host: 'github.com', login: 'octo' }), store },
        // Settling reads the map's pull requests; a stub reader keeps that off GitHub.
        mapWatcher: new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }),
      });
      try {
        await fetch(`${running.url}/api/repos/octo/one/snapshot`);
        const auto = post(running.url, '/api/repos/octo/one/start-next', { map: 5, auto: true, tickets: [{ ticket: 12, tier: 'mid' }] });
        await lookingUp;
        expect((await post(running.url, '/api/repos/octo/one/settle', { map: 5, settled: true })).status).toBe(200);
        release();
        expect((await auto).status).toBe(409);
        expect(await batches(running.url)).toEqual([]);
        expect(startThread).not.toHaveBeenCalled();
      } finally {
        await closeServer(running.server);
      }
    });

    it('starts no queued Auto map ticket once its map is archived', async () => {
      const { server, startThread, sessions } = liveT3();
      const saved = new Map<number, { settled: boolean; at: string }>();
      const running = await serve({
        startNextIntervalMs: 20,
        t3: server,
        fetcher: async ({ choices }) => ({ maps: [{ ...startMap, settled: choices?.[5]?.settled === true ? { reason: 'manual', since: choices[5].at } : null }], warnings: [] }),
        changeChecker: async () => true,
        workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
        settling: { account: async () => ({ host: 'github.com', login: 'octo' }), store: { choices: async () => Object.fromEntries(saved), set: async (_account, _repo, mapNumber, choice) => void saved.set(mapNumber, choice) } },
        mapWatcher: new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }),
      });
      try {
        await fetch(`${running.url}/api/repos/octo/one/snapshot`);
        expect((await post(running.url, '/api/repos/octo/one/start-next', { map: 5, auto: true, cap: 1, tickets: [{ ticket: 11, tier: 'mid' }, { ticket: 12, tier: 'mid' }] })).status).toBe(202);
        // #11 takes the only slot; #12 waits behind it while the map is archived.
        await settledBatch(running.url, (current) => current.items[0]?.status === 'started');
        expect((await post(running.url, '/api/repos/octo/one/settle', { map: 5, settled: true })).status).toBe(200);
        // #11's thread ends, freeing the slot.
        sessions.set('thread-1', 'error');
        const batch = await settledBatch(running.url, (current) => current.items.every((item) => item.status !== 'queued' && item.status !== 'starting'));
        expect(batch.items.map((item) => [item.ticketNumber, item.status, item.reason])).toEqual([[11, 'started', null], [12, 'skipped', 'This map is archived.']]);
        expect(startThread).toHaveBeenCalledTimes(1);
      } finally {
        await closeServer(running.server);
      }
    });

    it('needs a clone and at least one ticket on the map', async () => {
      const { server } = liveT3();
      const noClone = await serve({ t3: server, fetcher: async () => ({ maps: [startMap], warnings: [] }), workspaces: resolver({}, []) });
      try {
        expect((await post(noClone.url, '/api/repos/octo/one/start-next', { map: 5, tickets: [{ ticket: 11 }] })).status).toBe(409);
      } finally {
        await closeServer(noClone.server);
      }
      const running = await serveNext(server);
      try {
        expect((await post(running.url, '/api/repos/octo/one/start-next', { map: 5, tickets: [] })).status).toBe(400);
        expect((await post(running.url, '/api/repos/octo/one/start-next', { map: 5, tickets: [{ ticket: 99 }] })).status).toBe(400);
        expect((await post(running.url, '/api/repos/octo/one/start-next', { map: 6, tickets: [{ ticket: 11 }] })).status).toBe(404);
      } finally {
        await closeServer(running.server);
      }
    });
  });

  it('records a T3-down hand-off as untracked without failing the copy fallback', async () => {
    const steps = {
      startThread: async (): Promise<never> => {
        throw new Error('T3 Code is not running');
      },
      openApp: async (): Promise<never> => {
        throw new Error('desktop app is not running');
      },
      copy: async () => undefined,
    };
    const running = await serve({
      t3: { ...t3, steps: () => steps },
      workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
    });

    try {
      const handOffResponse = await fetch(`${running.url}/api/repos/octo/one/hand-off`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: running.url },
        body: JSON.stringify({ map: 5, ticket: 11 }),
      });
      await expect(handOffResponse.json()).resolves.toMatchObject({ rung: 'clipboard', handOffId: expect.any(String) });
      const statusResponse = await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } });
      await expect(statusResponse.json()).resolves.toMatchObject({
        t3: { available: false },
        handOffs: [{ status: 'untracked', stale: false, threadId: null }],
      });
    } finally {
      await closeServer(running.server);
    }
  });

  describe('Start a new map', () => {
    const newMap = (url: string, body: unknown) =>
      fetch(`${url}/api/repos/octo/one/new-map`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: url },
        body: JSON.stringify(body),
      });

    it('previews the prompt without touching the clipboard or T3 Code', async () => {
      const copy = vi.fn(async () => undefined);
      const startThread = vi.fn(async () => ({ threadId: 'thread', prompt: 'prompt' }));
      const running = await serve({ t3: { ...t3, steps: () => ({ startThread, openApp: async () => undefined, copy }) } });

      try {
        const response = await newMap(running.url, { goal: '  Build offline mode  ', preview: true });
        expect(response.status).toBe(200);
        const { prompt } = (await response.json()) as { prompt: string };
        expect(prompt).toContain('Start a new wayfinder map in octo/one.');
        expect(prompt).toContain('  Build offline mode');
        expect(copy).not.toHaveBeenCalled();
        expect(startThread).not.toHaveBeenCalled();
      } finally {
        await closeServer(running.server);
      }
    });

    it('requires a goal', async () => {
      const running = await serve();

      try {
        const response = await newMap(running.url, { goal: '   ' });
        expect(response.status).toBe(400);
        await expect(response.json()).resolves.toEqual({ error: 'Say what you want to accomplish first.' });
      } finally {
        await closeServer(running.server);
      }
    });

    it('will not start without a verified clone, but still returns the prompt to copy', async () => {
      const startThread = vi.fn(async () => ({ threadId: 'thread', prompt: 'prompt' }));
      const running = await serve({
        t3: { ...t3, steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }) },
        workspaces: resolver({}, []),
      });

      try {
        const response = await newMap(running.url, { goal: 'Build offline mode' });
        expect(response.status).toBe(409);
        await expect(response.json()).resolves.toMatchObject({
          error: 'Choose a local clone of octo/one before starting in T3 Code.',
          prompt: expect.stringContaining('Build offline mode') as unknown,
        });
        expect(startThread).not.toHaveBeenCalled();
      } finally {
        await closeServer(running.server);
      }
    });

    it('starts a planning thread in the verified clone with the new-map prompt', async () => {
      const startThread = vi.fn(async (input: { prompt: (worktree: null) => string }) => ({ threadId: 'thread-7', prompt: input.prompt(null) }));
      const running = await serve({
        t3: { ...t3, steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }) },
        workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
      });

      try {
        const response = await newMap(running.url, { goal: 'Build offline\nmode', tier: 'hard', model: { instanceId: 'codex', model: 'gpt' } });
        expect(response.status).toBe(200);
        const started = (await response.json()) as { handOffId: string };
        expect(started).toMatchObject({ rung: 'thread', threadId: 'thread-7', notice: null, handOffId: expect.any(String) });
        const handOffResponse = await fetch(`${running.url}/api/hand-offs`, { headers: { origin: running.url } });
        await expect(handOffResponse.json()).resolves.toMatchObject({
          handOffs: [{ id: started.handOffId, repo: 'octo/one', mapNumber: null, ticketNumber: null, title: 'Build offline\nmode', tier: 'hard', threadId: 'thread-7' }],
        });
        expect(startThread).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'New map: Build offline mode',
            workspaceRoot: '/clone',
            branch: 'wayfinder/new-map',
            model: { instanceId: 'codex', model: 'gpt' },
          }),
        );
        const [input] = startThread.mock.calls[0] ?? [];
        expect(input?.prompt(null)).toContain('Turn this into a map.');
      } finally {
        await closeServer(running.server);
      }
    });

    it('focuses T3 Code only for a known hand-off thread', async () => {
      const focus = vi.fn(async () => undefined);
      const startThread = vi.fn(async () => ({ threadId: 'thread-7', prompt: 'prompt' }));
      const running = await serve({
        t3: { ...t3, focus, steps: () => ({ startThread, openApp: async () => undefined, copy: async () => undefined }) },
        workspaces: resolver({ '/clone': '/clone' }, ['/clone']),
      });

      try {
        const startResponse = await newMap(running.url, { goal: 'Build offline mode' });
        const started = (await startResponse.json()) as { handOffId: string };
        const response = await fetch(`${running.url}/api/hand-offs/focus`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: running.url },
          body: JSON.stringify({ id: started.handOffId }),
        });
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toEqual({ opened: true });
        expect(focus).toHaveBeenCalledOnce();
      } finally {
        await closeServer(running.server);
      }
    });
  });
});

describe('progress panel endpoints', () => {
  it('serves the panel state and saves a choice for the signed-in user', async () => {
    const state: ProgressState = { login: 'octo', settings: DEFAULT_PROGRESS_SETTINGS, days: [0, 2], streak: 1, warning: null };
    const save = vi.fn(async (patch: unknown) => {
      if (typeof patch === 'object' && patch !== null && 'goal' in patch && patch.goal === 4) throw new ProgressError(400, 'Choose a goal of 3, 5, 8.');
      return { style: 'hex', goal: 5 } as const;
    });
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      homeLoader: async () => home,
      progress: { state: async () => state, save },
    });

    try {
      await expect(fetch(`${running.url}/api/progress`).then((response) => response.json())).resolves.toEqual(state);
      const post = (body: unknown) => fetch(`${running.url}/api/progress/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const saved = await post({ style: 'hex' });
      expect(saved.status).toBe(200);
      await expect(saved.json()).resolves.toEqual({ style: 'hex', goal: 5 });
      expect(save).toHaveBeenCalledWith({ style: 'hex' });
      const rejected = await post({ goal: 4 });
      expect(rejected.status).toBe(400);
      await expect(rejected.json()).resolves.toEqual({ error: 'Choose a goal of 3, 5, 8.' });
    } finally {
      await closeServer(running.server);
    }
  });
});

describe('following public maps', () => {
  function followingServer(login: string | null) {
    const saved = new Set<number>();
    const store = {
      follows: vi.fn(async () => [...saved]),
      set: vi.fn(async (_login: string, _repo: string, mapNumber: number, followed: boolean) => {
        if (followed) saved.add(mapNumber);
        else saved.delete(mapNumber);
        return [...saved];
      }),
    };
    // #7 is someone else's public map; it joins the list once followed.
    const fetcher = vi.fn<RepositoryFetcher>(async ({ viewer }) => {
      const followed = viewer?.follows.includes(7) === true;
      return {
        maps: followed ? [{ ...sampleMap, number: 7, author: 'drive-by', visibility: 'public' as const }] : [],
        hiddenMaps: followed ? 0 : 1,
        publicMaps: [{ number: 7, title: 'Theirs', url: 'https://github.com/octo/one/issues/7', author: 'drive-by', open: true, followed, progress: { completed: 1, total: 3 } }],
        warnings: [],
      };
    });
    const running = startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      following: { login: async () => login, store },
    });
    return { running, store };
  }

  const post = (url: string, body: unknown) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('follows and unfollows a public map for the signed-in login', async () => {
    const { running: started, store } = followingServer('octo');
    const running = await started;
    try {
      const followed = (await (await post(`${running.url}/api/repos/octo/one/follow`, { map: 7, followed: true })).json()) as MapSnapshot;
      expect(store.set).toHaveBeenCalledWith('octo', 'octo/one', 7, true);
      expect(followed.maps.map((map) => map.number)).toEqual([7]);
      expect(followed.publicMaps[0]?.followed).toBe(true);

      const unfollowed = (await (await post(`${running.url}/api/repos/octo/one/follow`, { map: 7, followed: false })).json()) as MapSnapshot;
      expect(unfollowed.maps).toEqual([]);
      expect(unfollowed.publicMaps[0]?.followed).toBe(false);
    } finally {
      await closeServer(running.server);
    }
  });

  it('refuses to follow a map that is not public, or with no one signed in', async () => {
    const { running: started, store } = followingServer('octo');
    const running = await started;
    try {
      expect((await post(`${running.url}/api/repos/octo/one/follow`, { map: 8, followed: true })).status).toBe(404);
      expect((await post(`${running.url}/api/repos/octo/one/follow`, { map: 'x', followed: true })).status).toBe(400);
      // Unfollowing works even when the map is no longer public.
      expect((await post(`${running.url}/api/repos/octo/one/follow`, { map: 8, followed: false })).status).toBe(200);
      expect(store.set).toHaveBeenCalledTimes(1);
    } finally {
      await closeServer(running.server);
    }
    const { running: anonymous } = followingServer(null);
    const signedOut = await anonymous;
    try {
      expect((await post(`${signedOut.url}/api/repos/octo/one/follow`, { map: 7, followed: true })).status).toBe(409);
    } finally {
      await closeServer(signedOut.server);
    }
  });
});

describe('settling maps', () => {
  function settlingServer(login: string | null, mapWatcher?: MapWatcher, givenStore?: SettleStore) {
    const saved = new Map<string, { settled: boolean; at: string }>();
    const store = givenStore ?? {
      choices: vi.fn(async (_account: SettleAccount, _repo: string) => Object.fromEntries([...saved].map(([key, choice]) => [Number(key), choice]))),
      set: vi.fn(async (_account: SettleAccount, _repo: string, mapNumber: number, choice: { settled: boolean; at: string }) => {
        saved.set(String(mapNumber), choice);
      }),
    };
    const fetcher = vi.fn<RepositoryFetcher>(async ({ choices }) => ({
      maps: [{ ...sampleMap, settled: choices?.[5]?.settled === true ? { reason: 'manual', since: choices[5].at } : null }],
      warnings: [],
    }));
    const running = startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher,
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      settling: { account: async () => (login === null ? null : { host: 'github.com', login }), store },
      ...(mapWatcher === undefined ? {} : { mapWatcher }),
    });
    return { running, store, fetcher };
  }

  const post = (url: string, body: unknown) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('stores a settle for the signed-in login and keeps it for the next read', async () => {
    const { running: started, store, fetcher } = settlingServer('octo');
    const running = await started;
    try {
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      const response = await post(`${running.url}/api/repos/octo/one/settle`, { map: 5, settled: true });
      expect(response.status).toBe(200);
      const body = (await response.json()) as { maps: WayfinderMap[] };
      expect(body.maps[0]?.settled).toMatchObject({ reason: 'manual' });
      expect(store.set).toHaveBeenCalledWith({ host: 'github.com', login: 'octo' }, 'octo/one', 5, expect.objectContaining({ settled: true }));

      // A fresh read, as after a restart, applies the stored choice.
      const refreshed = (await (await fetch(`${running.url}/api/repos/octo/one/snapshot?refresh=1`)).json()) as { maps: WayfinderMap[] };
      expect(refreshed.maps[0]?.settled).toMatchObject({ reason: 'manual' });
      expect(fetcher).toHaveBeenLastCalledWith(expect.objectContaining({ choices: { 5: expect.objectContaining({ settled: true }) } }));
    } finally {
      await closeServer(running.server);
    }
  });

  it('refuses a settle, and keeps the file, when settled.json cannot be read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wayfinder-settle-'));
    const path = join(dir, 'settled.json');
    await writeFile(path, '{"octo": ', 'utf8');
    const stub = new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) });
    const { running: started } = settlingServer('octo', stub, new SettleStore(path));
    const running = await started;
    try {
      const response = await post(`${running.url}/api/repos/octo/one/settle`, { map: 5, settled: true });
      expect(response.status).toBe(502);
      expect(((await response.json()) as { error: string }).error).toMatch(/^Could not save this choice: .*settled\.json can't be read\. Fix or remove the file, then try again\.$/);
      expect(await readFile(path, 'utf8')).toBe('{"octo": ');
      // No choices apply while it can't be read.
      const snapshot = (await (await fetch(`${running.url}/api/repos/octo/one/snapshot?refresh=1`)).json()) as { maps: WayfinderMap[] };
      expect(snapshot.maps[0]?.settled).toBeNull();
    } finally {
      await closeServer(running.server);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a settle with no one signed in or no map named', async () => {
    const { running: started } = settlingServer(null);
    const running = await started;
    try {
      expect((await post(`${running.url}/api/repos/octo/one/settle`, { map: 5, settled: true })).status).toBe(409);
      expect((await post(`${running.url}/api/repos/octo/one/settle`, { map: 'x', settled: true })).status).toBe(400);
      expect((await post(`${running.url}/api/repos/octo/one/settle`, { map: 5 })).status).toBe(400);
    } finally {
      await closeServer(running.server);
    }
  });

  it.each([
    ['the map page', '/api/repos/octo/one/events?map=5'],
    ['the inbox', '/api/events?watch=octo/one:5'],
  ])('opens no event stream from %s on an archived map while the start-up check is still reading', async (_, path) => {
    const autoMapStore = memoryAutoMapStore();
    const first = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, fetcher: async () => ({ maps: [sampleMap], warnings: [] }), homeLoader: async () => home, handOffStore: new HandOffStore({ filePath: null }), autoMapStore, mapWatcher: new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }) });
    await post(`${first.url}/api/auto-map/map`, { repo: 'octo/one', map: 5, op: 'enable' });
    await closeServer(first.server);

    const readMap = vi.fn(async (): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
    const mapWatcher = new MapWatcher({ readMap, readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }, { intervalMs: 10 });
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => { release = done; });
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      fetcher: async () => {
        await released;
        return { maps: [{ ...sampleMap, settled: { reason: 'manual', since: '2026-10-01T09:00:00.000Z' } }], warnings: [] };
      },
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      autoMapStore,
      mapWatcher,
    });
    try {
      const stream = fetch(`${running.url}${path}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(readMap).not.toHaveBeenCalled();
      release();
      const response = await stream;
      if (path.startsWith('/api/events')) {
        // The inbox's stream stays open for its other maps and says this one ended.
        const reader = response.body!.getReader();
        let text = '';
        while (!text.includes('watch-ended')) text += new TextDecoder().decode((await reader.read()).value);
        expect(text).toContain('event: watch-ended');
        void reader.cancel().catch(() => undefined);
      } else {
        expect(response.status).toBe(204);
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(readMap).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
  });

  it('watches no map from the inbox that was archived while another repository was still being checked', async () => {
    const autoMapStore = memoryAutoMapStore();
    const stub = () => new MapWatcher({ readMap: async () => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }), readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) });
    const first = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, fetcher: async () => ({ maps: [sampleMap], warnings: [] }), homeLoader: async () => home, handOffStore: new HandOffStore({ filePath: null }), autoMapStore, mapWatcher: stub() });
    await post(`${first.url}/api/auto-map/map`, { repo: 'octo/two', map: 5, op: 'enable' });
    await closeServer(first.server);

    const readMap = vi.fn(async (_repo: string, _mapNumber: number): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
    const mapWatcher = new MapWatcher({ readMap, readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }, { intervalMs: 10 });
    let release: () => void = () => undefined;
    const released = new Promise<void>((done) => { release = done; });
    const saved = new Map<number, { settled: boolean; at: string }>();
    const running = await startServer({
      config,
      repo: null,
      template: DEFAULT_TEMPLATE,
      workspaceRoot: null,
      t3,
      // octo/two's start-up read is held, so the stream waits on it.
      fetcher: async ({ repo, choices }) => {
        if (repo === 'octo/two') await released;
        return { maps: [{ ...sampleMap, settled: choices?.[5]?.settled === true ? { reason: 'manual', since: choices[5].at } : null }], warnings: [] };
      },
      homeLoader: async () => home,
      handOffStore: new HandOffStore({ filePath: null }),
      autoMapStore,
      mapWatcher,
      settling: {
        account: async () => ({ host: 'github.com', login: 'octo' }),
        store: { choices: async () => Object.fromEntries(saved), set: async (_account, _repo, mapNumber, choice) => void saved.set(mapNumber, choice) },
      },
    });
    try {
      await fetch(`${running.url}/api/repos/octo/one/snapshot`);
      const stream = fetch(`${running.url}/api/events?watch=octo/one:5&watch=octo/two:5`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect((await post(`${running.url}/api/repos/octo/one/settle`, { map: 5, settled: true })).status).toBe(200);
      release();
      const reader = (await stream).body!.getReader();
      let text = '';
      while (!text.includes('"octo/one"')) text += new TextDecoder().decode((await reader.read()).value);
      expect(text).toContain('event: watch-ended');
      void reader.cancel().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(readMap.mock.calls.filter(([repo]) => repo === 'octo/one')).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
  });

  it.each([
    ['the map page', '/api/repos/octo/one/events?map=5'],
    ['the inbox', '/api/events?watch=octo/one:5'],
  ])('checks the archive before watching from %s a map in a repository with no Auto map and nothing read yet', async (_, path) => {
    const readMap = vi.fn(async (): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
    const mapWatcher = new MapWatcher({ readMap, readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }, { intervalMs: 10 });
    const fetcher = vi.fn<RepositoryFetcher>(async () => ({ maps: [{ ...sampleMap, settled: { reason: 'manual', since: '2026-10-01T09:00:00.000Z' } }], warnings: [] }));
    const running = await startServer({ config, repo: null, template: DEFAULT_TEMPLATE, workspaceRoot: null, t3, fetcher, homeLoader: async () => home, handOffStore: new HandOffStore({ filePath: null }), mapWatcher });
    try {
      const response = await fetch(`${running.url}${path}`);
      if (path.startsWith('/api/events')) {
        const reader = response.body!.getReader();
        let text = '';
        while (!text.includes('watch-ended')) text += new TextDecoder().decode((await reader.read()).value);
        void reader.cancel().catch(() => undefined);
      } else {
        expect(response.status).toBe(204);
      }
      expect(fetcher).toHaveBeenCalledTimes(1);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(readMap).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
  });

  it('never watches a settled map', async () => {
    const readMap = vi.fn(async (): Promise<MapRead> => ({ status: 'unchanged', rateLimit: null, pollIntervalSeconds: null }));
    const mapWatcher = new MapWatcher({ readMap, readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }) }, { intervalMs: 10 });
    const { running: started } = settlingServer('octo', mapWatcher);
    const running = await started;
    try {
      await post(`${running.url}/api/repos/octo/one/settle`, { map: 5, settled: true });
      await fetch(`${running.url}/api/repos/octo/one/snapshot?refresh=1`);
      const response = await fetch(`${running.url}/api/repos/octo/one/events?map=5`);
      expect(response.status).toBe(204);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(readMap).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => {
        running.server.close(() => resolve());
        running.server.closeAllConnections();
      });
    }
  });
});
