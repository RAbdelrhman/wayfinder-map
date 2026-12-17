import { app, BrowserWindow, Menu, Notification, Tray, dialog, nativeImage, session, shell } from 'electron';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DEFAULTS } from '../config.js';
import type { Config } from '../config.js';
import { startWayfinder } from '../runtime.js';
import type { WayfinderRuntime } from '../runtime.js';
import { startServer } from '../server.js';
import { AUTO_UPDATE_ENABLED } from '../version.js';
import { DESKTOP_PORT, DesktopLifecycle, allowsPermissionRequest, desktopLinkPath, isAppPageUrl, isInternalUrl, isSafeExternalUrl, resolveAppPage, startOnStablePort } from './lifecycle.js';
import { startAutoUpdates } from './updater.js';
import type { DesktopUpdaterHandle } from './updater.js';
import { shouldEnableUpdates } from './updaterPolicy.js';
import { notificationBadgePng } from './notificationBadge.js';
import { mapPath } from '../repoRoutes.js';
import type { DesktopNotification } from '../notifications.js';
import { nativeThreadLink } from '../appLinks.js';

const TRAY_ICON = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAFSSURBVDhPjVOhbsMwEA0sLByyBwf3CYWDlUrGWjhNm29wpNLYQD9gcKrUfygKCRkcqTQYKaSJXTUqqKYq4E3npGnsNOpOeoriu/fe2T4HQUdIyvuSzMDiMbvy850hKZsIZWJJBk0IMmupsle/vg52FGSWPtGHIPMlaX3t84P/kGsRZb7lOO7VZKnSB7/oEgRt3k/uSudlYou5BpJwa4tGYQHoPUacWxwAHDB1hPJ+wPtpKk9XAFa7WgwoMJ9VYnbd6WQQSEqHziI7setsjwQFEg1Ei1KYv66AfrHX5ixWxHl4sI7snIR7RFUnTi1fq6Ts1lU9tl452r3jdBYO0uHxCn+bCXsOteMOEf+29496QgVtPlrJC+C5Oc3BOO4J0j9+URfsWPvvg8/CJs4QHDLPzHN255CPYd+DMp8+qeG8bDmfi3K47Hy8WSh9L5/MjV/H8QcYxvxKVQ6UNgAAAABJRU5ErkJggg==';

const lifecycle = new DesktopLifecycle();
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let runtime: WayfinderRuntime | null = null;
let runtimeOrigin: string | null = null;
let startupPromise: Promise<void> | null = null;
let stopUpdates = (): void => undefined;
let unreadNotifications = 0;
let pendingMapUrl: string | null = null;
let pendingLookup: AbortController | null = null;

function receiveMapLink(value: string): boolean {
  const target = desktopLinkPath(value, runtimeOrigin);
  if (target === null) return false;
  pendingLookup?.abort();
  pendingMapUrl = target;
  if (startupPromise === null) void openPendingMap();
  return true;
}

