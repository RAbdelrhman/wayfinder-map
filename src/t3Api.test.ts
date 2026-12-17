import { describe, expect, it, vi } from 'vitest';

import { T3Api, followUpCommand, followUpTarget, linkedIssueThread, parseServerCommand, samePath, threadAppLink, threadCommands, threadDefaults } from './t3Api.js';
import type { T3Snapshot, T3Thread } from './t3Api.js';

describe('parseServerCommand', () => {
  it('reads a quoted Windows executable and its script', () => {
    const line =
      '"C:\\Programs\\t3code\\T3 Code (Nightly).exe" C:\\Programs\\t3code\\resources\\server.asar\\apps\\server\\dist\\bin.mjs --bootstrap-fd 3';
    expect(parseServerCommand(line)).toEqual({
      exe: 'C:\\Programs\\t3code\\T3 Code (Nightly).exe',
      script: 'C:\\Programs\\t3code\\resources\\server.asar\\apps\\server\\dist\\bin.mjs',
    });
  });

  it('uses the known executable to split an unquoted path with spaces', () => {
    const exe = '/Applications/T3 Code.app/Contents/MacOS/T3 Code';
    const line = `${exe} /Applications/T3 Code.app/Contents/Resources/server.asar/apps/server/dist/bin.mjs --bootstrap-fd 3`;
    expect(parseServerCommand(line, exe)).toEqual({
      exe,
      script: '/Applications/T3 Code.app/Contents/Resources/server.asar/apps/server/dist/bin.mjs',
    });
  });

  it('skips a --require preload ahead of the script', () => {
    const line =
      '"C:\\Programs\\t3code\\T3 Code (Nightly).exe" --require C:\\Programs\\t3code\\resources\\app.asar\\apps\\desktop\\dist-electron\\compileCache.cjs C:\\Programs\\t3code\\resources\\server.asar\\apps\\server\\dist\\bin.mjs --bootstrap-fd 3';
    expect(parseServerCommand(line)).toEqual({
      exe: 'C:\\Programs\\t3code\\T3 Code (Nightly).exe',
      script: 'C:\\Programs\\t3code\\resources\\server.asar\\apps\\server\\dist\\bin.mjs',
    });
  });

  it('skips an unquoted preload path with spaces', () => {
    const exe = '/Applications/T3 Code.app/Contents/MacOS/T3 Code';
    const line = `${exe} -r /Applications/T3 Code.app/Contents/Resources/app.asar/compileCache.cjs /Applications/T3 Code.app/Contents/Resources/server.asar/apps/server/dist/bin.mjs --bootstrap-fd 3`;
    expect(parseServerCommand(line, exe)).toEqual({
      exe,
      script: '/Applications/T3 Code.app/Contents/Resources/server.asar/apps/server/dist/bin.mjs',
    });
  });

  it('handles a plain node server', () => {
    expect(parseServerCommand('node /usr/lib/node_modules/t3/dist/bin.mjs serve')).toEqual({
      exe: 'node',
      script: '/usr/lib/node_modules/t3/dist/bin.mjs',
    });
  });

  it('gives up when there is no script', () => {
    expect(parseServerCommand('/usr/bin/t3code --flag')).toBeNull();
  });
});

describe('samePath', () => {
  it('ignores case and separators on Windows', () => {
    expect(samePath('C:/Users/A/repo/', 'c:\\users\\a\\repo', 'win32')).toBe(true);
  });

  it('respects case on Linux', () => {
    expect(samePath('/home/a/Repo', '/home/a/repo', 'linux')).toBe(false);
  });
});

