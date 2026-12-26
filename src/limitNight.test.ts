import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memoryAutoMapStore } from './autoMapStore.js';
import { HandOffStore } from './handOffTracking.js';
import { MapWatcher } from './mapWatcher.js';
import type { ModelChoice } from './models.js';
import { DEFAULT_TEMPLATE, startServer } from './server.js';
import type { ServerT3 } from './server.js';
import type { Ticket, WayfinderMap } from './types.js';
import { WorkspaceResolver } from './workspaces.js';

/* The real server through a usage limit, against a T3 Code, a GitHub and a clock that are all made up. */

vi.mock('node:child_process', async (importOriginal) => {
  const refuse = (): never => { throw new Error('This test must not start a process.'); };
  return { ...await importOriginal<typeof import('node:child_process')>(), execFile: refuse, execFileSync: refuse, exec: refuse, execSync: refuse, spawn: refuse, spawnSync: refuse };
});
vi.mock('./handOffTracking.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./handOffTracking.js')>();
  return {
    ...actual,
    HandOffTracker: class extends actual.HandOffTracker {
      constructor(...[store, client, options]: ConstructorParameters<typeof actual.HandOffTracker>) {
        super(store, client, { lookupPullRequests: async () => [], lookupPullRequestState: async () => null, lookupTicketClosed: async () => null, ...options });
      }
    },
  };
});

