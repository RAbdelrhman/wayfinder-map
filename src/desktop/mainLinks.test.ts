import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const image = { resize: vi.fn(), isEmpty: () => false };
  image.resize.mockReturnValue(image);
  return {
    image,
    fetch: vi.fn<typeof fetch>(),
    message: vi.fn(),
    start: vi.fn(async () => ({ url: 'http://127.0.0.1:4479/', close: async () => undefined })),
    app: {
      isPackaged: true, setAppUserModelId: vi.fn(), setAsDefaultProtocolClient: vi.fn(),
      requestSingleInstanceLock: () => true, whenReady: async () => undefined,
      getVersion: () => '0.2.23', getAppPath: () => process.cwd(), quit: vi.fn(), on: vi.fn(),
    },
    window: {
      loadURL: vi.fn(async () => undefined), isMinimized: () => false,
      show: vi.fn(), hide: vi.fn(), focus: vi.fn(), on: vi.fn(), once: vi.fn(),
      webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn() },
    },
  };
});
vi.mock('electron', () => ({
  app: mocks.app,
  BrowserWindow: class { constructor() { return mocks.window; } },
  Tray: class { setToolTip() {} setContextMenu() {} setImage() {} on() {} },
  Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn() },
  Notification: { isSupported: () => false },
  nativeImage: { createFromPath: () => mocks.image, createFromBuffer: () => mocks.image },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
  dialog: { showMessageBox: mocks.message }, shell: { openExternal: vi.fn() },
}));
vi.mock('../runtime.js', () => ({ startWayfinder: mocks.start }));
vi.mock('./updaterPolicy.js', () => ({ shouldEnableUpdates: () => false }));
vi.mock('./updater.js', () => ({ startAutoUpdates: () => ({ stop: vi.fn() }) }));

const originalArgv = [...process.argv];
const resourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('fetch', mocks.fetch.mockReset());
  mocks.app.isPackaged = true;
  Object.defineProperty(process, 'resourcesPath', { value: process.cwd(), configurable: true });
  mocks.start.mockReset().mockResolvedValue({ url: 'http://127.0.0.1:4479/', close: async () => undefined });
});
afterEach(() => {
  vi.unstubAllGlobals();
  process.argv = [...originalArgv];
  if (resourcesPath) Object.defineProperty(process, 'resourcesPath', resourcesPath);
  else Reflect.deleteProperty(process, 'resourcesPath');
});

function event(name: string): (...args: unknown[]) => void {
  const listener = mocks.app.on.mock.calls.find(([type]) => type === name)?.[1] as ((...args: unknown[]) => void) | undefined;
  expect(listener).toBeDefined();
  return listener!;
}

it('registers the installed handler and opens an exact map from a cold launch', async () => {
  process.argv = [...originalArgv, 'wayfinder://map?repo=o%2Fr&number=217'];
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith('http://127.0.0.1:4479/repos/o/r/maps/217'));
  expect(mocks.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('wayfinder');
});

it('handles a second Windows instance and a macOS URL in the running window', async () => {
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenCalledWith('http://127.0.0.1:4479/'));
  event('second-instance')({}, ['Wayfinder.exe', 'wayfinder://map?repo=o%2Fr&number=35']);
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith('http://127.0.0.1:4479/repos/o/r/maps/35'));
  const preventDefault = vi.fn();
  event('open-url')({ preventDefault }, 'wayfinder://map?repo=another%2Frepo&number=42');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith('http://127.0.0.1:4479/repos/another/repo/maps/42'));
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(mocks.window.focus).toHaveBeenCalled();
});

it('keeps a URL received while the server is starting, without a Home navigation overwriting it', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  mocks.start.mockImplementationOnce(async () => {
    await gate;
    return { url: 'http://127.0.0.1:4480/', close: async () => undefined };
  });
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.start).toHaveBeenCalled());
  event('second-instance')({}, ['wayfinder://map?repo=o%2Fr&number=5']);
  event('second-instance')({}, ['wayfinder://map?repo=o%2Fr&number=6']);
  finish();
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith('http://127.0.0.1:4480/repos/o/r/maps/6'));
});

it('ignores invalid OS arguments and keeps development checkouts from stealing the handler', async () => {
  mocks.app.isPackaged = false;
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenCalledWith('http://127.0.0.1:4479/'));
  const count = mocks.window.loadURL.mock.calls.length;
  event('second-instance')({}, ['file:///C:/Windows/calc.exe', 'wayfinder://map?repo=o%2Fr&number=0']);
  expect(mocks.window.loadURL).toHaveBeenCalledTimes(count);
  expect(mocks.app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
});