const thread = (overrides: Partial<T3Thread>): T3Thread => ({
  projectId: 'p1',
  modelSelection: { instanceId: 'codex', model: 'm-old' },
  runtimeMode: 'full-access',
  interactionMode: 'default',
  createdAt: '2026-09-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('threadDefaults', () => {
  it("prefers the project's default model", () => {
    const snapshot: T3Snapshot = {
      projects: [{ id: 'p1', workspaceRoot: '/r', defaultModelSelection: { model: 'fixed' }, deletedAt: null }],
      threads: [thread({})],
    };
    expect(threadDefaults(snapshot, 'p1')?.modelSelection).toEqual({ model: 'fixed' });
  });

  it("takes the newest thread's model in the project, then anywhere", () => {
    const snapshot: T3Snapshot = {
      projects: [{ id: 'p1', workspaceRoot: '/r', defaultModelSelection: null, deletedAt: null }],
      threads: [
        thread({ modelSelection: { model: 'p1-new' }, createdAt: '2026-09-02T00:00:00.000Z', runtimeMode: 'approval-required' }),
        thread({ projectId: 'p2', modelSelection: { model: 'p2-newest' }, createdAt: '2026-09-03T00:00:00.000Z' }),
        thread({ modelSelection: { model: 'p1-deleted' }, createdAt: '2026-09-04T00:00:00.000Z', deletedAt: '2026-09-05T00:00:00.000Z' }),
      ],
    };
    expect(threadDefaults(snapshot, 'p1')).toEqual({
      modelSelection: { model: 'p1-new' },
      runtimeMode: 'approval-required',
      interactionMode: 'default',
    });
    expect(threadDefaults(snapshot, null)?.modelSelection).toEqual({ model: 'p2-newest' });
  });

  it('puts a picked model first, and T3 Code’s own default after the project’s', () => {
    const snapshot: T3Snapshot = {
      projects: [{ id: 'p1', workspaceRoot: '/r', defaultModelSelection: null, deletedAt: null }],
      threads: [thread({})],
    };
    expect(threadDefaults(snapshot, 'p1', { chosen: { model: 'picked' }, globalDefault: { model: 'global' } })?.modelSelection).toEqual({
      model: 'picked',
    });
    expect(threadDefaults(snapshot, 'p1', { globalDefault: { model: 'global' } })?.modelSelection).toEqual({ model: 'global' });
  });

  it('has nothing to offer on a fresh install', () => {
    expect(threadDefaults({ projects: [], threads: [] }, null)).toBeNull();
  });
});

describe('threadCommands', () => {
  const defaults = { modelSelection: { model: 'm' }, runtimeMode: 'full-access', interactionMode: 'default' };
  it('gives the agent the exact newly created thread destination before its first turn', () => {
    const { threadId, start } = threadCommands({ projectId: 'p1', title: 't', prompt: 'hello', defaults, worktree: null, environmentId: 'env-1' });
    expect(start).toMatchObject({ message: { text: expect.stringContaining(`[Open thread in T3 Code](t3code://threads/env-1/${threadId})`) } });
    expect(start).toMatchObject({ message: { text: expect.stringContaining('Include this exact link when work is ready or needs the user.') } });
  });

  it('creates the thread on its worktree, then starts the first turn', () => {
    const { threadId, create, start } = threadCommands({
      projectId: 'p1',
      title: '#12 Do it',
      prompt: 'hello',
      defaults,
      worktree: { branch: 'wayfinder/12-do-it', path: '/t3/worktrees/repo/wayfinder-12-do-it' },
      now: '2026-09-18T00:00:00.000Z',
    });

    expect(create).toMatchObject({
      type: 'thread.create',
      threadId,
      projectId: 'p1',
      title: '#12 Do it',
      modelSelection: { model: 'm' },
      runtimeMode: 'full-access',
      interactionMode: 'default',
      branch: 'wayfinder/12-do-it',
      worktreePath: '/t3/worktrees/repo/wayfinder-12-do-it',
      createdAt: '2026-09-18T00:00:00.000Z',
    });
    expect(start).toMatchObject({
      type: 'thread.turn.start',
      threadId,
      message: { role: 'user', text: 'hello', attachments: [] },
      runtimeMode: 'full-access',
      interactionMode: 'default',
    });
    expect(start['bootstrap']).toBeUndefined();
  });

  it('runs in the project checkout when there is no worktree', () => {
    const { create } = threadCommands({ projectId: 'p1', title: 't', prompt: 'p', defaults, worktree: null });
    expect(create).toMatchObject({ branch: null, worktreePath: null });
  });
});