const SOL: ModelChoice = { instanceId: 'codex', model: 'gpt-5.6-sol' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse('2026-10-01T22:00:00.000Z');

interface Run {
  id: string;
  status: 'running' | 'failed' | 'completed' | 'queued';
  startedAt: number;
}

interface Thread {
  id: string;
  ticket: number;
  worktree: string;
  runs: Run[];
  messages: string[];
  /** T3 Code's own "continue at the reset" for this thread. */
  armedFor?: number;
  /** The user marked it settled in T3 Code. */
  settled?: boolean;
}

/** T3 Code, GitHub and the agents. An agent claims its ticket after a minute and closes it after `work`. */
class World {
  readonly tickets = new Map<number, Ticket['state']>();
  readonly threads: Thread[] = [];
  readonly keys = new Set<string>();
  limit: { from: number; until: number; says: string } = { from: Infinity, until: Infinity, says: "You've hit your usage limit" };
  refuse = false;
  /** When T3 Code continues every stopped thread by itself. */
  resumesAt = Infinity;
  work = 12 * MINUTE;
  /** How often the server has read T3 Code. */
  reads = 0;

  constructor(numbers: readonly number[]) {
    for (const number of numbers) this.tickets.set(number, 'frontier');
  }

  private limited(at: number): boolean {
    return at >= this.limit.from && at < this.limit.until;
  }

  advance(): void {
    const now = Date.now();
    if (now >= this.resumesAt) {
      this.resumesAt = Infinity;
      for (const thread of this.threads) if (thread.runs.at(-1)?.status === 'failed') thread.runs.push({ id: `limit-resume:${thread.id}`, status: 'running', startedAt: now });
    }
    for (const thread of this.threads) {
      const run = thread.runs.at(-1);
      if (run?.status !== 'running') continue;
      const age = now - run.startedAt;
      if (this.limited(now)) {
        if (age >= 40_000 || run.startedAt < this.limit.from) run.status = 'failed';
      } else if (age >= this.work) {
        run.status = 'completed';
        this.tickets.set(thread.ticket, 'done');
      } else if (age >= MINUTE && this.tickets.get(thread.ticket) === 'frontier') this.tickets.set(thread.ticket, 'claimed');
    }
  }

  live(): number {
    return this.threads.filter((thread) => thread.runs.at(-1)?.status === 'running').length;
  }

  of(ticket: number): Thread[] {
    return this.threads.filter((thread) => thread.ticket === ticket);
  }

  row(thread: Thread): Record<string, unknown> {
    // T3 Code's list shows a failed run as the latest until the one queued behind it starts.
    const run = thread.runs.filter((candidate) => candidate.status !== 'queued').at(-1);
    return {
      id: thread.id,
      projectId: 'p',
      worktreePath: thread.worktree,
      pendingRuntimeRequest: null,
      latestRunId: run?.id ?? null,
      status: run?.status,
      settledAt: run?.status === 'completed' ? new Date().toISOString() : null,
      ...(run?.status === 'failed' ? { lastErrorClass: 'usage_limit', lastError: this.limit.says } : {}),
    };
  }

  t3(): ServerT3 {
    const startThread = async (input: { title: string }) => {
      const ticket = Number(/\d+/.exec(input.title)?.[0]);
      const id = `thread-${String(this.threads.length + 1)}`;
      const worktree = `/wt/${id}`;
      this.threads.push({ id, ticket, worktree, runs: [{ id: `${id}-run-1`, status: 'running', startedAt: Date.now() }], messages: [] });
      return { threadId: id, prompt: 'prompt', tracking: { environmentId: 'env', projectId: 'p', branch: `branch-${id}`, worktreePath: worktree } };
    };
    return {
      detect: async () => ({ origin: 'http://127.0.0.1:3773', pid: null, stateDir: '' }),
      models: async () => ({ providers: [{ instanceId: 'codex', name: 'Codex', ready: true, models: [{ slug: SOL.model, name: 'Sol', isDefault: true, effort: null }] }] }),
      projects: async () => [],
      steps: () => ({ startThread, openApp: async () => { throw new Error('No app here'); }, copy: async () => undefined }),
      readHandOffSnapshot: async () => {
        this.reads += 1;
        this.advance();
        return { environmentId: 'env', origin: 'http://127.0.0.1:3773', snapshot: { threads: this.threads.map((thread) => this.row(thread)) } };
      },
      subscribeShell: async () => () => undefined,
      readPhoneThread: async (threadId) => {
        const thread = this.threads.find((candidate) => candidate.id === threadId);
        if (thread === undefined) throw new Error('Thread not found');
        const last = thread.runs.at(-1);
        return {
          snapshotSequence: 1,
          projection: {
            runs: thread.runs.map((run, index) => ({ id: run.id, status: run.status, ordinal: index + 1 })),
            thread: { settledOverride: thread.settled === true ? 'settled' : null, limitRecovery: thread.armedFor === undefined ? null : { runId: last?.id, resetAt: new Date(thread.armedFor).toISOString(), autoResume: true } },
          },
        };
      },
      sendToThread: async (threadId, text, idKey) => {
        if (this.refuse) throw new Error('Thread is archived');
        const thread = this.threads.find((candidate) => candidate.id === threadId);
        if (thread === undefined) throw new Error('Thread not found');
        if (idKey !== undefined && this.keys.has(idKey)) return;
        if (idKey !== undefined) this.keys.add(idKey);
        thread.messages.push(text);
        thread.runs.push({ id: `${threadId}-run-${String(thread.runs.length + 1)}`, status: 'running', startedAt: Date.now() });
      },
    };
  }

  map(): WayfinderMap {
    this.advance();
    return {
      number: 5, title: 'Roadmap', url: 'https://github.com/octo/one/issues/5', body: '', open: true, author: 'octo', visibility: 'private',
      sections: { destination: '', notes: '', decisions: '', fog: '', outOfScope: '' },
      tickets: [...this.tickets].map(([number, state]) => ({
        number, title: `Ticket ${String(number)}`, url: `https://github.com/octo/one/issues/${String(number)}`, body: '', type: 'task', labels: [], open: state !== 'done',
        assignee: state === 'claimed' ? 'octo' : null, blockedBy: [], openBlockers: [], state, updatedAt: null,
      })),
      outside: [], criticalPath: { tickets: [], remaining: 0 }, stalled: [], pullRequests: [], settled: null, ticketsLoaded: true,
    };
  }
}

interface AutoMapReply {
  maps: Array<{ enabled: boolean; trying: boolean; wait: { at: string; known: boolean } | null }>;
  notices: Array<{ id: string }>;
}

describe('a night with a usage limit', () => {
  /** Every folder these tests made. */
  const directories: string[] = [];
  const servers: Server[] = [];
  const stores: HandOffStore[] = [];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START });
  });
  afterEach(async () => {
    for (const server of servers.splice(0)) await close(server);
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 100));
    // This waits its turn behind a save that was still under way.
    for (const store of stores.splice(0)) await store.acknowledge('none');
    await removeDirectories();
  });
  // A save that outlived its test makes its folder again, so look once more.
  afterAll(removeDirectories);

  async function removeDirectories(): Promise<void> {
    for (const directory of directories) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }

  async function close(server: Server): Promise<void> {
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  }

  /** `file` keeps the hand-offs on disk, as a restart needs. */
  async function night(numbers: readonly number[], { cap = 4, file = false } = {}) {
    const world = new World(numbers);
    const directory = file ? await mkdtemp(join(tmpdir(), 'wf-limit-')) : null;
    if (directory !== null) directories.push(directory);
    const store = memoryAutoMapStore();
    let url = '';
    const post = async (path: string, body: unknown): Promise<void> => {
      const response = await fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) });
      expect(response.status).toBe(200);
    };
    const get = async (path: string): Promise<unknown> => (await fetch(`${url}${path}`, { headers: { origin: url } })).json();
    const boot = async (): Promise<void> => {
      const handOffStore = new HandOffStore({ filePath: directory === null ? null : join(directory, 'hand-offs.json') });
      stores.push(handOffStore);
      const running = await startServer({
        config: { repo: null, cwd: process.cwd(), port: 0, host: '127.0.0.1', mapLabel: 'wayfinder:map', typePrefix: 'wayfinder:', promptFile: null, open: false },
        repo: null,
        template: DEFAULT_TEMPLATE,
        workspaceRoot: null,
        t3: world.t3(),
        fetcher: async () => ({ maps: [world.map()], warnings: [] }),
        repoLister: async () => ['octo/one'],
        accountReader: async () => ({ status: 'ready', host: 'github.com', login: 'octo', accounts: ['octo'], missingScopes: [], tokenSource: 'keyring', message: null }),
        changeChecker: async () => true,
        codexLimits: async () => { throw new Error('No reading'); },
        workspaces: new WorkspaceResolver({ knownProjects: async () => ['/clone'], verify: async (path) => path, readRemembered: async () => ({}), writeRemembered: async () => undefined }),
        mapWatcher: new MapWatcher({
          readMap: async (_repo, _map, etag) => {
            const tickets = world.map().tickets.map(({ number, title, state }) => ({ number, title, state, pullRequests: [] }));
            const now = JSON.stringify(tickets);
            return now === etag ? { status: 'unchanged', rateLimit: null, pollIntervalSeconds: null } : { status: 'changed', etag: now, tickets, rateLimit: null, pollIntervalSeconds: null };
          },
          readPullRequests: async () => ({ byTicket: new Map(), lastCommits: new Map(), rateLimit: null }),
        }, { intervalMs: 5 }),
        handOffStore,
        autoMapStore: store,
        autoMapBatchMs: 2,
        autoMapWaitCheckMs: 5,
        startNextIntervalMs: 5,
      });
      servers.push(running.server);
      url = running.url;
    };
    await boot();
    await post('/api/auto-map/settings', { cap, tierModels: { mid: SOL } });
    await post('/api/auto-map/map', { repo: 'octo/one', map: 5, op: 'enable', tier: 'mid', resumeAfterLimits: true });

    const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
    /** The clock races ahead of a busy computer, so let the server finish what it is doing before it moves on. */
    const settle = async (): Promise<void> => {
      const reads = world.reads;
      for (let look = 0; look < 400; look += 1) {
        await pause(5);
        const { batches } = (await get('/api/start-next')) as { batches: Array<{ status: string; items: Array<{ status: string }> }> };
        const starting = batches.some((batch) => batch.items.some((item) => item.status === 'starting'));
        const waiting = (await store.load()).maps[0]?.wait != null;
        if (!starting && (world.reads >= reads + 3 || waiting || world.live() === 0) && look >= 2) return;
      }
      throw new Error('The server is stuck.');
    };
    /** Until the clock reads this many milliseconds after the start. A wait with nothing running is skipped over. */
    const until = async (end: number, step = 30_000): Promise<void> => {
      await pause(60);
      while (Date.now() < START + end && [...world.tickets.values()].some((state) => state !== 'done')) {
        const entry = (await store.load()).maps[0];
        const due = entry?.wait === undefined || entry.wait === null ? null : Date.parse(entry.wait.at);
        vi.setSystemTime(world.live() === 0 && due !== null && due > Date.now() ? Math.min(due + 1000, START + end) : Date.now() + step);
        await settle();
      }
    };
    const restart = async (): Promise<void> => {
      for (const server of servers.splice(0)) await close(server);
      await boot();
    };
    const autoMap = async (): Promise<AutoMapReply> => (await get('/api/auto-map')) as AutoMapReply;
    const handOffs = async (): Promise<Array<{ ticketNumber: number; status: string }>> => ((await get('/api/hand-offs')) as { handOffs: Array<{ ticketNumber: number; status: string }> }).handOffs;
    const batch = async () => ((await get('/api/start-next')) as { batches: Array<{ items: Array<{ ticketNumber: number; status: string; reason: string | null; continues?: string }> }> }).batches[0];
    const counts = () => ({ threads: world.threads.length, worktrees: new Set(world.threads.map((thread) => thread.worktree)).size, done: [...world.tickets.values()].filter((state) => state === 'done').length });
    return { world, until, restart, post, get, autoMap, handOffs, batch, counts };
  }

  const limitAfter = (from: number, until: number, says = "You've hit your usage limit") => ({ from: START + from, until: START + until, says });

  describe.each([
    { name: 'a spend limit for 2 hours before any ticket was claimed', tickets: 6, limit: limitAfter(0, 2 * HOUR), hours: 4 },
    { name: 'a spend limit for 2 hours with every ticket claimed', tickets: 4, limit: limitAfter(10 * MINUTE, 2 * HOUR), hours: 4 },
    { name: 'a spend limit for 4 hours with 4 of 6 tickets claimed', tickets: 6, limit: limitAfter(10 * MINUTE, 4 * HOUR), hours: 6 },
    { name: 'a weekly limit 16 hours off that says when it resets, with 4 of 6 tickets claimed', tickets: 6, limit: limitAfter(10 * MINUTE, 16 * HOUR, "You've hit your weekly limit · resets in 16 hours"), hours: 18 },
  ])('$name', ({ tickets, limit, hours }) => {
    it('opens one thread and one worktree for each ticket, tries one ticket at a check, and finishes them all', async () => {
      const h = await night(Array.from({ length: tickets }, (_, index) => 11 + index));
      h.world.limit = limit;
      await h.until(limit.until - START - 1);
      const runs = h.world.threads.flatMap((thread) => thread.runs.map((run) => run.startedAt)).filter((at) => at > limit.from + 2 * MINUTE).sort((x, y) => x - y);
      const checks = Math.floor((limit.until - limit.from) / (30 * MINUTE));
      expect(runs.length).toBeLessThanOrEqual(checks);
      for (const [index, at] of runs.entries()) if (index > 0) expect(at - (runs[index - 1] ?? 0)).toBeGreaterThan(25 * MINUTE);
      await h.until(hours * HOUR);
      expect(h.counts()).toEqual({ threads: tickets, worktrees: tickets, done: tickets });
    }, 120_000);
  });

  const CLAIMED = [11, 12, 13, 14];
  /** Four tickets are claimed when the limit hits, and T3 Code says it lasts until about two hours after the start. */
  const known = () => limitAfter(10 * MINUTE, 115 * MINUTE, "You've hit your 5-hour limit · resets in 110 minutes");
  const messages = (world: World) => world.threads.map((thread) => thread.messages.length);

  it('continues claimed tickets within the cap, before anything new, in the threads they had', async () => {
    const h = await night([...CLAIMED, 15]);
    h.world.limit = known();
    await h.until(HOUR);
    expect(h.counts()).toEqual({ threads: 4, worktrees: 4, done: 0 });
    expect((await h.autoMap()).notices).toHaveLength(1);
    await h.post('/api/auto-map/settings', { cap: 2 });
    let most = 0;
    for (let minute = 116; minute < 240; minute += 1) {
      await h.until(minute * MINUTE);
      most = Math.max(most, h.world.live());
      if (h.counts().done > 0 && most === 2) expect((await h.autoMap()).notices).toEqual([]);
    }
    expect(most).toBe(2);
    expect(messages(h.world)).toEqual([1, 1, 1, 1, 0]);
    expect(h.world.threads[0]?.messages[0]).toBe('The usage limit has reset. Continue this ticket from where you stopped. Check git status first and keep the work already there.');
    const order = h.world.threads.map((thread) => ({ ticket: thread.ticket, at: thread.runs.at(-1)?.startedAt ?? 0 })).sort((a, b) => a.at - b.at);
    expect(order.at(-1)?.ticket).toBe(15);
    expect(h.counts()).toEqual({ threads: 5, worktrees: 5, done: 5 });
  }, 120_000);

  it('leaves a thread alone that somebody or T3 Code already continued', async () => {
    const h = await night(CLAIMED);
    h.world.limit = known();
    await h.until(116 * MINUTE);
    const [running, queued, armed] = h.world.threads;
    running?.runs.push({ id: 'by-hand', status: 'running', startedAt: Date.now() });
    queued?.runs.push({ id: 'waiting', status: 'queued', startedAt: Date.now() });
    if (armed !== undefined) armed.armedFor = START + 125 * MINUTE;
    await h.until(130 * MINUTE);
    expect(messages(h.world)).toEqual([0, 0, 0, 1]);
    expect(h.world.threads).toHaveLength(4);
    const reasons = new Map((await h.batch())?.items.map((item) => [item.ticketNumber, item.reason]));
    expect(reasons.get(12)).toBe('Its thread already has a message waiting.');
    expect(reasons.get(13)).toBe('T3 Code continues its thread by itself.');
  }, 120_000);

  it('takes on the threads T3 Code continued first, posts nothing, and starts new work in the slots left', async () => {
    const h = await night([...CLAIMED, 15]);
    h.world.limit = known();
    h.world.resumesAt = START + 121 * MINUTE;
    await h.until(125 * MINUTE);
    expect((await h.handOffs()).map((item) => item.status)).toEqual(['running', 'running', 'running', 'running']);
    expect((await h.batch())?.items.map((item) => [item.ticketNumber, item.status])).toEqual([[11, 'started'], [12, 'started'], [13, 'started'], [14, 'started'], [15, 'queued']]);
    await h.until(130 * MINUTE);
    expect(await h.autoMap()).toMatchObject({ notices: [], maps: [{ enabled: true, trying: false }] });
    expect(h.world.live()).toBe(4);
    await h.until(3 * HOUR);
    expect(messages(h.world)).toEqual([0, 0, 0, 0, 0]);
    expect(h.counts()).toEqual({ threads: 5, worktrees: 5, done: 5 });
  }, 120_000);

  it('waits again when the threads T3 Code continued hit the limit again at once', async () => {
    const h = await night([...CLAIMED, 15]);
    h.world.limit = { ...known(), until: START + 126 * MINUTE };
    h.world.resumesAt = START + 121 * MINUTE;
    await h.until(125 * MINUTE);
    expect((await h.autoMap()).maps[0]).toMatchObject({ enabled: false, trying: false });
    expect((await h.autoMap()).maps[0]?.wait).not.toBeNull();
    expect(messages(h.world)).toEqual([0, 0, 0, 0]);
    await h.until(8 * HOUR);
    expect(messages(h.world)).toEqual([1, 1, 1, 1, 0]);
    expect(h.counts()).toEqual({ threads: 5, worktrees: 5, done: 5 });
  }, 120_000);

  it('leaves a thread that refuses the message failed, and opens no second one', async () => {
    const h = await night([...CLAIMED, 15]);
    h.world.limit = known();
    await h.until(HOUR);
    h.world.refuse = true;
    await h.until(150 * MINUTE);
    expect(h.world.of(11)).toHaveLength(1);
    expect(h.counts().threads).toBe(5);
    const statuses = new Map((await h.handOffs()).map((item) => [item.ticketNumber, item.status]));
    expect(CLAIMED.map((ticket) => statuses.get(ticket))).toEqual(['failed', 'failed', 'failed', 'failed']);
    expect((await h.batch())?.items[0]).toMatchObject({ ticketNumber: 11, status: 'failed', reason: 'Its thread did not take the message (Thread is archived).' });
    // The ticket that was next still starts.
    expect(h.world.tickets.get(15)).toBe('done');
  }, 120_000);

  it('posts nothing to a thread the user settled, and says it was not continued', async () => {
    const h = await night(CLAIMED);
    h.world.limit = known();
    await h.until(HOUR);
    const [settled] = h.world.threads;
    if (settled !== undefined) settled.settled = true;
    await h.until(130 * MINUTE);
    expect(messages(h.world)).toEqual([0, 1, 1, 1]);
    expect(h.world.threads).toHaveLength(4);
    expect((await h.batch())?.items[0]).toMatchObject({ ticketNumber: 11, status: 'failed', continues: expect.any(String), reason: 'Its thread is settled in T3 Code.' });
  }, 120_000);

  it('continues the same threads after the app restarted during the wait', async () => {
    const h = await night(CLAIMED, { file: true });
    h.world.limit = known();
    await h.until(HOUR);
    await h.restart();
    await h.until(3 * HOUR);
    expect(messages(h.world)).toEqual([1, 1, 1, 1]);
    expect(h.counts()).toEqual({ threads: 4, worktrees: 4, done: 4 });
  }, 120_000);

  it('continues the same threads once more after a second limit cut them off', async () => {
    const h = await night(CLAIMED);
    h.world.limit = known();
    await h.until(129 * MINUTE);
    expect(messages(h.world)).toEqual([1, 1, 1, 1]);
    expect((await h.handOffs()).map((item) => item.status)).toEqual(['running', 'running', 'running', 'running']);
    h.world.limit = limitAfter(129 * MINUTE, 180 * MINUTE, "You've hit your 5-hour limit · resets in 55 minutes");
    await h.until(140 * MINUTE);
    expect((await h.autoMap()).maps[0]?.wait).toMatchObject({ known: true });
    await h.until(5 * HOUR);
    expect(messages(h.world)).toEqual([2, 2, 2, 2]);
    expect(h.counts()).toEqual({ threads: 4, worktrees: 4, done: 4 });
  }, 120_000);
});