async function openPendingMap(): Promise<void> {
  if (pendingMapUrl === null || mainWindow === null || runtimeOrigin === null) return;
  const path = pendingMapUrl;
  pendingMapUrl = null;
  const lookup = new AbortController();
  pendingLookup = lookup;
  const origin = runtimeOrigin;
  const current = (): boolean => !lookup.signal.aborted && !lifecycle.isQuitting && runtimeOrigin === origin;
  try {
    const target = await resolveAppPage(path, origin, AbortSignal.any([lookup.signal, AbortSignal.timeout(45_000)]));
    if (!current()) return;
    if (!target) throw new Error('Unavailable destination');
    await mainWindow.loadURL(target);
    if (current()) showWindow();
  } catch {
    if (!current()) return;
    showWindow();
    void dialog.showMessageBox(mainWindow, {
      type: 'info', title: 'Wayfinder', message: 'Wayfinder couldn’t open that link.',
      detail: 'Check the link and your GitHub account, then try again.',
    });
  } finally {
    if (pendingLookup === lookup) pendingLookup = null;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

function statePage(title: string, message: string, action = ''): string {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(title)}</title><style>:root{color-scheme:dark;font-family:Inter,system-ui,sans-serif;background:#0d1117;color:#e6edf3}body{margin:0;min-height:100vh;display:grid;place-items:center}.card{width:min(620px,calc(100% - 48px));padding:42px;border:1px solid #30363d;border-radius:16px;background:#10151c}p{color:#8b949e;line-height:1.6}a{display:inline-block;margin-top:12px;padding:10px 14px;border-radius:8px;background:#f0f6fc;color:#0d1117;text-decoration:none;font-weight:700}code{color:#79c0ff}</style></head><body><main class="card"><p>WAYFINDER</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${action}</main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function showWindow(): void {
  if (mainWindow === null) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function updateTray(): void {
  if (tray === null) return;
  tray.setImage(unreadNotifications === 0
    ? applicationIcon().resize({ width: 16, height: 16 })
    : nativeImage.createFromBuffer(notificationBadgePng(unreadNotifications)));
  tray.setToolTip(unreadNotifications === 0 ? 'Wayfinder' : 'Wayfinder · ' + String(unreadNotifications) + ' unread');
  tray.setContextMenu(trayMenu());
}

function setUnreadNotifications(count: number): void {
  unreadNotifications = Math.max(0, count);
  updateTray();
}

function trayMenu(): Electron.Menu {
  return Menu.buildFromTemplate([
    { label: 'Open Wayfinder', click: showWindow },
    { label: 'Home', click: () => navigate('/') },
    { label: 'Start a new map', click: () => navigate('/new-map') },
    { type: 'separator' },
    { label: 'Quit', click: () => void confirmQuit() },
  ]);
}

function showDesktopNotification(notification: DesktopNotification): void {
  setUnreadNotifications(unreadNotifications + 1);
  if (!Notification.isSupported()) return;
  const native = new Notification({ title: notification.title, body: notification.body, icon: applicationIcon() });
  native.on('click', () => {
    if (mainWindow === null || runtimeOrigin === null) return;
    pendingLookup?.abort();
    const target = new URL(mapPath(notification.repo, notification.mapNumber), runtimeOrigin);
    target.searchParams.set('view', 'map');
    target.searchParams.set('ticket', String(notification.ticketNumber));
    void mainWindow.loadURL(target.toString()).then(showWindow);
    setUnreadNotifications(0);
  });
  native.show();
}

function navigate(path: '/' | '/new-map'): void {
  if (mainWindow === null || runtimeOrigin === null) return;
  pendingLookup?.abort();
  void mainWindow.loadURL(new URL(path, runtimeOrigin).toString());
  showWindow();
}

async function quitApplication(): Promise<void> {
  pendingLookup?.abort();
  stopUpdates();
  await lifecycle.quit(async () => {
    await runtime?.close();
    runtime = null;
    runtimeOrigin = null;
  });
  tray?.destroy();
  tray = null;
  app.quit();
}

async function confirmQuit(): Promise<void> {
  const options: Electron.MessageBoxOptions = {
    type: 'question',
    title: 'Quit Wayfinder',
    message: 'Stop Wayfinder completely?',
    detail: 'This stops the local server and revokes the T3 Code session.',
    buttons: ['Quit Wayfinder', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  };
  const answer = mainWindow === null ? await dialog.showMessageBox(options) : await dialog.showMessageBox(mainWindow, options);
  if (answer.response === 0) await quitApplication();
}

function installNavigationBoundary(window: BrowserWindow): void {
  window.webContents.on('will-navigate', (event, target) => {
    if (target === 'wayfinder:retry') {
      event.preventDefault();
      void startRuntime();
      return;
    }
    if (receiveMapLink(target)) {
      event.preventDefault();
      return;
    }
    if (isAppPageUrl(target, runtimeOrigin)) {
      pendingLookup?.abort();
      return;
    }
    event.preventDefault();
    // A raw file opened in the window strands it: there is no menu, Back or Escape to leave.
    if (!isInternalUrl(target, runtimeOrigin) && isSafeExternalUrl(target)) void shell.openExternal(nativeThreadLink(target) ?? target);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (!receiveMapLink(url) && !isInternalUrl(url, runtimeOrigin) && isSafeExternalUrl(url)) void shell.openExternal(nativeThreadLink(url) ?? url);
    return { action: 'deny' };
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#0d1117',
    title: 'Wayfinder',
    icon: applicationIcon(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      navigateOnDragDrop: false,
    },
  });
  installNavigationBoundary(window);
  window.on('close', (event) => {
    if (!lifecycle.shouldHideOnWindowClose()) return;
    event.preventDefault();
    pendingLookup?.abort();
    pendingMapUrl = null;
    window.hide();
  });
  window.once('ready-to-show', showWindow);
  return window;
}

function applicationIcon(): Electron.NativeImage {
  if (app.isPackaged) {
    const packaged = nativeImage.createFromPath(join(process.resourcesPath, 'Wayfinder.ico'));
    if (!packaged.isEmpty()) return packaged;
  }
  return nativeImage.createFromBuffer(Buffer.from(TRAY_ICON, 'base64'));
}

function createTray(): Tray {
  const image = applicationIcon().resize({ width: 16, height: 16 });
  const appTray = new Tray(image, '4cf718aa-6a75-4d10-a817-7299cd31b519');
  appTray.setToolTip('Wayfinder');
  appTray.setContextMenu(trayMenu());
  appTray.on('click', showWindow);
  return appTray;
}

/** Native folder picker for an existing checkout or a new clone destination. */
async function chooseDirectory(purpose: 'workspace' | 'clone'): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: purpose === 'clone' ? 'Choose where to clone the repository' : 'Choose a local clone',
    buttonLabel: purpose === 'clone' ? 'Clone into this folder' : 'Use this clone',
    properties: purpose === 'clone' ? ['openDirectory', 'createDirectory'] : ['openDirectory'],
  };
  const picked = mainWindow === null ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(mainWindow, options);
  return picked.canceled ? null : (picked.filePaths[0] ?? null);
}

async function startRuntime(): Promise<void> {
  if (startupPromise !== null) return startupPromise;
  startupPromise = (async () => {
    if (mainWindow === null) return;
    await mainWindow.loadURL(statePage('Preparing your Home', 'Starting the local server and checking this machine.'));
    showWindow();
    const config: Config = { ...DEFAULTS, repo: null, cwd: process.cwd(), port: DESKTOP_PORT, open: false };
    try {
      let updaterHandle: DesktopUpdaterHandle | null = null;
      runtime = await startWayfinder(
        config,
        {
          startServer: (options) =>
            startOnStablePort((port) =>
              startServer({
                ...options,
                config: { ...options.config, port },
                chooseDirectory,
                updater: {
                  check: async () => (updaterHandle ? updaterHandle.check() : { status: 'disabled', currentVersion: app.getVersion() }),
                  install: async () => {
                    if (updaterHandle) await updaterHandle.install();
                  },
                  status: () => (updaterHandle ? updaterHandle.status() : { status: 'disabled', currentVersion: app.getVersion() }),
                },
                onDesktopNotification: showDesktopNotification,
                onNotificationsRead: () => setUnreadNotifications(0),
                onShutdown: () => void quitApplication(),
              }),
            ),
        },
        { resolveCurrentRepository: false, uiDir: join(app.getAppPath(), 'dist', 'ui') },
      );
      runtimeOrigin = new URL(runtime.url).origin;
      await mainWindow.loadURL(runtime.url);
      await completeSmokeTest(runtime.url);
      updaterHandle = startAutoUpdates({
        window: mainWindow,
        enabled: shouldEnableUpdates(app.isPackaged, app.getVersion(), AUTO_UPDATE_ENABLED),
        // NSIS can refuse installation. Electron's before-quit path owns runtime/tray cleanup.
      });
      stopUpdates = () => updaterHandle?.stop();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      await runtime?.close().catch(() => undefined);
      runtime = null;
      runtimeOrigin = null;
      await mainWindow.loadURL(statePage('Wayfinder did not start', `${detail} Nothing was left running.`, '<a href="wayfinder:retry">Retry startup</a>'));
    }
  })().finally(() => {
    startupPromise = null;
    void openPendingMap();
  });
  return startupPromise;
}

/**
 * The Windows package smoke test opts in through an environment variable. Keeping the
 * hook here means it exercises the real packaged Electron entry point, runtime, server,
 * and Home route without changing ordinary launches.
 */
async function completeSmokeTest(homeUrl: string): Promise<void> {
  const markerPath = process.env.WAYFINDER_SMOKE_FILE;
  if (markerPath === undefined || runtime === null) return;

  let homeStatus: number;
  let homeError: string | undefined;
  try {
    const response = await fetch(new URL('/api/home', homeUrl));
    homeStatus = response.status;
    // Drain the response before closing the server so the smoke request cannot
    // leave an active keep-alive socket behind. A failure keeps its body so CI shows why.
    const body = await response.text();
    if (!response.ok) homeError = body.slice(0, 1_000);
  } catch (error) {
    homeStatus = 0;
    homeError = (error as Error).message;
  }
  const port = Number(new URL(homeUrl).port);
  await writeFile(
    markerPath,
    JSON.stringify({ route: new URL(homeUrl).pathname || '/', homeStatus, homeError, port, version: app.getVersion() }),
    'utf8',
  );
  setTimeout(() => {
    void quitApplication().finally(() => {
      // The smoke launch has no user-owned tray session to preserve. Once the normal
      // close path has stopped the runtime, force the test process to leave promptly.
      app.exit(0);
    });
  }, 100);
}

// The installed app owns this ID. Windows takes a taskbar button's icon and name from the Start
// menu shortcut carrying it, so a dev run gets its own ID: otherwise the shortcut a dev Electron
// leaves behind ("Electron", no icon) replaces the installed app's icon and shows up in search.
app.setAppUserModelId(app.isPackaged ? 'com.rabdelrhman.wayfinder' : 'com.rabdelrhman.wayfinder.dev');
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) {
  // The running copy raises its window on 'second-instance'. Say so, or this looks like a crash.
  process.stderr.write('Wayfinder is already running. Raising the window that is already open.\n');
  app.quit();
} else {
  // Register only installed builds. A dev checkout must not steal the installed handler.
  if (app.isPackaged) app.setAsDefaultProtocolClient('wayfinder');
  for (const argument of process.argv) receiveMapLink(argument);
  app.on('open-url', (event, url) => {
    event.preventDefault();
    receiveMapLink(url);
  });
  app.on('second-instance', (_event, commandLine) => {
    for (const argument of commandLine) receiveMapLink(argument);
    showWindow();
  });
  app.on('before-quit', (event) => {
    if (lifecycle.isQuitting) return;
    event.preventDefault();
    void quitApplication();
  });
  app.on('window-all-closed', () => undefined);
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
      callback(allowsPermissionRequest(permission, details, runtimeOrigin));
    });
    mainWindow = createWindow();
    tray = createTray();
    updateTray();
    await startRuntime();
  });
}