describe('T3 protocol compatibility', () => {
  it.each([1, 2])('uses protocol %i snapshot and dispatch transports', async (version) => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: version });
    const snapshot = { projects: [{ id: 'p1' }], threads: [], archivedThreads: [{ id: 'archived', projectId: 'p1', createdAt: '2026-10-07T12:00:00Z', modelSelection: { model: 'existing' } }] };
    const request = vi.spyOn(api as unknown as { request(path: string, body?: unknown): Promise<unknown> }, 'request').mockResolvedValue(snapshot);
    const rpc = vi.spyOn(api, 'rpc').mockResolvedValue({});
    const result = await api.snapshot();
    expect(request).toHaveBeenCalledWith(version === 2 ? '/api/orchestration/shell' : '/api/orchestration/snapshot', ...(version === 2 ? [undefined, false, 20_000] : []));
    if (version === 2) {
      expect(result.projects[0]?.deletedAt).toBeNull();
      expect(result.threads[0]?.deletedAt).toBeNull();
      expect(threadDefaults(result, 'p1')?.modelSelection).toEqual({ model: 'existing' });
    }
    const create = { type: 'thread.create', threadId: 't1' };
    await api.dispatch(create);
    if (version === 2) expect(rpc).toHaveBeenLastCalledWith('orchestration.dispatchCommand', { ...create, createdBy: 'user', creationSource: 'web' });
    else expect(request).toHaveBeenLastCalledWith('/api/orchestration/dispatch', create);
    const start = { type: 'thread.turn.start', threadId: 't1', commandId: 'c1', modelSelection: { model: 'm1' }, message: { messageId: 'm1', role: 'user', text: 'goal', attachments: [] } };
    await api.dispatch(start);
    if (version === 2) expect(rpc).toHaveBeenLastCalledWith('orchestration.dispatchCommand', {
      type: 'message.dispatch', threadId: 't1', commandId: 'c1', modelSelection: { model: 'm1' },
      createdBy: 'user', creationSource: 'web',
      messageId: 'm1', text: 'goal', attachments: [], dispatchMode: { type: 'start_immediately' },
    });
    else expect(request).toHaveBeenLastCalledWith('/api/orchestration/dispatch', start);
    const project = { type: 'project.create', projectId: 'p2' };
    await api.dispatch(project);
    expect(request).toHaveBeenLastCalledWith(version === 2 ? '/api/projects/mutate' : '/api/orchestration/dispatch', project);
  });

  it.each(['text/html', 'text/plain', 'application/json'])('sends the v2 shell protocol header and explains HTML with %s', async (contentType) => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: 2 });
    vi.spyOn(api as unknown as { issue(): Promise<{ token: string }> }, 'issue').mockResolvedValue({ token: 'test-token' });
    const fetchMock = vi.fn().mockResolvedValue(new Response('<!doctype html>', { headers: { 'content-type': contentType } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(api.shell()).rejects.toThrow(contentType === 'text/html'
        ? 'returned a web page for /api/orchestration/shell'
        : 'returned a non-JSON response for /api/orchestration/shell');
      expect(fetchMock.mock.calls[0]?.[1].headers).toMatchObject({ 'x-t3-orchestration-protocol': '2' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([null, {}, { projects: [] }, { projects: [], threads: null }, { projects: [], threads: [], archivedThreads: {} }])('rejects an incompatible v2 shell %j', async (shell) => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: 2 });
    vi.spyOn(api, 'shell').mockResolvedValue(shell);
    await expect(api.snapshot()).rejects.toThrow('incompatible orchestration shell');
  });

  it('propagates a failed protocol probe and retries detection without calling legacy endpoints', async () => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    const environment = vi.spyOn(api, 'environment').mockRejectedValueOnce(new Error('probe unavailable'))
      .mockResolvedValue({ orchestrationProtocolVersion: 2 });
    const request = vi.spyOn(api as unknown as { request(path: string, body?: unknown): Promise<unknown> }, 'request')
      .mockResolvedValue({ projects: [], threads: [] });
    await expect(api.snapshot()).rejects.toThrow('probe unavailable');
    expect(request).not.toHaveBeenCalled();
    await expect(api.snapshot()).resolves.toEqual({ projects: [], threads: [] });
    expect(environment).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith('/api/orchestration/shell', undefined, false, 20_000);
  });
});