const origin = 'http://127.0.0.1:4479';
const prototypePath = 'prototype/id?canvas=prototypes%2F453-review%2Findex.html&page=current&item=CheckProtection';
const gallery = '/prototypes?repo=o%2Fr&canvas=board&canvasPage=current&canvasItem=CheckProtection';
const redirect = (location: string): Response => new Response(null, { status: 302, headers: { location } });

it('keeps Home on a broken cold launch and can open the same link on retry', async () => {
  process.argv = [...originalArgv, 'wayfinder://' + prototypePath];
  mocks.fetch.mockResolvedValueOnce(Response.json({ error: 'private detail' }, { status: 404 }));
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.message).toHaveBeenCalledOnce());
  expect(mocks.fetch).toHaveBeenCalledWith(new URL(origin + '/open/' + prototypePath), expect.objectContaining({ redirect: 'manual' }));
  expect(mocks.window.loadURL).toHaveBeenLastCalledWith(origin + '/');
  expect(mocks.message).toHaveBeenCalledWith(mocks.window, expect.objectContaining({ message: 'Wayfinder couldn’t open that link.' }));
  expect(JSON.stringify(mocks.message.mock.calls[0]?.[1])).not.toContain('private detail');
  mocks.fetch.mockResolvedValueOnce(redirect(gallery));
  event('second-instance')({}, ['Wayfinder.exe', 'wayfinder://' + prototypePath]);
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith(origin + gallery));
  expect(mocks.message).toHaveBeenCalledOnce();
});

it('preserves the current page on failed lookups and unsafe or looping redirects', async () => {
  process.argv = [...originalArgv, 'wayfinder://map?repo=o%2Fr&number=35'];
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith(origin + '/repos/o/r/maps/35'));
  mocks.window.loadURL.mockClear();
  const failures = [
    new Response('error', { status: 502 }), Response.json({ error: 'bad response' }),
    new Response(null, { status: 302 }), redirect('https://example.org/'), redirect('/open/map/again'),
    redirect('/api/home'), redirect('/proto/owner/repo/board.html'), redirect('http://name@127.0.0.1:4479/'),
    new Error('network failure'),
  ];
  for (const [index, problem] of failures.entries()) {
    if (problem instanceof Error) mocks.fetch.mockRejectedValueOnce(problem);
    else mocks.fetch.mockResolvedValueOnce(problem);
    event('open-url')({ preventDefault: vi.fn() }, 'https://wayfinder-links-pearl.vercel.app/open/map/broken');
    await vi.waitFor(() => expect(mocks.message).toHaveBeenCalledTimes(index + 1), { interval: 5 });
  }
  expect(mocks.window.loadURL).not.toHaveBeenCalled();
});

it('intercepts local resolver links and drops late results after a newer link wins', async () => {
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenCalledWith(origin + '/'));
  const navigate = mocks.window.webContents.on.mock.calls.find(([name]) => name === 'will-navigate')![1];
  const popup = mocks.window.webContents.setWindowOpenHandler.mock.calls[0]![0];
  const preventDefault = vi.fn();
  let finish!: (result: Response) => void;
  mocks.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  navigate({ preventDefault }, origin + '/open/map/old');
  expect(preventDefault).toHaveBeenCalledOnce();
  mocks.fetch.mockResolvedValueOnce(redirect(gallery));
  expect(popup({ url: origin + '/open/' + prototypePath })).toEqual({ action: 'deny' });
  expect(mocks.fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenLastCalledWith(origin + gallery));
  finish(redirect('/repos/o/r/maps/1'));
  await new Promise(resolve => setImmediate(resolve));
  expect(mocks.window.loadURL).toHaveBeenLastCalledWith(origin + gallery);
  expect(mocks.message).not.toHaveBeenCalled();
});

it('does not reopen the window when a slow link fails after the user closed it', async () => {
  await import('./main.js');
  await vi.waitFor(() => expect(mocks.window.loadURL).toHaveBeenCalledWith(origin + '/'));
  let finish!: (result: Response) => void;
  mocks.fetch.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  event('second-instance')({}, ['Wayfinder.exe', 'wayfinder://map/slow']);
  const close = mocks.window.on.mock.calls.find(([name]) => name === 'close')![1];
  close({ preventDefault: vi.fn() });
  expect(mocks.window.hide).toHaveBeenCalledOnce();
  mocks.window.show.mockClear();
  finish(new Response(null, { status: 404 }));
  await new Promise(resolve => setImmediate(resolve));
  expect(mocks.window.show).not.toHaveBeenCalled();
  expect(mocks.message).not.toHaveBeenCalled();
});