describe('T3 shell stream', () => {
  it.each([1, 2])('reads complete phone-watch history using protocol %i and an encoded thread ID', async version => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: version });
    vi.spyOn(api as unknown as { issue: () => Promise<{ token: string }> }, 'issue').mockResolvedValue({ token: 'test-secret' });
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ thread: { id: 'thread/1', messages: ['history'] } }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetcher);
    try {
      expect(await api.thread('thread/1')).toEqual({ thread: { id: 'thread/1', messages: ['history'] } });
      const [url, options] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
      expect(url.pathname).toBe('/api/orchestration/threads/thread%2F1');
      const headers = options.headers as Record<string, string>;
      expect(headers['authorization']).toBe('Bearer test-secret');
      expect(headers['x-t3-orchestration-protocol']).toBe(version === 2 ? '2' : undefined);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([1, 2])('resumes on protocol %i, forwards chunks, and reports a dropped connection', async (version) => {
    const sockets: Array<{
      url: URL;
      sent: string[];
      onopen: ((event: Event) => void) | null;
      onmessage: ((event: MessageEvent) => void) | null;
      onerror: (() => void) | null;
      onclose: (() => void) | null;
      send(data: string): void;
      close(): void;
    }> = [];
    class TestSocket {
      readonly sent: string[] = [];
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;

      constructor(readonly url: URL) {
        sockets.push(this);
      }

      send(data: string): void {
        this.sent.push(data);
      }

      close(): void {
        this.onclose?.();
      }
    }
    vi.stubGlobal('WebSocket', TestSocket as unknown as typeof WebSocket);
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: version });
    vi.spyOn(api as unknown as { request: (path: string, body?: unknown) => Promise<unknown> }, 'request').mockResolvedValue({
      ticket: 'short-lived-ticket',
    });
    const values: unknown[] = [];
    const onClose = vi.fn();

    try {
      const subscribing = api.subscribeShell(23, (value) => values.push(value), onClose);
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const socket = sockets[0];
      expect(socket).toBeDefined();
      socket?.onopen?.(new Event('open'));
      const stop = await subscribing;
      expect(socket?.url.searchParams.get('wsTicket')).toBe('short-lived-ticket');
      expect(socket?.url.searchParams.get('orchestrationProtocol')).toBe(version === 2 ? '2' : null);
      expect(JSON.parse(socket?.sent[0] ?? '{}')).toMatchObject({
        tag: 'orchestration.subscribeShell',
        payload: { afterSequence: 23, requestCompletionMarker: true },
      });

      socket?.onmessage?.({
        data: JSON.stringify({ _tag: 'Chunk', requestId: 'shell', chunk: { value: { type: 'thread-upserted', sequence: 24 } } }),
      } as MessageEvent);
      expect(values).toEqual([{ type: 'thread-upserted', sequence: 24 }]);
      socket?.onclose?.();
      expect(onClose).toHaveBeenCalledOnce();
      stop();
    } finally {
      api.revoke();
      vi.unstubAllGlobals();
    }
  });
});

describe('follow-up messages into a thread (#322)', () => {
  it('queues behind a running turn on protocol 2, never interrupting it', async () => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: 2 });
    const rpc = vi.spyOn(api, 'rpc').mockResolvedValue({});
    const command = followUpCommand('t1', 'Canvas notes are posted on #42: https://github.com/o/r/issues/42#issuecomment-1', null);
    await api.dispatch(command);
    expect(rpc).toHaveBeenLastCalledWith('orchestration.dispatchCommand', expect.objectContaining({
      type: 'message.dispatch',
      threadId: 't1',
      text: 'Canvas notes are posted on #42: https://github.com/o/r/issues/42#issuecomment-1',
      dispatchMode: { type: 'queue_after_active' },
      createdBy: 'user',
    }));
  });

  it('carries the thread’s model and modes for protocol 1', () => {
    const command = followUpCommand('t1', 'hi', { modelSelection: { model: 'm' }, runtimeMode: 'full-access', interactionMode: 'default' }, '2026-10-24T00:00:00Z');
    expect(command).toMatchObject({ type: 'thread.turn.start', threadId: 't1', modelSelection: { model: 'm' }, runtimeMode: 'full-access', interactionMode: 'default', createdAt: '2026-10-24T00:00:00Z', message: { role: 'user', text: 'hi', attachments: [] } });
  });

  it('gives a keyed follow-up the same command and message ids every time, so T3 Code takes it once', async () => {
    const key = 't1\nhttps://github.com/o/r/issues/42#issuecomment-1';
    const [first, again, other] = [key, key, `${key}0`].map((idKey) => followUpCommand('t1', 'hi', null, undefined, idKey));
    expect(again).toEqual({ ...first, createdAt: again?.['createdAt'] });
    expect(other?.['commandId']).not.toBe(first?.['commandId']);
    expect(first?.['commandId']).not.toBe((first?.['message'] as { messageId: string }).messageId);
    expect(first?.['commandId']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: 2 });
    const rpc = vi.spyOn(api, 'rpc').mockResolvedValue({});
    await api.dispatch(first ?? {});
    expect(rpc).toHaveBeenLastCalledWith('orchestration.dispatchCommand', expect.objectContaining({
      commandId: first?.['commandId'],
      messageId: (first?.['message'] as { messageId: string }).messageId,
    }));
    // Without a key, every follow-up is new.
    expect(followUpCommand('t1', 'hi', null)['commandId']).not.toBe(followUpCommand('t1', 'hi', null)['commandId']);
  });

  it('sends a follow-up only to a live thread in a fresh snapshot', () => {
    const live = { id: 't1', projectId: 'p', modelSelection: null, runtimeMode: 'full-access', interactionMode: 'default', createdAt: '2026-12-17T00:00:00Z', deletedAt: null } as T3Thread;
    expect(followUpTarget({ projects: [], threads: [live] }, 't1')).toBe(live);
    for (const gone of [[], [{ ...live, deletedAt: '2026-12-17T01:00:00Z' }], [{ ...live, archived: true as const }], [{ ...live, archivedAt: '2026-12-17T01:00:00Z' }]]) {
      expect(() => followUpTarget({ projects: [], threads: gone }, 't1')).toThrow('T3 Code no longer has this thread');
    }
  });

  it('links the desktop app to one thread', () => {
    expect(threadAppLink('env 1', 'thread-7')).toBe('t3code://threads/env%201/thread-7');
  });
});

describe('the thread an issue is linked to in T3 Code', () => {
  const link = (scope: string, key: string, extra: Record<string, unknown> = {}) => ({ tracker: 'github', host: 'github.com', scope, key, url: `https://github.com/${scope}/issues/${key}`, source: 'agent', ...extra });
  const thread = (id: string, issues: unknown, deletedAt: string | null = null): T3Thread =>
    ({ id, projectId: 'p', modelSelection: null, runtimeMode: 'full-access', interactionMode: 'default', createdAt: '2026-12-17T00:00:00Z', deletedAt, issues }) as T3Thread;
  const snapshot = (...threads: T3Thread[]): T3Snapshot => ({ projects: [], threads });

  it('finds the one thread with the issue linked, ignoring case in the repository', () => {
    const shell = snapshot(thread('t1', [link('RAbdelrhman/wayfinder-map', '391'), link('RAbdelrhman/wayfinder-map', '392')]), thread('t2', [link('other/repo', '391')]));
    expect(linkedIssueThread(shell, 'rabdelrhman/wayfinder-map', 391)).toBe('t1');
    expect(linkedIssueThread(shell, 'other/repo', 391)).toBe('t2');
  });

  it('finds nothing without positive evidence, or when several threads link the issue', () => {
    expect(linkedIssueThread(snapshot(thread('t1', undefined), thread('t2', [])), 'o/r', 1)).toBeNull();
    expect(linkedIssueThread(snapshot(thread('t1', [link('o/r', '1')]), thread('t2', [link('o/r', '1')])), 'o/r', 1)).toBeNull();
    // A deleted thread is not a destination, and does not make a live one ambiguous.
    expect(linkedIssueThread(snapshot(thread('t1', [link('o/r', '1')], '2026-12-17T01:00:00Z'), thread('t2', [link('o/r', '1')])), 'o/r', 1)).toBe('t2');
    // Nor is an archived one, whether the shell lists it apart or marks it archived among the live ones.
    expect(linkedIssueThread(snapshot({ ...thread('t1', [link('o/r', '1')]), archivedAt: '2026-12-17T01:00:00Z' } as T3Thread, thread('t2', [link('o/r', '1')])), 'o/r', 1)).toBe('t2');
    for (const odd of [link('o/r', '12'), link('o/r', '1', { tracker: 'linear' }), link('o/r', '1', { host: 'ghe.example' }), link('o/r2', '1'), 'o/r#1', null]) {
      expect(linkedIssueThread(snapshot(thread('t1', [odd])), 'o/r', 1)).toBeNull();
    }
  });

  it('never picks a thread from the v2 shell’s archived list, which keeps no archivedAt of its own here', async () => {
    const api = new T3Api('http://127.0.0.1:3773', { exe: 't3', script: 'server.mjs' });
    vi.spyOn(api, 'environment').mockResolvedValue({ orchestrationProtocolVersion: 2 });
    const live = thread('live', [link('o/r', '1')]);
    const archived = thread('old', [link('o/r', '1')]);
    vi.spyOn(api, 'shell').mockResolvedValueOnce({ projects: [], threads: [live], archivedThreads: [archived] })
      .mockResolvedValueOnce({ projects: [], threads: [], archivedThreads: [archived] });
    expect(linkedIssueThread(await api.snapshot(), 'o/r', 1)).toBe('live');
    expect(linkedIssueThread(await api.snapshot(), 'o/r', 1)).toBeNull();
  });
});
