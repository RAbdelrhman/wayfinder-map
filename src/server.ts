import { createServer } from 'node:http';
import { PhonePairingStore } from './phonePairing.js';
import { PhoneConnection } from './phoneConnection.js';
import { phoneStartFingerprint } from './phoneRemote.js';
import type { PhoneConnectionOptions } from './phoneConnection.js';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';

import { buildAutoDecision, MODEL_CHANGE_REASONS } from './autoDecision.js';
import { AutoMapService, parseAutoMapChange } from './autoMapService.js';
import { AutoMapFileStore, memoryAutoMapStore } from './autoMapStore.js';
import type { AutoMapStateStore } from './autoMapStore.js';
import { combineUsage, UsageReadings } from './providerUsage.js';
import type { CodexLimitsReader } from './providerUsage.js';
import { rateWithModel } from './autoRater.js';
import type { CliRun } from './autoRater.js';
import type { AutoDecision } from './autoDecision.js';
import { parseModelChoice, TIERS } from './models.js';
import type { ModelChoice, Tier } from './models.js';
import { copyToClipboard } from './clipboard.js';
import { DEFAULT_TEMPLATE, buildNewMapPrompt, buildPrompt, ticketBranch } from './prompt.js';
import { PROTOTYPE_BRANCH_PREFIX, PROTOTYPE_SHOTS_DIR, parsePrototypeFilePath, parsePrototypeShotPath, prototypeFileUrl } from './prototypes.js';
import { detectT3, handOff } from './t3.js';
import type { T3HandOff, T3Runtime } from './t3.js';
import type { Config } from './config.js';
import type { MapSnapshot, Prototype, Ticket, WayfinderMap } from './types.js';
import { markPullRequests } from './mapWatch.js';
import type { MapEvent } from './mapWatch.js';
import { listRepositories, loadHomeState, readAccount } from './home.js';
import type { HomeAccount, HomeState } from './home.js';
import { fetchAllPrototypes, fetchBranchFile, fetchBranchHead, fetchDefaultBranchFile, fetchPrototypes, fetchTicket, fetchTicketWithParent, gh, ghProblem, postIssueComment } from './github.js';
import { canvasNotesThreadMessage, isCanvasNotesComment, isTicketCommentUrl } from './canvasNotes.js';
import { discoverStandalone } from './standaloneDiscovery.js';
import { feedbackTarget, localCanvases, notesBoard, StandaloneCache } from './standaloneService.js';
import { GALLERY_PATH, standaloneRepo } from './standalone.js';
import type { StandaloneCanvas } from './standalone.js';
import { viewerPrototypeBytes } from './canvasBridge.js';
import { PrototypeFileCache } from './prototypeFileCache.js';
import { AuthFlow } from './authFlow.js';
import { mapPath, repoPath, normalizeRepo, parseRepoPagePath } from './repoRoutes.js';
import { objectAppLink, parseObjectAppLink, parseObjectWebPath } from './objectLinks.js';
import type { ObjectLink } from './objectLinks.js';
import { OBJECT_NODE_QUERY, resolveObjectDestination, standalonePrototypeIssue } from './objectLookup.js';
import { pinnedCanvasRoute, standaloneCanvasPath } from './canvasDestination.js';
import { isMapShown, mapVisibility } from './visibility.js';
import type { ScopedApiAction } from './repoRoutes.js';
import { RepositoryStore } from './repositoryStore.js';
import type { SnapshotPersistence } from './repositorySnapshotCache.js';
import { RepositorySnapshotCache } from './repositorySnapshotCache.js';
import type { RepositoryChangeChecker, RepositoryFetcher } from './repositoryStore.js';
import { WorkspaceResolver, clonesFile, fileStore, verifyCheckout } from './workspaces.js';
import type { WorkspaceState } from './workspaces.js';
import { cloneRepository as cloneRepo, RepositoryCloneError } from './clone.js';
import { WAYFINDER_VERSION } from './version.js';
import { resolveRepoIcon, type ResolvedRepoIcon } from './repoIcon.js';
import { HandOffStore, HandOffTracker, handOffStorePath, USAGE_LIMIT_LABEL } from './handOffTracking.js';
import { isLiveHandOff } from './handOffLiveness.js';
import type { HandOffTrackingClient } from './handOffTracking.js';
import { githubMapWatchReader, MapWatcher } from './mapWatcher.js';
import type { MapWatchStateStore } from './mapWatchStore.js';
import { markStalls, memoryStallSettings, StallSettingsStore } from './stalled.js';
import type { StallSettingsSource } from './stalled.js';
import { ProgressError, ProgressService, ProgressSettingsStore, readCompletedTickets } from './progress.js';
import { criticalFirst } from './criticalFirst.js';
import { normalizeCap } from './startNext.js';
import type { Repick } from './autoRepick.js';
import { CONTINUE_MESSAGE, continueKey, failedAgain, stoppedByLimit, threadMotion } from './limitContinue.js';
import type { ThreadMotion } from './limitContinue.js';
import { parseUsageLimit, StartNextRunner } from './startNextRunner.js';
import type { BatchRequestItem, StartOutcome } from './startNextRunner.js';
import { SettleStore, type SettleAccount } from './settling.js';
import { FollowStore } from './follows.js';
import type { Viewer } from './visibility.js';
import { memoryNotificationSettings, NotificationSettingsStore, parseDesktopNotification } from './notifications.js';
import type { DesktopNotification, NotificationSettingsSource } from './notifications.js';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.htm': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/** How long a map's prototype list is reused before GitHub is asked again. */
const PROTOTYPE_TTL_MS = 60_000;
const REPO_ICON_RETRY_MS = 60_000;
/** How long a ticket or canvas link waits on GitHub before opening from what is already known, as the canvas viewer's head lookup does. */
const DESTINATION_READ_MS = 15_000;

/** The promise's result, or a rejection once `ms` pass first. The read itself carries on and may still land. */
function withinDeadline<T>(promise: Promise<T>, ms: number, problem: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(problem)), ms);
    timer.unref();
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Prototype files are repo code, so they run sandboxed: an opaque origin cannot read
 * this server's API or drive a hand-off, since its requests carry `Origin: null`.
 */
const PROTOTYPE_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads';

/**
 * The app's own pages. Frames are allowed from this origin only, which is where the
 * prototype gallery's live previews come from; each of those is still sandboxed twice,
 * by PROTOTYPE_CSP on the response and by the iframe's own `sandbox` attribute.
 */
export const PAGE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://github.com https://avatars.githubusercontent.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'self'; form-action 'self'";

export type ServerT3 =
  Pick<T3HandOff, 'models' | 'steps' | 'projects'> &
  Partial<Pick<T3HandOff, 'focus' | 'sendToThread' | 'linkedThread' | 'readPhoneThread' | 'previewWorktree'>> &
  Partial<Pick<T3HandOff, 'readHandOffSnapshot' | 'subscribeShell'>> & {
    close?: () => void;
    /** Finds the running T3 Code. Tests pass a fixed one so they never read this machine's T3 Code. */
    detect?: () => Promise<T3Runtime>;
  };

export interface ServeOptions {
  phonePairingStore?: PhonePairingStore;
  phoneConnectionOptions?: PhoneConnectionOptions;
  enablePhoneAccess?: boolean;
  config: Config;
  repo: string | null;
  template: string;
  /** The checkout T3 Code threads run in, or null when the launch directory is not one. */
  workspaceRoot: string | null;
  t3: ServerT3;
  /**
   * Ask the user for a folder, for the repositories no verified clone was found for.
   * Only the desktop shell can raise a native picker, so the CLI leaves this out.
   */
  chooseDirectory?: (purpose: 'workspace' | 'clone') => Promise<string | null>;
  /** Clone runner override for server tests. The selected destination is never cached as a default. */
  cloneRepository?: (repo: string, destination: string) => Promise<string>;
  /** Replaces the clone lookup in tests, which must not touch T3 Code or the home directory. */
  workspaces?: WorkspaceResolver;
  fetcher?: RepositoryFetcher;
  changeChecker?: RepositoryChangeChecker;
  homeLoader?: (labels: readonly string[]) => Promise<HomeState>;
  accountReader?: () => Promise<HomeAccount>;
  /** Every repository the account can open, for Home's picker. */
  repoLister?: () => Promise<string[]>;
  lookupObjectNode?: (id: string) => Promise<unknown>;
  prototypeFileReader?: typeof fetchBranchFile;
  standaloneReader?: (repo: string) => Promise<StandaloneCanvas[]>;
  localCanvasReader?: typeof localCanvases;
  onShutdown?: () => void;
  /**
   * Where the page's files live. Every entry point names it: the packaged app and the
   * ESM CLI resolve it differently, and deriving it here would tie the server to one of them.
   */
  uiDir?: string;
  updater?: UpdaterService;
  /** Lets tests use an isolated in-memory store instead of the user's home directory. */
  handOffStore?: HandOffStore;
  /** Replaces Home's progress panel data in tests, which must not touch gh or the home directory. */
  progress?: Pick<ProgressService, 'state' | 'save'>;
  /** Replaces the GitHub map watcher in tests. */
  mapWatcher?: MapWatcher;
  /** Persists opened-map snapshots and events in the local app's state directory. */
  mapWatchStore?: MapWatchStateStore;
  /**
   * Where each repository's last snapshot is saved, and whose it is. Defaults to `~/.wayfinder-map` and the signed-in
   * account, except when tests inject a `fetcher`, where nothing is saved unless given.
   */
  snapshotCache?: { persistence: SnapshotPersistence; identity: () => Promise<string | null> };
  /** Where the auto map's settings and notices live. Defaults to `~/.wayfinder-map/auto-maps.json`, except when tests inject a `fetcher`, where they stay in memory unless given. */
  autoMapStore?: AutoMapStateStore;
  /** How long the auto map waits to gather a map's tickets that became next into one batch. Tests shorten it. */
  autoMapBatchMs?: number;
  /** How often a map waiting for a usage limit looks at the clock. Tests shorten it. */
  autoMapWaitCheckMs?: number;
  /** How often Start next looks for a free slot and a usage-limit error. Tests shorten it. */
  startNextIntervalMs?: number;
  /** How long posting canvas notes waits on T3 Code for the thread an issue is linked to. Tests shorten it. */
  linkedThreadDeadlineMs?: number;
  /** How long a ticket or canvas link waits on GitHub before opening from what is already known. Tests shorten it. */
  destinationReadMs?: number;
  /** Replaces the headless CLI that rates a ticket with a model (#166) in tests. */
  ratingRunner?: CliRun;
  /** Replaces the Codex app-server read of its rate limits (#184). Off when tests inject a `fetcher`, so they never start Codex. */
  codexLimits?: CodexLimitsReader;
  /**
   * Where the two stall settings live (#160). Defaults to `~/.wayfinder-map/stalls.json`, except
   * when tests inject a `fetcher`, where they stay in memory unless given.
   */
  stallSettings?: StallSettingsSource;
  /** Per-event notification choices. */
  notificationSettings?: NotificationSettingsSource;
  /** Desktop-only bridge for OS notifications and the tray badge. */
  onDesktopNotification?: (notification: DesktopNotification) => void;
  /** Clears the desktop tray badge after the inbox is opened. */
  onNotificationsRead?: () => void;
  /**
   * Whose settle choices apply and where they are kept. Defaults to the signed-in GitHub host and login and
   * `~/.wayfinder-map/settled.json`, except when tests inject a `fetcher`, where it is off unless given.
   */
  settling?: Settling;
  /**
   * Whose follows apply and where they are kept. Defaults to the signed-in GitHub login and
   * `~/.wayfinder-map/follows.json`, except when tests inject a `fetcher`, where it is off unless given.
   */
  following?: Following;
}

export interface Settling {
  account: () => Promise<SettleAccount | null>;
  store: Pick<SettleStore, 'choices' | 'set'>;
}

export interface Following {
  login: () => Promise<string | null>;
  store: Pick<FollowStore, 'follows' | 'set'>;
}

export interface UpdaterStatus {
  status: 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'dev' | 'disabled' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  error?: string;
}

export interface UpdaterService {
  check: () => Promise<UpdaterStatus>;
  install?: () => Promise<void>;
  status?: () => UpdaterStatus;
}

export interface RunningServer {
  server: Server;
  url: string;
  flushPrototypeFiles?: () => Promise<void>;
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(payload);
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    size += buffer.length;
    if (size > 1_000_000) throw new Error('Request body too large');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * This server shells out to gh and writes the clipboard, so it only answers requests
 * from its own page. Rejecting a foreign Origin keeps another site in the browser from
 * driving it.
 */
function originAllowed(request: IncomingMessage, port: number): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  try {
    const parsed = new URL(origin);
    // localhost and 127.0.0.1 are the same machine, and the page may be opened as either.
    return LOOPBACK.has(parsed.hostname) && parsed.port === String(port);
  } catch {
    return false;
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** A Host header naming this machine, so a rebound DNS name cannot read authenticated app data. */
function hostAllowed(request: IncomingMessage): boolean {
  const authority = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]+))?$/i.exec(request.headers.host ?? '');
  if (authority === null) return false;
  const port = authority[2];
  return port === undefined || (Number(port) > 0 && Number(port) <= 65535);
}

function extensionOf(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot === -1 ? '' : file.slice(dot).toLowerCase();
}

export async function startServer({
  phonePairingStore,
  phoneConnectionOptions,
  enablePhoneAccess = false,
  config,
  repo,
  template,
  workspaceRoot,
  t3,
  chooseDirectory,
  cloneRepository = cloneRepo,
  workspaces,
  fetcher,
  changeChecker,
  homeLoader,
  accountReader = readAccount,
  repoLister = listRepositories,
  lookupObjectNode = async (id) => {
    const result: { data?: { node?: unknown }; errors?: unknown[] } = JSON.parse(await gh(['api', 'graphql', '-f', `query=${OBJECT_NODE_QUERY}`, '-f', `id=${id}`]));
    if (result.errors?.length) throw new Error('GitHub could not resolve this destination.');
    return result.data?.node ?? null;
  },
  prototypeFileReader = fetchBranchFile,
  standaloneReader,
  localCanvasReader = localCanvases,
  onShutdown,
  uiDir = join(process.cwd(), 'src', 'ui'),
  updater,
  handOffStore,
  progress,
  mapWatcher: givenMapWatcher,
  mapWatchStore,
  autoMapStore,
  autoMapBatchMs,
  autoMapWaitCheckMs,
  startNextIntervalMs,
  linkedThreadDeadlineMs = 2_000,
  destinationReadMs = DESTINATION_READ_MS,
  ratingRunner,
  codexLimits,
  stallSettings: givenStallSettings,
  notificationSettings: givenNotificationSettings,
  onDesktopNotification,
  onNotificationsRead,
  settling,
  snapshotCache,
  following,
}: ServeOptions): Promise<RunningServer> {
  const detect = t3.detect ?? detectT3;
  // No speculative file downloads. Existing previews and viewer preparation request what they need.
  const prototypeFiles = new PrototypeFileCache(prototypeFileReader, undefined, fetcher === undefined ? async () => {
    const account = await signedInAccount();
    if (account.status !== 'ready') return null;
    const scope = createHash('sha256').update(JSON.stringify([account.host, account.login])).digest('hex');
    return join(homedir(), '.wayfinder-map', 'prototype-files-v1', scope);
  } : undefined);
  const readPrototypeFile = (forRepo: string, ref: string, file: string): Promise<Buffer> =>
    prototypeFiles.get(forRepo, ref, file, /^[a-f0-9]{40}$/i.test(ref) ? ref : undefined);
  const standalone = new StandaloneCache(standaloneReader ?? (name => discoverStandalone(name, config.mapLabel, { readFile: readPrototypeFile })));
  const defaultUpdater: UpdaterService = {
    async check(): Promise<UpdaterStatus> {
      const currentVersion = WAYFINDER_VERSION;
      if (currentVersion === '0.0.0-dev' || currentVersion.includes('-dev')) {
        return { status: 'dev', currentVersion };
      }
      try {
        const res = await fetch('https://api.github.com/repos/RAbdelrhman/wayfinder-map/releases/latest', {
          headers: { 'User-Agent': 'Wayfinder' },
        });
        if (res.status === 404) {
          return { status: 'up-to-date', currentVersion, releaseUrl: 'https://github.com/RAbdelrhman/wayfinder-map/releases' };
        }
        if (!res.ok) {
          return { status: 'error', currentVersion, error: `GitHub API returned ${String(res.status)}` };
        }
        const data = (await res.json()) as { tag_name?: string; html_url?: string };
        const latestTag = data.tag_name ? data.tag_name.replace(/^v/, '') : currentVersion;
        const releaseUrl = data.html_url ?? 'https://github.com/RAbdelrhman/wayfinder-map/releases';
        if (latestTag !== currentVersion) {
          return { status: 'available', currentVersion, latestVersion: latestTag, releaseUrl };
        }
        return { status: 'up-to-date', currentVersion, latestVersion: latestTag, releaseUrl };
      } catch (error) {
        return { status: 'error', currentVersion, error: error instanceof Error ? error.message : String(error) };
      }
    },
    status(): UpdaterStatus {
      return {
        status: WAYFINDER_VERSION === '0.0.0-dev' || WAYFINDER_VERSION.includes('-dev') ? 'dev' : 'up-to-date',
        currentVersion: WAYFINDER_VERSION,
      };
    },
  };
  const loadHome = homeLoader ?? ((labels: readonly string[]) => loadHomeState(labels));
  let homeState: HomeState | null = null;
  let homeRead: Promise<HomeState> | null = null;
  // The newest discovery started. Unlike `homeRead` it survives completion, so requests sharing a
  // finished read are not mistaken for ones a forced refresh replaced.
  let latestHomeRead: Promise<HomeState> | null = null;
  let cacheRevision = Date.now();
  let cacheScope = `${String(cacheRevision)}-${randomUUID()}`;
  const json = (response: ServerResponse, status: number, body: unknown): void => {
    response.setHeader('x-wayfinder-cache-scope', cacheScope);

    writeJson(response, status, body);
  };
  /** T3 Code could not be read or did not take the message: say whether it is simply not running. */
  const t3Unavailable = (response: ServerResponse, error: unknown): void => {
    const message = (error as Error).message;
    json(response, 503, { error: message, reason: /not running/i.test(message) ? 'not-running' : 'failed' });
  };
  /**
   * Canvas-note links sent into T3 Code threads, keyed by thread and comment link, so a retry after a lost
   * response sends nothing twice. In flight, then kept once sent; a failure is forgotten so Try again sends.
   * The key also fixes the T3 Code command id, so a dispatch T3 Code took before its answer was lost is not taken again.
   */
  const canvasSends = new Map<string, Promise<void>>();
  /** The thread each comment link was sent to when no hand-off tracks the ticket, keyed by ticket and link, for Open T3 Code thread. */
  const linkedSends = new Map<string, string>();
  /** The one thread with the issue linked in T3 Code, or null when there is none, several, or T3 Code is slow to say. Throws when T3 Code fails. */
  const linkedThreadWithin = async (repo: string, ticketNumber: number): Promise<string | null> => {
    if (t3.linkedThread === undefined) return null;
    let timer: NodeJS.Timeout | undefined;
    return Promise.race([
      t3.linkedThread(repo, ticketNumber),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), linkedThreadDeadlineMs); }),
    ]).finally(() => clearTimeout(timer));
  };
  const remember = <V>(map: Map<string, V>, key: string, value: V): void => {
    map.delete(key);
    map.set(key, value);
    // Keep the newest few hundred; a send the server forgot only means a retry sends again.
    for (const oldest of map.keys()) {
      if (map.size <= 200) break;
      map.delete(oldest);
    }
  };
  const ticketKey = (repo: string, ticketNumber: number): string => `${repo.toLowerCase()}#${String(ticketNumber)}`;
  let lastAccount: HomeAccount | null = null;
  let accountRead: Promise<HomeAccount> | null = null;
  let accountAt = 0;
  const signedInAccount = (force = false): Promise<HomeAccount> => {
    if (!force && accountRead === null && homeState !== null) {
      accountRead = Promise.resolve(homeState.account);
      accountAt = Date.now();
    }
    if (accountRead === null || force || Date.now() - accountAt >= 30_000) {
      const read = accountReader().then((account) => {
        if (accountRead === read) observeAccount(account);
        return account;
      });
      accountRead = read;
      accountAt = Date.now();
      void read.catch(() => { if (accountRead === read) accountRead = null; });
    }
    return accountRead;
  };
  const clearAccountCaches = (response?: ServerResponse): void => {
    cacheRevision = Math.max(Date.now(), cacheRevision + 1);
    cacheScope = `${String(cacheRevision)}-${randomUUID()}`;
    response?.setHeader('x-wayfinder-cache-scope', cacheScope);
    homeState = null;
    homeRead = null;
    accountRead = null;
    repoList = null;
    repositories.clear();
    startupChecks.clear();
    prototypeCache.clear();
    standalone.clear();
    canvasSends.clear();
    linkedSends.clear();
    prototypesKnown.clear();
    destinationChecks.clear();
    prototypeFiles.clear();
  };
  const observeAccount = (account: HomeAccount): void => {
    const previous = lastAccount ?? homeState?.account;
    if (previous !== undefined && previous !== null && (previous.host !== account.host || previous.login !== account.login || previous.status !== account.status)) clearAccountCaches();
    lastAccount = account;
  };
  const signedInLogin = async (): Promise<string | null> => {
    const account = await signedInAccount();
    return account.status === 'ready' ? account.login : null;
  };
  const follow: Following | null = following ?? (fetcher === undefined ? { login: signedInLogin, store: new FollowStore() } : null);
  const viewerOf = async (forRepo: string): Promise<Viewer | null> => {
    const login = follow === null ? null : await follow.login();
    return follow === null || login === null ? null : { login, follows: await follow.store.follows(login, forRepo) };
  };
  const objectDestination = (link: ObjectLink, lookup = lookupObjectNode) => resolveObjectDestination(link, lookup, async (map) => {
    const viewer = await viewerOf(map.repo);
    return viewer !== null && isMapShown({ ...map, visibility: mapVisibility(map.body) }, viewer);
  }, { mapLabel: config.mapLabel, typePrefix: config.typePrefix });
  const signedInSettleAccount = async (): Promise<SettleAccount | null> => {
    const account = await signedInAccount();
    return account.status === 'ready' && account.login !== null ? { host: account.host, login: account.login } : null;
  };
  const settle: Settling | null = settling ?? (fetcher === undefined ? { account: signedInSettleAccount, store: new SettleStore() } : null);
  const repositories = new RepositoryStore({
    mapLabel: config.mapLabel,
    typePrefix: config.typePrefix,
    ...(fetcher === undefined ? {} : { fetcher }),
    ...(changeChecker === undefined ? {} : { changeChecker }),
    ...(snapshotCache ?? (fetcher === undefined ? {
      persistence: new RepositorySnapshotCache(),
      identity: async () => {
        const account = await signedInAccount();
        return account.status === 'ready' && account.login !== null ? `${account.host}/${account.login}` : null;
      },
    } : {})),
    ...(settle === null
      ? {}
      : {
          choices: async (forRepo: string) => {
            const account = await settle.account();
            return account === null ? {} : settle.store.choices(account, forRepo);
          },
        }),
    // Your own maps and the public maps you follow. Tests that inject a fetcher list every map.
    ...(follow === null ? {} : { viewer: viewerOf }),
  });
  const repoIcons = new Map<string, Promise<ResolvedRepoIcon | null>>();
  let repoList: Promise<string[]> | null = null;
  const authFlow = new AuthFlow();
  const trackingClient: HandOffTrackingClient | null =
    t3.readHandOffSnapshot === undefined
      ? null
      : {
          readHandOffSnapshot: () => t3.readHandOffSnapshot?.() ?? Promise.reject(new Error('T3 Code tracking is unavailable.')),
          ...(t3.subscribeShell === undefined
            ? {}
            : {
                subscribeShell: (sequence, onValue, onClose) =>
                  t3.subscribeShell?.(sequence, onValue, onClose) ?? Promise.reject(new Error('T3 Code tracking is unavailable.')),
              }),
        };
  const trackingStore = handOffStore ?? new HandOffStore({ filePath: handOffStorePath() });
  const handOffTracker = new HandOffTracker(
    trackingStore,
    trackingClient,
  );
  const mapWatcher =
    givenMapWatcher ?? new MapWatcher(githubMapWatchReader, {
      trackedPullRequests: (forRepo) => handOffTracker.trackedPullRequests(forRepo),
      ...(mapWatchStore === undefined ? {} : { stateStore: mapWatchStore }),
    });
  await mapWatcher.restore();
  /**
   * At start-up, before anything is watched: the maps of a repository that may be
   * watched, from its saved or fresh snapshot, or from the stored archive choices when it can't be read.
   * Restored watches on the others stop.
   */
  /** The maps the signed-in account archived by hand in a repository, read from `settled.json` alone. */
  const archivedByHand = async (forRepo: string): Promise<Set<number>> => {
    const account = settle === null ? null : await settle.account().catch(() => null);
    const choices = settle === null || account === null ? {} : await settle.store.choices(account, forRepo).catch(() => ({}));
    return new Set(Object.entries(choices).filter(([, choice]) => choice.settled).map(([number]) => Number(number)));
  };
  /** Each repository's running check on which maps may be watched, made at start-up or by an event stream before any snapshot. */
  const startupChecks = new Map<string, Promise<(mapNumber: number) => boolean>>();
  const startupCheck = (forRepo: string): Promise<(mapNumber: number) => boolean> => {
    const key = forRepo.toLowerCase();
    let check = startupChecks.get(key);
    if (check === undefined) {
      const made = watchableMaps(forRepo);
      // Kept only while it runs: once done, the snapshot it read answers, or a later stream checks again.
      void made.catch(() => undefined).finally(() => {
        if (startupChecks.get(key) === made) startupChecks.delete(key);
      });
      startupChecks.set(key, made);
      check = made;
    }
    return check;
  };
  /**
   * Which maps an event stream must not watch: closed, archived or gone in the snapshot read last. With nothing
   * read yet, as just after a restart, the repository's start-up check answers instead, made now if there is none.
   * Every map is decided after the last wait, so one archived while another repository was checked is still caught.
   */
  const unwatchable = async (targets: readonly MapWatchTarget[]): Promise<boolean[]> => {
    const checks = await Promise.all(
      targets.map((target) => (repositories.cached(target.repo) === null ? startupCheck(target.repo).catch(() => () => false) : undefined)),
    );
    return targets.map((target, index) => {
      const cached = repositories.cached(target.repo);
      if (cached === null) {
        const keep = checks[index];
        return keep !== undefined && !keep(target.mapNumber);
      }
      const map = cached.maps.find((candidate) => candidate.number === target.mapNumber);
      return map === undefined || !map.open || map.settled !== null;
    });
  };
  const watchableMaps = async (forRepo: string): Promise<(mapNumber: number) => boolean> => {
    const fromSnapshot = (snapshot: MapSnapshot): ((mapNumber: number) => boolean) => {
      const active = new Set(snapshot.maps.filter((map) => map.open && map.settled === null).map((map) => map.number));
      mapWatcher.reconcile(forRepo, active);
      return (mapNumber) => active.has(mapNumber);
    };
    try {
      // A saved snapshot may be out of date, so this waits for the first live read before resuming anything.
      return fromSnapshot(await repositories.currentForAction(forRepo));
    } catch {
      // The live read failed: the saved snapshot, if one loaded, still knows every kind of archive.
      const cached = repositories.cached(forRepo);
      if (cached !== null) return fromSnapshot(cached);
      const archived = await archivedByHand(forRepo);
      for (const mapNumber of archived) mapWatcher.stop(forRepo, mapNumber);
      return (mapNumber) => !archived.has(mapNumber);
    }
  };
  const reconcileMapWatches = (snapshot: MapSnapshot): void => {
    const active = new Set(snapshot.maps.filter((map) => map.open && map.settled === null).map((map) => map.number));
    mapWatcher.reconcile(snapshot.repo, active);
    autoMaps.reconcile(snapshot.repo, active);
    void mapWatcher.catchUp(snapshot.repo);
  };
  // A thread change is often a PR, CI or review change, so its map is read now rather than in two minutes.
  handOffTracker.onThreadChange((change) => mapWatcher.nudge(change.repo, change.mapNumber));
  const usageReadings = codexLimits !== undefined ? new UsageReadings(codexLimits) : fetcher === undefined ? new UsageReadings() : new UsageReadings(null);
  const stallSettings = givenStallSettings ?? (fetcher === undefined ? new StallSettingsStore() : memoryStallSettings());
  const notificationSettings =
    givenNotificationSettings ?? (fetcher === undefined ? new NotificationSettingsStore() : memoryNotificationSettings());
  /**
   * Stalls depend on the clock, hand-offs and settings, and pull requests change without the map
   * changing, so both are marked on each snapshot served rather than cached with it.
   */
  const withSignals = async (snapshot: MapSnapshot): Promise<MapSnapshot> =>
    markPullRequests(
      await markStalls(snapshot, {
        handOffs: (forRepo) => handOffTracker.repoHandOffs(forRepo),
        activity: (forRepo) => mapWatcher.activity(forRepo),
        settings: await stallSettings.get(),
        now: new Date(),
      }),
      (forRepo, tickets) => mapWatcher.ticketPullRequests(forRepo, tickets),
    );
  /** Tickets whose hand-off request is still in flight, keyed `owner/name#number`, so a double click can't start two. */
  const startingTickets = new Set<string>();
  const progressPanel =
    progress ??
    new ProgressService({
      login: signedInLogin,
      store: new ProgressSettingsStore(),
      completed: (login, since) => readCompletedTickets(login, { typePrefix: config.typePrefix, mapLabel: config.mapLabel, since }),
    });

  /** One entry per repository and map, since every prototype list costs GitHub calls. */
  const prototypeCache = new Map<string, { at: number; list: Promise<Prototype[]> }>();
  /** Each prototype list GitHub last gave, kept past its cache life so a link can open while GitHub is unreachable. */
  const prototypesKnown = new Map<string, { at: number; list: Prototype[] }>();
  /** For a link whose ticket a re-read did not find on its map, the snapshot that re-read gave. */
  const destinationChecks = new Map<string, string>();

  const clones =
    workspaces ??
    new WorkspaceResolver(
      {
        knownProjects: async () => t3.projects(await detect()),
        verify: verifyCheckout,
        ...fileStore(clonesFile()),
      },
      { repo, root: workspaceRoot },
    );

  /** The clone state plus whether this entry point can raise a folder picker. */
  const workspaceView = async (forRepo: string): Promise<WorkspaceState & { canChoose: boolean }> => ({
    ...(await clones.state(forRepo)),
    canChoose: chooseDirectory !== undefined,
  });

  /** `mapNumber` null asks for the whole repository, which the repository page wants in one read. */
  const prototypesOf = async (forRepo: string, mapNumber: number | null, force: boolean): Promise<Prototype[] | null> => {
    const snapshot = await repositories.snapshot(forRepo, false, mapNumber === null ? [] : [mapNumber]);
    const map = mapNumber === null ? null : snapshot.maps.find((candidate) => candidate.number === mapNumber);
    if (mapNumber !== null && map === undefined) return null;
    const key = prototypeKey(forRepo, mapNumber);
    const cached = prototypeCache.get(key);
    if (!force && cached !== undefined && Date.now() - cached.at < PROTOTYPE_TTL_MS) return cached.list;
    const at = Date.now();
    // Cache the ticket read as well: branches on settled maps need their ticket numbers.
    const list = map === null || map === undefined
      ? repositories.snapshot(forRepo, false, snapshot.maps.map((candidate) => candidate.number)).then((loaded) => fetchAllPrototypes(forRepo, loaded.maps, readPrototypeFile))
      : fetchPrototypes(forRepo, map, readPrototypeFile);
    prototypeCache.set(key, { at, list });
    list.then(
      (value) => { if ((prototypesKnown.get(key)?.at ?? -1) <= at) prototypesKnown.set(key, { at, list: value }); },
      () => { if (prototypeCache.get(key)?.list === list) prototypeCache.delete(key); },
    );
    return list;
  };
  const prototypeKey = (forRepo: string, mapNumber: number | null): string => `${forRepo}#${mapNumber === null ? 'all' : String(mapNumber)}`;

  /** A canvas link's prototypes, read now. When GitHub fails or does not answer in time, the list it last gave. */
  const destinationPrototypes = async (forRepo: string, mapNumber: number): Promise<Prototype[] | null> => {
    try {
      return await withinDeadline(prototypesOf(forRepo, mapNumber, true), destinationReadMs, 'GitHub did not list the prototypes in time.');
    } catch (error) {
      const known = prototypesKnown.get(prototypeKey(forRepo, mapNumber));
      if (known === undefined) throw error;
      return known.list;
    }
  };

  const find = (snapshot: MapSnapshot, mapNumber: number, ticketNumber: number): { map: WayfinderMap; ticket: MapTicket } | null => {
    const map = snapshot.maps.find((candidate) => candidate.number === mapNumber);
    // An issue off the map that one of its tickets links to opens and hands off like a ticket too.
    const ticket = map?.tickets.find((candidate) => candidate.number === ticketNumber) ?? map?.outside.find((candidate) => candidate.number === ticketNumber);
    return map && ticket ? { map, ticket } : null;
  };

  /**
   * Before a ticket or canvas link opens its map, re-read the repository when the cached map could be
   * behind GitHub: missing, without the linked ticket, or archived for a reason GitHub can undo. A ticket
   * added to a finished map leaves the map issue untouched, so only a read shows the map is active again.
   * A saved snapshot is never trusted for this: the first live read is awaited. A re-read joins no read
   * that began before the link, and a ticket it still does not find is not re-read for again until some
   * other read replaces that snapshot. Each wait is bounded; a failed or late read keeps the cached map.
   */
  const refreshDestinationMap = async (forRepo: string, mapNumber: number, ticketNumber: number): Promise<void> => {
    const deadline = <T>(read: Promise<T>): Promise<T> => withinDeadline(read, destinationReadMs, 'GitHub did not answer in time.');
    const check = `${forRepo}#${String(mapNumber)}#${String(ticketNumber)}`;
    const lacksTicket = (snapshot: MapSnapshot): boolean => {
      const map = snapshot.maps.find((candidate) => candidate.number === mapNumber);
      return map === undefined || (map.ticketsLoaded && !map.tickets.some((ticket) => ticket.number === ticketNumber));
    };
    try {
      const current = repositories.live(forRepo) ?? await deadline(repositories.currentForAction(forRepo));
      const map = current.maps.find((candidate) => candidate.number === mapNumber);
      const undoable = map?.settled != null && map.settled.reason !== 'manual';
      const unseen = lacksTicket(current) && destinationChecks.get(check) !== current.fetchedAt;
      if (!undoable && !unseen) return;
      const read = await deadline(repositories.fresh(forRepo));
      if (lacksTicket(read)) destinationChecks.set(check, read.fetchedAt);
      else destinationChecks.delete(check);
    } catch {
      // Unknown is not a change: the link opens on the map as last read.
    }
  };

  /**
   * Start one ticket's T3 Code thread and record it. The hand-off route and Start next's batches both
   * come through here. `threadOnly` is for batches: when the thread cannot start, report that rather than
   * falling back to the clipboard, which would hold only the last of several prompts.
   */
  const startTicketHandOff = async (
    requestedRepo: string,
    map: WayfinderMap | null,
    ticket: Ticket,
    options: { model: ModelChoice | null; tier: Tier | null; auto: AutoDecision | null; threadOnly: boolean; autoMap?: boolean },
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    if (ticket.state === 'done' || ticket.state === 'blocked') {
      return { status: 409, body: { error: `#${String(ticket.number)} is ${ticket.state}, so there is nothing to start.` } };
    }
    const ticketKey = `${requestedRepo.toLowerCase()}#${String(ticket.number)}`;
    const alreadyRunning = `#${String(ticket.number)} already has a hand-off in T3 Code. Open that thread instead of starting another.`;
    if (startingTickets.has(ticketKey)) return { status: 409, body: { error: alreadyRunning, handOffId: null } };
    startingTickets.add(ticketKey);
    try {
      const live = await handOffTracker.liveTicketHandOff(requestedRepo, ticket.number);
      if (live !== undefined) return { status: 409, body: { error: alreadyRunning, handOffId: live.id } };
      const runtime = await detect();
      const requestedBranch = ticketBranch(ticket);
      const steps = t3.steps(runtime);
      const result = await handOff(
        {
          title: `#${String(ticket.number)} ${ticket.title}`,
          workspaceRoot: await clones.resolve(requestedRepo),
          branch: requestedBranch,
          model: options.model,
          prompt: (worktree) =>
            buildPrompt({
              repo: requestedRepo,
              map,
              ticket,
              template: map ? template : undefined,
              ...(worktree ? { worktree } : {}),
            }),
        },
        options.threadOnly
          ? {
              ...steps,
              copy: () => Promise.reject(new Error('Start next does not use the clipboard.')),
              openApp: () => Promise.reject(new Error('Start next does not open an empty thread.')),
            }
          : steps,
      );
      const { tracking, ...publicResult } = result;
      try {
        const saved = await handOffTracker.record({
          repo: requestedRepo,
          mapNumber: map?.number ?? null,
          mapTitle: map?.title ?? null,
          ticketNumber: ticket.number,
          title: ticket.title,
          ...(options.auto === null ? (options.tier === null ? {} : { tier: options.tier }) : { tier: options.auto.final.tier, auto: options.auto }),
          environmentId: tracking?.environmentId ?? null,
          t3Origin: runtime.origin,
          projectId: tracking?.projectId ?? null,
          branch: tracking?.branch ?? null,
          worktreePath: tracking?.worktreePath ?? null,
          threadId: result.threadId,
          requestedBranch,
          rung: result.rung,
          ...(options.autoMap === true ? { autoMap: { model: options.model } } : {}),
        });
        return { status: 200, body: { ...publicResult, handOffId: saved.id } };
      } catch (error) {
        return {
          status: 200,
          body: {
            ...publicResult,
            handOffId: null,
            trackingWarning: `The hand-off started, but Wayfinder could not save its tracking record: ${(error as Error).message}`,
          },
        };
      }
    } finally {
      startingTickets.delete(ticketKey);
    }
  };

  /**
   * Take a ticket up again in the thread a usage limit stopped. The thread is read just before the message goes out,
   * because T3 Code or the user may have continued it already. It never starts a second thread.
   */
  const continueTicketHandOff = async (forRepo: string, ticket: Ticket, handOffId: string, runs: boolean): Promise<StartOutcome> => {
    const number = `#${String(ticket.number)}`;
    if (ticket.state !== 'claimed' && ticket.state !== 'frontier') return { kind: 'skipped', reason: `${number} is ${ticket.state}, so there is nothing to continue.` };
    const ticketKey = `${forRepo.toLowerCase()}#${String(ticket.number)}`;
    if (startingTickets.has(ticketKey)) return { kind: 'skipped', reason: `${number} is being started already.` };
    startingTickets.add(ticketKey);
    try {
      const known = await handOffTracker.observed();
      if (known === null || t3.sendToThread === undefined || t3.readPhoneThread === undefined) return { kind: 'failed', reason: 'T3 Code could not be reached to continue its thread.' };
      const live = known.find((item) => item.repo.toLowerCase() === forRepo.toLowerCase() && item.ticketNumber === ticket.number && isLiveHandOff(item));
      if (live !== undefined) return { kind: 'started', handOffId: live.id };
      if (runs) return { kind: 'stopped-again' };
      const handOff = known.find((item) => item.id === handOffId);
      if (handOff === undefined || handOff.threadId === null) return { kind: 'failed', reason: 'Its T3 Code thread is gone.' };
      if (handOff.autoMap === undefined || handOff.repo.toLowerCase() !== forRepo.toLowerCase() || handOff.ticketNumber !== ticket.number) return { kind: 'skipped', reason: 'Auto map did not start its thread.' };
      if (handOff.status !== 'failed' || handOff.lastError !== USAGE_LIMIT_LABEL) return { kind: 'skipped', reason: 'Its thread moved on by itself.' };
      const { threadId, environmentId } = handOff;
      let motion: ThreadMotion;
      try {
        motion = threadMotion(await t3.readPhoneThread(threadId, await detect()), new Date());
      } catch (error) {
        return { kind: 'failed', reason: `Its thread could not be read (${(error as Error).message}).` };
      }
      if (motion === 'running') return { kind: 'started', handOffId };
      if (motion === 'queued') return { kind: 'skipped', reason: 'Its thread already has a message waiting.' };
      if (motion === 'continues-itself') return { kind: 'skipped', reason: 'T3 Code continues its thread by itself.' };
      if (motion === 'finished') return { kind: 'skipped', reason: 'Its thread has finished.' };
      if (motion === 'settled') return { kind: 'failed', reason: 'Its thread is settled in T3 Code.' };
      const send = async (): Promise<void> => t3.sendToThread?.(threadId, CONTINUE_MESSAGE, continueKey(handOff), environmentId ?? undefined);
      try {
        // The key makes a second try after a lost answer the same message, never another one.
        await send().catch(send);
      } catch (error) {
        const arrived = (await handOffTracker.observed())?.some((item) => item.id === handOffId && isLiveHandOff(item));
        return arrived === true ? { kind: 'started', handOffId } : { kind: 'failed', reason: `Its thread did not take the message (${(error as Error).message}).` };
      }
      await handOffTracker.markContinued(handOffId);
      return { kind: 'started', handOffId };
    } finally {
      startingTickets.delete(ticketKey);
    }
  };

  const startNext = new StartNextRunner({
    ...(startNextIntervalMs === undefined ? {} : { intervalMs: startNextIntervalMs }),
    running: () => handOffTracker.liveCount(),
    lastErrors: (ids) => handOffTracker.lastErrors(ids),
    activeHandOffIds: async (ids) => {
      const wanted = new Set(ids);
      return new Set((await trackingStore.list()).filter((item) => wanted.has(item.id) && isLiveHandOff(item)).map((item) => item.id));
    },
    repick: (item): Promise<Repick> => autoMaps.repick(item),
    startOrder: (forRepo, mapNumber) => {
      const tickets = repositories.cached(forRepo)?.maps.find((candidate) => candidate.number === mapNumber)?.tickets ?? [];
      return criticalFirst(tickets.filter((ticket) => ticket.state === 'frontier'), tickets).map((ticket) => ticket.number);
    },
    onUsageStop: (batch) => {
      void autoMaps.usageStopped(batch).catch(() => undefined);
    },
    onTrialPassed: (forRepo, mapNumber) => {
      void autoMaps.trialPassed(forRepo, mapNumber).catch(() => undefined);
    },
    trialRun: async ({ repo: forRepo, mapNumber, ticketNumber, handOffId }) => {
      const known = await handOffTracker.observed();
      if (known === null) return null;
      const ticket = repositories.cached(forRepo)?.maps.find((candidate) => candidate.number === mapNumber)?.tickets.find((candidate) => candidate.number === ticketNumber);
      return { status: known.find((item) => item.id === handOffId)?.status ?? 'untracked', claimed: ticket?.state === 'claimed' };
    },
    startTicket: async ({ repo: batchRepo, mapNumber, item, auto }) => {
      const found = find(await repositories.currentForAction(batchRepo, [mapNumber]), mapNumber, item.ticketNumber);
      if (found === null) return { kind: 'skipped', reason: `#${String(item.ticketNumber)} is not on the map any more.` };
      // An Auto map ticket that waited in the queue starts nothing once its map is archived.
      if (auto && found.map.settled !== null) return { kind: 'skipped', reason: 'This map is archived.' };
      if (item.continues !== undefined) return continueTicketHandOff(batchRepo, found.ticket, item.continues, item.runs === true);
      if (found.ticket.state !== 'frontier') return { kind: 'skipped', reason: `#${String(item.ticketNumber)} is ${found.ticket.state}, not next.` };
      const reply = await startTicketHandOff(batchRepo, found.map, found.ticket, { model: item.model, tier: item.tier, auto: item.auto ?? null, threadOnly: true, autoMap: auto });
      const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
      if (reply.status === 409) return { kind: 'skipped', reason: text(reply.body['error']) ?? 'Already in T3 Code.' };
      if (reply.status === 200 && reply.body['rung'] === 'thread') return { kind: 'started', handOffId: text(reply.body['handOffId']) };
      return { kind: 'failed', reason: text(reply.body['notice']) ?? text(reply.body['error']) ?? 'T3 Code did not start the thread.' };
    },
  });

  /** Whether a map is archived in the snapshot read last. */
  const archivedNow = (forRepo: string, mapNumber: number): boolean => {
    const map = repositories.cached(forRepo)?.maps.find((candidate) => candidate.number === mapNumber);
    return map !== undefined && map.settled !== null;
  };

  /** Validate a start request and hand its tickets to the Start next runner. The route and the auto map both come through here. */
  const startNextBatch = async (requestedRepo: string, requested: unknown, wanted: () => boolean = () => true): Promise<{ status: number; body: Record<string, unknown> }> => {
    const body = requested as { map?: unknown; cap?: unknown; tickets?: unknown; auto?: unknown };
    const mapNumber = Number(body.map);
    if (!Number.isSafeInteger(mapNumber) || !Array.isArray(body.tickets) || body.tickets.length === 0) {
      return { status: 400, body: { error: 'Choose a map and at least one ticket to start.' } };
    }
    // An auto map starts a ticket the moment it became next, which the cached snapshot may not show yet.
    const auto = body.auto === true;
    const read = auto ? await repositories.refreshIfChanged(requestedRepo, [mapNumber]) : await repositories.currentForAction(requestedRepo, [mapNumber]);
    const map = read.maps.find((candidate) => candidate.number === mapNumber);
    if (map === undefined) return { status: 404, body: { error: 'No such map.' } };
    // Auto map starts nothing on an archived map, even from a batch that was waiting when it was archived.
    if (auto && map.settled !== null) return { status: 409, body: { error: 'This map is archived.' } };
    if ((await clones.resolve(requestedRepo)) === null) {
      return { status: 409, body: { error: `Choose a local clone of ${requestedRepo} before starting in T3 Code.` } };
    }
    // It may have been archived while the clone was looked up.
    if (auto && archivedNow(requestedRepo, mapNumber)) return { status: 409, body: { error: 'This map is archived.' } };
    const items = (body.tickets as Array<{ ticket?: unknown; tier?: unknown; model?: unknown; auto?: unknown; continues?: unknown; runs?: unknown }>).flatMap((entry): BatchRequestItem[] => {
      const ticket = map.tickets.find((candidate) => candidate.number === Number(entry.ticket));
      if (ticket === undefined) return [];
      const tier = TIERS.find((candidate) => candidate === entry.tier) ?? 'mid';
      return [
        {
          ticketNumber: ticket.number,
          title: ticket.title,
          tier,
          model: parseModelChoice(entry.model),
          auto: buildAutoDecision(entry.auto, new Date(), ticket.type),
          // Whether its thread can go on is checked when its turn comes.
          ...(auto && typeof entry.continues === 'string' ? { continues: entry.continues, ...(entry.runs === true ? { runs: true } : {}) } : ticket.state === 'frontier' ? {} : { skip: `#${String(ticket.number)} is ${ticket.state}, not next.` }),
        },
      ];
    });
    if (items.length === 0) return { status: 400, body: { error: 'None of those tickets are on this map.' } };
    if (!wanted()) return { status: 409, body: { error: 'Auto map was turned off.' } };
    return { status: 202, body: { batch: startNext.submit({ repo: requestedRepo, mapNumber, cap: normalizeCap(body.cap), items, auto }) } };
  };

  /** The auto map (#182): watches its maps and starts what becomes next with no page open. */
  const autoMaps = new AutoMapService({
    store: autoMapStore ?? (fetcher === undefined ? new AutoMapFileStore() : memoryAutoMapStore()),
    watcher: mapWatcher,
    loadMap: async (forRepo, mapNumber) => (await repositories.refreshIfChanged(forRepo, [mapNumber])).maps.find((candidate) => candidate.number === mapNumber) ?? null,
    submit: async (forRepo, request) => {
      // It may have been turned off, or hit a limit again, while the map was read.
      const reply = await startNextBatch(forRepo, request, () => autoMaps.setting(forRepo, request.map).enabled);
      return { ok: reply.status === 202, error: typeof reply.body['error'] === 'string' ? reply.body['error'] : null };
    },
    catalog: async () => t3.models(await detect()),
    usage: async () => {
      await usageReadings.refresh();
      return combineUsage([...startNext.usageLimits(), ...(await handOffTracker.usageLimitEvents())], usageReadings.snapshot(), new Date());
    },
    rate: (ticket, choice) => rateWithModel(ticket, choice, ratingRunner),
    notificationOn: async (kind) => (await notificationSettings.get())[kind],
    ...(onDesktopNotification === undefined ? {} : { desktop: onDesktopNotification }),
    ...(autoMapBatchMs === undefined ? {} : { batchMs: autoMapBatchMs }),
    ...(autoMapWaitCheckMs === undefined ? {} : { waitCheckMs: autoMapWaitCheckMs }),
    archived: archivedNow,
    usageReading: (instanceId) => usageReadings.read(instanceId),
    handledByHand: (forRepo, mapNumber) => startNext.handledByHand(forRepo, mapNumber),
    onResume: (forRepo, mapNumber, provider) => {
      startNext.clearUsageStops(forRepo, mapNumber);
      startNext.beginTrial(forRepo, mapNumber, provider);
    },
    onTrialEnd: (forRepo, mapNumber) => startNext.endTrial(forRepo, mapNumber),
    toContinue: async (forRepo, map, wait) => {
      const known = await handOffTracker.observed();
      if (known === null) throw new Error('T3 Code could not be read.');
      const found = stoppedByLimit(known, forRepo, map, wait);
      const again = found.filter((item) => failedAgain(item, wait)).map((item) => item.id);
      const errors = await handOffTracker.lastErrors(again);
      return found.map((item) => ({
        ticket: item.ticketNumber ?? 0,
        handOffId: item.id,
        tier: item.tier ?? 'mid',
        model: item.autoMap?.model ?? null,
        ...(isLiveHandOff(item) ? { runs: true } : {}),
        ...(again.includes(item.id) ? { failedAgain: { resetsAt: parseUsageLimit(errors.get(item.id) ?? '').resetsAt } } : {}),
      }));
    },
    watchable: startupCheck,
  });
  await autoMaps.init();

  let port = config.port;
  const phonePairing = phonePairingStore ?? new PhonePairingStore(join(homedir(), '.wayfinder-map', 'phones-v1.json'));
  const phones = new PhoneConnection({
    pairing: phonePairing,
    catalog: async (fresh = false) => t3.models(await detect(), fresh),
    tiers: () => autoMaps.tierModels(),
    start: async (phoneId, input) => {
      const fingerprint = phoneStartFingerprint(input);
      const previous = await phonePairing.reserveStart(phoneId, input.requestId, fingerprint);
      if (previous) return previous;
      let target: ReturnType<typeof find>;
      let workspace: string | null;
      try {
        const snapshot = await repositories.snapshot(input.repo, true, [input.map]);
        target = find(snapshot, input.map, input.ticket);
        workspace = await clones.resolve(input.repo);
      } catch {
        await phonePairing.abandonStart(phoneId, input.requestId);
        return { status: 503, body: { error: 'Desktop could not check this start. Retry the same request.', code: 'start_not_dispatched' } };
      }
      let reply: { status: number; body: Record<string, unknown> } = !workspace
        ? { status: 409, body: { error: 'This repository has no verified local clone.', code: 'workspace_unavailable' } }
        : target && (target.ticket.state !== 'frontier' || target.map.settled !== null)
        ? { status: 409, body: { error: 'Ticket is no longer ready to start.' } }
        : target
        ? await startTicketHandOff(input.repo, target.map, target.ticket, { model: input.model, tier: null, auto: null, threadOnly: true })
        : { status: 404, body: { error: 'Ticket does not belong to this map.' } };
      if (reply.status === 200 && reply.body['rung'] !== 'thread') reply = { status: 503, body: { error: 'T3 Code did not confirm a thread start.', code: 'start_unknown' } };
      const threadId = reply.body['threadId'];
      const receipt = reply.status === 200 && reply.body['handOffId'] === null && typeof threadId === 'string' && threadId.trim()
        ? { repo: input.repo, mapNumber: input.map, ticketNumber: input.ticket, threadId, createdAt: new Date().toISOString() }
        : undefined;
      await phonePairing.completeStart(phoneId, input.requestId, reply, receipt);
      return reply;
    },
    watch: async (repo, map, ticket, phoneId) => {
      const target = await handOffTracker.ticketThread(repo, ticket).catch(() => undefined);
      const receipt = await phonePairing.watchReceipt(phoneId, repo, map, ticket);
      if (receipt && t3.readPhoneThread && (!target || receipt.createdAt > target.createdAt)) {
        return { handOff: receipt, session: await t3.readPhoneThread(receipt.threadId, await detect()) };
      }
      if (!target || target.mapNumber !== map || !target.threadId || !t3.readPhoneThread) throw new Error('No session available for this ticket');
      return { handOff: { id: target.id, repo: target.repo, mapNumber: target.mapNumber, ticketNumber: target.ticketNumber, threadId: target.threadId, status: target.status, updatedAt: target.updatedAt }, session: await t3.readPhoneThread(target.threadId, await detect()) };
    },
  }, phoneConnectionOptions);
  if (enablePhoneAccess) phones.start();
  let url = `http://${config.host}:${String(port)}`;

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      json(response, 500, { error: (error as Error).message });
    });
  });
  server.on('close', () => {
    phones.close();
    handOffTracker.close();
    autoMaps.close();
    mapWatcher.close();
    startNext.close();
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (!hostAllowed(request)) {
      json(response, 403, { error: 'Only loopback hosts are accepted.' });
      return;
    }

    const requestUrl = new URL(request.url ?? '/', url);
    const path = requestUrl.pathname;
    response.setHeader('x-wayfinder-cache-scope', cacheScope);

    if (path === '/open' || path.startsWith('/open/')) {
      response.setHeader('Cache-Control', 'no-store');
      const link = parseObjectWebPath(path + requestUrl.search);
      const redirect = (location: string): void => {
        response.writeHead(302, { Location: location });
        response.end();
      };
      const failed = (status: number, error: string): void => {
        // A document needs a way back. API callers and the desktop resolver need the real status.
        if (request.method === 'GET' && (request.headers['sec-fetch-dest'] === 'document'
          || request.headers['sec-fetch-mode'] === 'navigate' || request.headers.accept?.includes('text/html'))) {
          redirect((link?.kind === 'prototype' ? GALLERY_PATH : '/') + '?linkError=unavailable');
        } else json(response, status, { error });
      };
      if (!link || request.method !== 'GET') {
        failed(400, 'Invalid Wayfinder destination.');
        return;
      }
      try {
        const scope = cacheScope;
        const node = await withinDeadline(lookupObjectNode(link.id), destinationReadMs, 'GitHub did not resolve the link in time.');
        if (link.kind === 'prototype') {
          const issue = standalonePrototypeIssue(node, config);
          if (issue) {
            // Recheck gallery membership, including legacy body lists on archived and hidden maps.
            if (!await signedInLogin() || scope !== cacheScope) return failed(404, 'This prototype is unavailable.');
            const gallery = await withinDeadline(standalone.read(issue.repo, true), destinationReadMs, 'GitHub did not list the prototypes in time.');
            if (scope !== cacheScope) return failed(404, 'This prototype is unavailable.');
            const route = await standaloneCanvasPath(link, issue, gallery, readPrototypeFile);
            if (!route || scope !== cacheScope) return failed(404, 'This prototype is unavailable.');
            return redirect(route);
          }
        }
        const destination = await objectDestination(link, async () => node);
        if (!destination) {
          failed(404, 'Destination not found or not available to this account.');
          return;
        }
        let target = destination.kind === 'repo' ? repoPath(destination.repo) : mapPath(destination.repo, destination.mapNumber);
        if (destination.kind === 'ticket' || destination.kind === 'prototype') {
          target += `?ticket=${destination.ticketNumber}`;
          await refreshDestinationMap(destination.repo, destination.mapNumber, destination.ticketNumber);
        }
        if (link.kind === 'prototype' && destination.kind === 'prototype') {
          if (link.revision) {
            const canvas = await pinnedCanvasRoute(link, destination, readPrototypeFile);
            if (!canvas) {
              failed(404, 'This canvas is not available at the requested revision.');
              return;
            }
            target = `${mapPath(destination.repo, destination.mapNumber)}?${new URLSearchParams({ ticket: String(destination.ticketNumber), canvasDestination: objectAppLink(link) })}`;
            return redirect(target);
          }
          const prototypes = await destinationPrototypes(destination.repo, destination.mapNumber);
          const prototype = prototypes?.filter(item => item.ticketNumber === destination.ticketNumber && item.canvases?.includes(link.canvas))
            .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
          if (!prototype) {
            failed(404, 'This canvas is no longer available in its original map.');
            return;
          }
          const params = new URLSearchParams({ ticket: String(destination.ticketNumber), canvas: prototypeFileUrl(destination.repo, prototype.branch, link.canvas, prototype.sha) });
          if (link.page) params.set('canvasPage', link.page);
          if (link.item) params.set('canvasItem', link.item);
          target = `${mapPath(destination.repo, destination.mapNumber)}?${params}`;
        }
        redirect(target);
      } catch (error) {
        failed(502, ghProblem(error));
      }
      return;
    }

    if (path.startsWith('/api/')) {
      if (!originAllowed(request, port)) {
        json(response, 403, { error: 'Cross-origin requests are not accepted.' });
        return;
      }

      if (path === '/api/phones' && request.method === 'GET') {
        json(response, 200, { connection: await phones.check(requestUrl.searchParams.has('refresh')), phones: await phonePairing.list(), code: await phonePairing.codeState() });
        return;
      }
      if (path === '/api/phones/code' && request.method === 'POST') {
        json(response, 200, await phones.code()); return;
      }
      if (path === '/api/phones/code' && request.method === 'DELETE') {
        await phonePairing.cancelCode(); json(response, 200, { cancelled: true }); return;
      }
      if (path === '/api/phones/revoke' && request.method === 'POST') {
        const input = await readBody(request) as { id?: unknown };
        if (typeof input.id !== 'string') { json(response, 400, { error: 'Choose a phone.' }); return; }
        await phonePairing.revoke(input.id); json(response, 200, { removed: true }); return;
      }

      if (path === '/api/canvas-destination' && request.method === 'GET') {
        response.setHeader('Cache-Control', 'no-store');
        const link = parseObjectAppLink(requestUrl.searchParams.get('target') ?? '');
        if (!link || link.kind !== 'prototype' || !link.revision || requestUrl.searchParams.getAll('target').length !== 1) {
          json(response, 400, { error: 'Invalid Wayfinder destination.' });
          return;
        }
        try {
          const destination = await objectDestination(link);
          const canvas = destination?.kind === 'prototype' ? await pinnedCanvasRoute(link, destination, readPrototypeFile) : null;
          if (!canvas || destination?.kind !== 'prototype') {
            json(response, 404, { error: 'This canvas is not available to this account at the requested revision.' });
            return;
          }
          json(response, 200, { repo: destination.repo, mapNumber: destination.mapNumber, ticketNumber: destination.ticketNumber, canvas });
        } catch (error) { json(response, 502, { error: ghProblem(error) }); }
        return;
      }

      if (path === '/api/snapshot') {
        if (repo === null) {
          json(response, 404, { error: 'Choose a repository from Home first.' });
          return;
        }
        const force = requestUrl.searchParams.get('refresh') === '1';
        const check = !force && requestUrl.searchParams.get('check') === '1';
        try {
          const snapshot = check
            ? await repositories.refreshIfChanged(repo, openedMaps(requestUrl))
            : await repositories.snapshot(repo, force, openedMaps(requestUrl));
          reconcileMapWatches(snapshot);
          json(response, 200, await withSignals(snapshot));
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (path === '/api/hand-offs' && request.method === 'GET') {
        json(response, 200, await handOffTracker.snapshot());
        return;
      }

      if (path === '/api/start-next' && request.method === 'GET') {
        json(response, 200, { batches: startNext.snapshot() });
        return;
      }

      if (path === '/api/provider-usage' && request.method === 'GET') {
        const events = [...startNext.usageLimits(), ...(await handOffTracker.usageLimitEvents())];
        await usageReadings.refresh();
        json(response, 200, { providers: combineUsage(events, usageReadings.snapshot(), new Date()) });
        return;
      }

      // Claude Code's status-line script posts its payload here (see docs/design/auto-tier-and-provider-usage.md).
      if (path === '/api/provider-usage/claude' && request.method === 'POST') {
        json(response, 200, { recorded: usageReadings.recordClaudeStatusLine(await readBody(request)) });
        return;
      }

      if (path === '/api/start-next/stop' && request.method === 'POST') {
        const body = (await readBody(request)) as { id?: unknown };
        if (typeof body.id !== 'string' || !startNext.stop(body.id)) {
          json(response, 404, { error: 'No such batch.' });
          return;
        }
        json(response, 200, { batches: startNext.snapshot() });
        return;
      }

      if (path === '/api/hand-offs/acknowledge' && request.method === 'POST') {
        const body = (await readBody(request)) as { id?: unknown };
        const id = typeof body.id === 'string' ? body.id : '';
        if (!(await handOffTracker.acknowledge(id))) {
          json(response, 404, { error: 'No such hand-off.' });
          return;
        }
        json(response, 200, { acknowledged: true });
        return;
      }

      if (path === '/api/hand-offs/model-change' && request.method === 'POST') {
        const body = (await readBody(request)) as { id?: unknown; at?: unknown; reason?: unknown };
        const reason = MODEL_CHANGE_REASONS.find((candidate) => candidate === body.reason);
        if (typeof body.id !== 'string' || typeof body.at !== 'string' || reason === undefined) {
          json(response, 400, { error: 'Say which hand-off and model change, and one of the known reasons.' });
          return;
        }
        if (!(await handOffTracker.confirmModelChange(body.id, body.at, reason))) {
          json(response, 404, { error: 'No such model change.' });
          return;
        }
        json(response, 200, { confirmed: true });
        return;
      }

      if (path === '/api/hand-offs/focus' && request.method === 'POST') {
        const body = (await readBody(request)) as { id?: unknown };
        const id = typeof body.id === 'string' ? body.id : '';
        const handOff = await handOffTracker.stored(id);
        if (handOff === undefined) {
          json(response, 404, { error: 'No such hand-off.' });
          return;
        }
        if (handOff.threadId === null || t3.focus === undefined) {
          json(response, 409, { error: 'This hand-off has no T3 Code thread to open.' });
          return;
        }
        try {
          // Select the hand-off's own thread, not just whatever T3 Code last showed (#322).
          await t3.focus({ environmentId: handOff.environmentId, threadId: handOff.threadId });
          json(response, 200, { opened: true });
        } catch (error) {
          json(response, 503, { error: (error as Error).message });
        }
        return;
      }

      if (path === '/api/home') {
        if (homeLoader === undefined) await signedInAccount(true);
        const force = requestUrl.searchParams.get('refresh') === '1';
        if (force || homeState === null) {
          const labels = config.mapLabel === 'wayfinder:map' ? [config.mapLabel] : ['wayfinder:map', config.mapLabel];
          const scope = cacheScope;
          const read = force ? (homeRead = loadHome(labels)) : (homeRead ??= loadHome(labels));
          latestHomeRead = read;
          try {
            const next = await read;
            if (scope !== cacheScope) throw new Error('GitHub account changed during discovery.');
            if (latestHomeRead !== read) throw new Error('Home discovery was replaced by a newer refresh.');
            observeAccount(next.account);
            homeState = next;
          } finally { if (homeRead === read) homeRead = null; }
        }
        json(response, 200, homeState);
        return;
      }

      if (path === '/api/progress') {
        json(response, 200, await progressPanel.state());
        return;
      }

      if (path === '/api/progress/settings' && request.method === 'POST') {
        try {
          json(response, 200, await progressPanel.save(await readBody(request)));
        } catch (error) {
          json(response, error instanceof ProgressError ? error.status : 400, { error: (error as Error).message });
        }
        return;
      }

      if (path === '/api/stall-settings') {
        if (request.method === 'POST') {
          const saved = await stallSettings.update(await readBody(request));
          if (saved === null) json(response, 400, { error: 'Stall settings take 3, 7, 14 or 30 days.' });
          else json(response, 200, saved);
          return;
        }
        json(response, 200, await stallSettings.get());
        return;
      }

      if (path === '/api/notification-settings') {
        if (request.method === 'GET') {
          json(response, 200, await notificationSettings.get());
        } else if (request.method === 'POST') {
          const saved = await notificationSettings.update(await readBody(request));
          if (saved === null) json(response, 400, { error: 'Choose on or off for at least one notification type.' });
          else json(response, 200, saved);
        } else {
          json(response, 405, { error: 'Use GET or POST for notification settings.' });
        }
        return;
      }

      if (path === '/api/desktop/notification' && request.method === 'POST') {
        const notification = parseDesktopNotification(await readBody(request));
        if (notification === null) {
          json(response, 400, { error: 'The desktop notification is invalid.' });
          return;
        }
        onDesktopNotification?.(notification);
        json(response, 200, { shown: onDesktopNotification !== undefined });
        return;
      }

      if (path === '/api/desktop/notifications/read' && request.method === 'POST') {
        onNotificationsRead?.();
        json(response, 200, { cleared: true });
        return;
      }

      if (path === '/api/repositories') {
        if (requestUrl.searchParams.get('refresh') === '1' || repoList === null) {
          const list = repoLister();
          repoList = list;
          list.catch(() => {
            if (repoList === list) repoList = null;
          });
        }
        try {
          json(response, 200, await repoList);
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (path === '/api/auth/status') {
        // Identity reads are live; an unchanged mark leaves discovery and snapshots intact.
        const account = await signedInAccount(true);
        response.setHeader('x-wayfinder-cache-scope', cacheScope);
        json(response, 200, account);
        return;
      }

      if (path === '/api/auth/flow') {
        json(response, 200, authFlow.snapshot());
        return;
      }

      if (path === '/api/auth/login' && request.method === 'POST') {
        clearAccountCaches(response);
        json(response, 202, authFlow.start(['auth', 'login', '--web', '--hostname', 'github.com', '--git-protocol', 'https', '--skip-ssh-key']));
        return;
      }

      if (path === '/api/auth/refresh' && request.method === 'POST') {
        const account = await signedInAccount(true);
        if (account.login === null || account.missingScopes.length === 0) {
          json(response, 409, { error: 'There are no missing scopes to grant.' });
          return;
        }
        clearAccountCaches(response);
        json(response, 202, authFlow.start(['auth', 'refresh', '-h', account.host, '-s', account.missingScopes.join(',')]));
        return;
      }

      if (path === '/api/auth/switch' && request.method === 'POST') {
        const body = (await readBody(request)) as { login?: unknown };
        const login = typeof body.login === 'string' ? body.login : '';
        const account = await signedInAccount(true);
        if (!account.accounts.includes(login)) {
          json(response, 400, { error: 'That account is not available in GitHub CLI.' });
          return;
        }
        await gh(['auth', 'switch', '-h', account.host, '-u', login]);
        clearAccountCaches(response);
        json(response, 200, await signedInAccount(true));
        return;
      }

      if (path === '/api/auth/logout' && request.method === 'POST') {
        const account = await signedInAccount(true);
        if (account.login === null) {
          json(response, 409, { error: 'No GitHub account is signed in.' });
          return;
        }
        await gh(['auth', 'logout', '-h', account.host, '-u', account.login]);
        clearAccountCaches(response);
        json(response, 200, await signedInAccount(true));
        return;
      }

      if (path === '/api/shutdown' && request.method === 'POST') {
        json(response, 200, { stopped: true });
        authFlow.cancel();
        t3.close?.();
        setImmediate(() => (onShutdown === undefined ? server.close() : onShutdown()));
        return;
      }

      if (path === '/api/updater') {
        const service = updater ?? defaultUpdater;
        json(response, 200, service.status ? service.status() : await service.check());
        return;
      }

      if (path === '/api/updater/check' && request.method === 'POST') {
        const service = updater ?? defaultUpdater;
        try {
          const status = await service.check();
          json(response, 200, status);
        } catch (error) {
          json(response, 500, { status: 'error', currentVersion: WAYFINDER_VERSION, error: (error as Error).message });
        }
        return;
      }

      if (path === '/api/updater/install' && request.method === 'POST') {
        const service = updater ?? defaultUpdater;
        if (!service.install) {
          json(response, 400, { error: 'Direct installation is only available in the desktop application.' });
          return;
        }
        // Legacy install-only owners validate readiness themselves, as before status was exposed.
        if (service.status && service.status().status !== 'ready') {
          json(response, 409, { error: 'No update is ready to install.' });
          return;
        }
        json(response, 200, { installing: true });
        // Installation closes this server, so acknowledge first and consume async failures.
        void Promise.resolve().then(() => service.install?.()).catch(() => undefined);
        return;
      }

      if (path === '/api/auto-map' && request.method === 'GET') {
        json(response, 200, autoMaps.view());
        return;
      }

      if (path === '/api/auto-map/map' && request.method === 'POST') {
        const body = (await readBody(request)) as { repo?: unknown; map?: unknown };
        const forRepo = typeof body.repo === 'string' ? normalizeRepo(body.repo) : null;
        const change = parseAutoMapChange(body);
        if (forRepo === null || !Number.isSafeInteger(body.map) || (body.map as number) <= 0 || change === null) {
          json(response, 400, { error: 'Name a repository, a map and what to change.' });
          return;
        }
        await autoMaps.change(forRepo, body.map as number, change);
        json(response, 200, autoMaps.view());
        return;
      }

      if (path === '/api/auto-map/settings' && request.method === 'POST') {
        if (!(await autoMaps.updateSettings(await readBody(request)))) {
          json(response, 400, { error: 'Send a cap, the tier models or the rater.' });
          return;
        }
        json(response, 200, autoMaps.view());
        return;
      }

      if (path === '/api/models') {
        try {
          json(response, 200, await t3.models(await detect()));
        } catch (error) {
          json(response, 503, { error: `T3 Code models unavailable: ${(error as Error).message}` });
        }
        return;
      }

      const scoped = parseScopedApiPath(path);
      const requestedRepo = scoped?.repo ?? (path === '/api/hand-off' || path === '/api/prototypes' || path === '/api/ticket' ? repo : null);

      if (path === '/api/standalone' && request.method === 'GET') {
        const login = await signedInLogin();
        const scope = cacheScope;
        const registered = login ? await localCanvasReader(login) : [];
        if (scope !== cacheScope) { json(response, 409, { error: 'The account changed. Refresh prototypes.' }); return; }
        json(response, 200, { repositories: [...new Set([...(repo ? [repo] : []), ...registered.map(entry => entry.repo)])] });
        return;
      }

      if (scoped?.action === 'standalone' && request.method === 'GET') {
        if (standaloneRepo(scoped.repo) !== scoped.repo) { json(response, 400, { error: 'Invalid repository.' }); return; }
        const login = await signedInLogin();
        if (!login) { json(response, 401, { error: 'Sign in to GitHub to load standalone prototypes.' }); return; }
        const scope = cacheScope;
        try {
          const list = await standalone.read(scoped.repo, requestUrl.searchParams.get('refresh') === '1');
          const records = list.some(c => c.issue === null) ? await localCanvasReader(login) : [];
          if (scope !== cacheScope) { json(response, 409, { error: 'The account changed. Refresh prototypes.' }); return; }
          json(response, 200, { prototypes: list.map(c => c.issue !== null ? c : {
            ...c, threadLinked: !!t3.sendToThread && feedbackTarget(c, records) !== null,
          }) });
        } catch (error) { json(response, 502, { error: ghProblem(error) }); }
        return;
      }

      if (path === '/api/events' && request.method === 'GET') {
        const targets = parseMapWatchTargets(requestUrl);
        if (targets === null) {
          json(response, 400, { error: 'Name one or more maps with repeated ?watch=owner/repo:number parameters.' });
          return;
        }
        const active: MapWatchTarget[] = [];
        const ended: MapWatchTarget[] = [];
        const unwatched = await unwatchable(targets);
        targets.forEach((target, index) => {
          if (unwatched[index] === true) {
            mapWatcher.stop(target.repo, target.mapNumber);
            ended.push(target);
          } else {
            active.push(target);
          }
        });
        streamMapEvents(request, response, mapWatcher, active, requestUrl.searchParams.get('after'), ended);
        return;
      }

      if (requestedRepo !== null && (scoped?.action === 'ticket' || path === '/api/ticket')) {
        const ticketParam = requestUrl.searchParams.get('number') ?? requestUrl.searchParams.get('ticket');
        if (!ticketParam || Number.isNaN(Number(ticketParam))) {
          json(response, 400, { error: 'Missing or invalid ticket number parameter.' });
          return;
        }
        const ticketNumber = Number(ticketParam);
        try {
          const snapshot = await repositories.snapshot(requestedRepo, false);
          let foundMap: WayfinderMap | null = null;
          let foundTicket: Ticket | null = null;
          for (const candidateMap of snapshot.maps) {
            const candidate = candidateMap.tickets.find((t) => t.number === ticketNumber);
            if (candidate) {
              foundMap = candidateMap;
              foundTicket = candidate;
              break;
            }
          }
          if (!foundTicket) {
            const read = await fetchTicketWithParent(requestedRepo, ticketNumber, config.typePrefix);
            foundTicket = read?.ticket ?? null;
            // A ticket on a settled map: open that map so the answer names it.
            const parent = read?.parent ?? null;
            if (parent !== null && snapshot.maps.some((candidate) => candidate.number === parent && !candidate.ticketsLoaded)) {
              foundMap = (await repositories.snapshot(requestedRepo, false, [parent])).maps.find((candidate) => candidate.number === parent) ?? null;
              foundTicket = foundMap?.tickets.find((t) => t.number === ticketNumber) ?? foundTicket;
            }
          }
          if (!foundTicket) {
            json(response, 404, { error: `Ticket #${String(ticketNumber)} not found in ${requestedRepo}.` });
            return;
          }
          json(response, 200, {
            ticket: foundTicket,
            map: foundMap ? { number: foundMap.number, title: foundMap.title } : null,
          });
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (requestedRepo !== null && (scoped?.action === 'prototypes' || path === '/api/prototypes')) {
        try {
          const asked = requestUrl.searchParams.get('map');
          const list = await prototypesOf(requestedRepo, asked === null ? null : Number(asked), requestUrl.searchParams.get('refresh') === '1');
          if (list === null) json(response, 404, { error: 'No such map.' });
          else json(response, 200, list);
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'prototype-head' && request.method === 'GET') {
        const branch = requestUrl.searchParams.get('branch') ?? '';
        if (!branch.startsWith(PROTOTYPE_BRANCH_PREFIX) || branch.split('/').some((part) => part === '' || part === '.' || part === '..')) {
          json(response, 400, { error: 'Name a prototype branch with ?branch=prototype/<name>.' });
          return;
        }
        try {
          json(response, 200, { sha: await fetchBranchHead(requestedRepo, branch) });
        } catch (error) {
          json(response, 502, { error: ghProblem(error) });
        }
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'events' && request.method === 'GET') {
        const mapNumber = Number(requestUrl.searchParams.get('map'));
        if (!Number.isSafeInteger(mapNumber) || mapNumber <= 0) {
          json(response, 400, { error: 'Name a map with ?map=<number>.' });
          return;
        }
        // EventSource treats 204 as a completed stream and does not keep reconnecting.
        if ((await unwatchable([{ repo: requestedRepo, mapNumber }]))[0] === true) {
          mapWatcher.stop(requestedRepo, mapNumber);
          response.writeHead(204);
          response.end();
          return;
        }
        streamMapEvents(request, response, mapWatcher, [{ repo: requestedRepo, mapNumber }], requestUrl.searchParams.get('after'));
        return;
      }

      // Canvas notes (#213): one comment on a prototype ticket, and only a canvas-notes comment.
      if (requestedRepo !== null && scoped?.action === 'canvas-notes' && request.method === 'POST') {
        const body = (await readBody(request)) as { ticket?: unknown; body?: unknown; canvas?: unknown };
        const ticketNumber = Number(body.ticket);
        if (!isCanvasNotesComment(body.body) || (body.ticket !== null && (!Number.isSafeInteger(ticketNumber) || ticketNumber <= 0))) {
          json(response, 400, { error: 'Name a prototype ticket and send the canvas notes comment.' });
          return;
        }
        try {
          if (body.canvas !== undefined) {
            const account = await signedInAccount(true);
            if (account.status !== 'ready' || !account.login) { json(response, 401, { error: 'Sign in to GitHub and try again.' }); return; }
            const scope = cacheScope;
            const canvas = notesBoard(requestedRepo, body, await standalone.read(requestedRepo, true));
            if (!canvas || scope !== cacheScope) {
              json(response, 409, { error: 'This standalone prototype changed. Refresh it before sending your notes.' });
              return;
            }
            if (canvas.issue === null) {
              const target = feedbackTarget(canvas, await localCanvasReader(account.login));
              if (!target || !t3.sendToThread || scope !== cacheScope) {
                json(response, 409, { error: 'The original T3 Code thread is unavailable. Copy your notes instead.' });
                return;
              }
              const key = createHash('sha256').update(JSON.stringify([target, canvas.repo, canvas.branch, canvas.sha, body.body])).digest('hex');
              let sent = canvasSends.get(key);
              if (!sent) {
                sent = t3.sendToThread(target.threadId, body.body, key, target.environmentId);
                remember(canvasSends, key, sent);
                void sent.catch(() => { if (canvasSends.get(key) === sent) canvasSends.delete(key); });
              }
              try { await sent; json(response, 200, { sentToThread: true }); }
              catch (error) { t3Unavailable(response, error); }
              return;
            }
          } else if (body.ticket === null || (await fetchTicket(requestedRepo, ticketNumber, config.typePrefix))?.type !== 'prototype') {
            json(response, 404, { error: `#${String(ticketNumber)} is not a prototype ticket.` });
            return;
          }
          const posted = await postIssueComment(requestedRepo, ticketNumber, body.body);
          // The ticket's tracked thread, if any, so the viewer offers Send to T3 Code (#322). Otherwise the
          // one T3 Code thread with this issue linked; a failed or ambiguous lookup keeps the copy fallback.
          // A store that could not be read is no evidence of "no hand-off", so it offers no linked thread either.
          const thread = await handOffTracker.ticketThread(requestedRepo, ticketNumber).then((found) => ({ found }), () => null);
          // The comment is already on GitHub, so a failed or slow lookup is the copy fallback.
          const linked = thread !== null && thread.found === undefined
            ? await linkedThreadWithin(requestedRepo, ticketNumber).catch(() => null)
            : null;
          json(response, 200, { ...posted, handOffId: thread?.found?.id ?? null, linkedThread: linked !== null });
        } catch (error) {
          json(response, 502, { error: ghProblem(error) });
        }
        return;
      }

      // Send to T3 Code (#322): the posted comment's link into the prototype ticket's tracked thread, only on the button.
      if (requestedRepo !== null && scoped?.action === 'canvas-thread' && request.method === 'POST') {
        const body = (await readBody(request)) as { ticket?: unknown; url?: unknown };
        const ticketNumber = Number(body.ticket);
        if (!Number.isSafeInteger(ticketNumber) || ticketNumber <= 0 || !isTicketCommentUrl(requestedRepo, ticketNumber, body.url)) {
          json(response, 400, { error: 'Name the ticket and the link to its canvas-notes comment.' });
          return;
        }
        try {
          // The tracked thread first, then the one thread with this issue linked in T3 Code.
          const tracked = await handOffTracker.ticketThread(requestedRepo, ticketNumber);
          const handOffId = tracked?.threadId == null ? null : tracked.id;
          const threadId = tracked?.threadId ?? await linkedThreadWithin(requestedRepo, ticketNumber);
          if (threadId === null || t3.sendToThread === undefined) {
            json(response, 404, { error: 'Wayfinder doesn’t know this ticket’s thread.', reason: 'no-thread' });
            return;
          }
          const sendToThread = t3.sendToThread;
          const key = `${threadId}\n${body.url}`;
          let sent = canvasSends.get(key);
          if (sent === undefined) {
            sent = sendToThread(threadId, canvasNotesThreadMessage(ticketNumber, body.url), key);
            remember(canvasSends, key, sent);
            sent.catch(() => {
              if (canvasSends.get(key) === sent) canvasSends.delete(key);
            });
          }
          await sent;
          if (handOffId === null) remember(linkedSends, `${ticketKey(requestedRepo, ticketNumber)}\n${body.url}`, threadId);
          json(response, 200, { sent: true, handOffId });
        } catch (error) {
          t3Unavailable(response, error);
        }
        return;
      }

      // Open T3 Code thread, after a send to a thread found by its linked issue rather than a hand-off.
      if (requestedRepo !== null && scoped?.action === 'canvas-thread-open' && request.method === 'POST') {
        const body = (await readBody(request)) as { ticket?: unknown; url?: unknown };
        const ticketNumber = Number(body.ticket);
        if (!Number.isSafeInteger(ticketNumber) || ticketNumber <= 0 || !isTicketCommentUrl(requestedRepo, ticketNumber, body.url)) {
          json(response, 400, { error: 'Name the ticket and the link to its canvas-notes comment.' });
          return;
        }
        try {
          // The thread this server sent that comment's link to, never one found again: the issue may be linked elsewhere since.
          const threadId = linkedSends.get(`${ticketKey(requestedRepo, ticketNumber)}\n${body.url}`);
          if (threadId === undefined || t3.focus === undefined) {
            json(response, 404, { error: 'Wayfinder hasn’t sent this ticket’s notes to a T3 Code thread.', reason: 'no-thread' });
            return;
          }
          // The running server's own thread, so its environment is the running one.
          await t3.focus({ environmentId: null, threadId });
          json(response, 200, { opened: true });
        } catch (error) {
          t3Unavailable(response, error);
        }
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'settle' && request.method === 'POST') {
        const body = (await readBody(request)) as { map?: unknown; settled?: unknown };
        const mapNumber = Number(body.map);
        if (!Number.isSafeInteger(mapNumber) || mapNumber <= 0 || typeof body.settled !== 'boolean') {
          json(response, 400, { error: 'Name a map and whether it is archived.' });
          return;
        }
        const account = settle === null ? null : await settle.account();
        if (settle === null || account === null) {
          json(response, 409, { error: 'Sign in with GitHub to archive maps.' });
          return;
        }
        try {
          const at = new Date().toISOString();
          await settle.store.set(account, requestedRepo, mapNumber, { settled: body.settled, at });
          const snapshot =
            (await repositories.settle(requestedRepo, mapNumber, body.settled ? { reason: 'manual', since: at } : null)) ??
            (await repositories.snapshot(requestedRepo, false));
          reconcileMapWatches(snapshot);
          json(response, 200, await withSignals(snapshot));
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'follow' && request.method === 'POST') {
        const body = (await readBody(request)) as { map?: unknown; followed?: unknown };
        const mapNumber = Number(body.map);
        if (!Number.isSafeInteger(mapNumber) || mapNumber <= 0 || typeof body.followed !== 'boolean') {
          json(response, 400, { error: 'Name a map and whether you follow it.' });
          return;
        }
        const login = follow === null ? null : await follow.login();
        if (follow === null || login === null) {
          json(response, 409, { error: 'Sign in with GitHub to follow maps.' });
          return;
        }
        try {
          // Only a public map can be followed; unfollowing always works, even once a map went private.
          const listed = repositories.cached(requestedRepo) ?? (await repositories.snapshot(requestedRepo, false));
          if (body.followed && !listed.publicMaps.some((map) => map.number === mapNumber)) {
            json(response, 404, { error: `Map #${String(mapNumber)} is not a public map by someone else.` });
            return;
          }
          await follow.store.set(login, requestedRepo, mapNumber, body.followed);
          repositories.invalidate(requestedRepo);
          json(response, 200, await repositories.snapshot(requestedRepo, true));
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (requestedRepo !== null && (scoped?.action === 'snapshot' || path === '/api/snapshot')) {
        const force = requestUrl.searchParams.get('refresh') === '1';
        const check = !force && requestUrl.searchParams.get('check') === '1';
        try {
          const snapshot = check
            ? await repositories.refreshIfChanged(requestedRepo, openedMaps(requestUrl))
            : await repositories.snapshot(requestedRepo, force, openedMaps(requestUrl));
          reconcileMapWatches(snapshot);
          json(response, 200, await withSignals(snapshot));
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
        }
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'workspace') {
        if (request.method === 'GET') {
          json(response, 200, await workspaceView(requestedRepo));
          return;
        }
        if (request.method === 'POST') {
          const body = (await readBody(request)) as { path?: unknown; choose?: unknown; cloneTarget?: unknown };
          if (body.cloneTarget === true) {
            if (chooseDirectory === undefined) {
              json(response, 409, { error: 'This window cannot open a folder picker.' });
              return;
            }
            const target = await chooseDirectory('clone');
            if (target === null) {
              json(response, 200, { cancelled: true });
              return;
            }
            json(response, 200, { target });
            return;
          }
          let picked = typeof body.path === 'string' && body.path.trim().length > 0 ? body.path.trim() : null;
          if (picked === null && body.choose === true) {
            if (chooseDirectory === undefined) {
              json(response, 409, { error: 'This window cannot open a folder picker.', ...(await workspaceView(requestedRepo)) });
              return;
            }
            picked = await chooseDirectory('workspace');
            if (picked === null) {
              json(response, 200, { cancelled: true, ...(await workspaceView(requestedRepo)) });
              return;
            }
          }
          if (picked === null) {
            json(response, 400, { error: 'No folder was given.' });
            return;
          }
          try {
            await clones.choose(requestedRepo, picked);
          } catch (error) {
            json(response, 400, { error: (error as Error).message, ...(await workspaceView(requestedRepo)) });
            return;
          }
          json(response, 200, await workspaceView(requestedRepo));
          return;
        }
      }

      if (requestedRepo !== null && scoped?.action === 'clone' && request.method === 'POST') {
        const body = (await readBody(request)) as { target?: unknown };
        const target = typeof body.target === 'string' ? body.target.trim() : '';
        if (target.length === 0) {
          json(response, 400, { error: 'Choose a folder for the clone.', ...(await workspaceView(requestedRepo)) });
          return;
        }
        try {
          const clonedPath = await cloneRepository(requestedRepo, target);
          await clones.choose(requestedRepo, clonedPath);
        } catch (error) {
          const status = error instanceof RepositoryCloneError ? error.statusCode : 502;
          json(response, status, { error: (error as Error).message, ...(await workspaceView(requestedRepo)) });
          return;
        }
        json(response, 201, await workspaceView(requestedRepo));
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'icon') {
        try {
          let pending = repoIcons.get(requestedRepo);
          if (pending === undefined) {
            const repo = requestedRepo;
            pending = resolveRepoIcon(repo);
            repoIcons.set(repo, pending);
            // A failed lookup (rate limit, offline) is retried a minute later instead of hiding the image all session.
            pending.catch(() => setTimeout(() => repoIcons.delete(repo), REPO_ICON_RETRY_MS).unref());
          }
          const icon = await pending;
          if (icon === null) {
            json(response, 404, { error: 'No repository icon found.' });
            return;
          }
          response.writeHead(200, {
            'content-type': icon.contentType,
            'content-length': icon.data.length,
            'cache-control': 'no-cache',
          });
          response.end(icon.data);
          return;
        } catch (error) {
          json(response, 502, { error: (error as Error).message });
          return;
        }
      }

      if (requestedRepo !== null && scoped?.action === 'new-map' && request.method === 'POST') {
        const body = (await readBody(request)) as { goal?: unknown; preview?: unknown; copyOnly?: unknown; model?: unknown; tier?: unknown };
        const goal = typeof body.goal === 'string' ? body.goal.trim() : '';
        if (goal.length === 0) {
          json(response, 400, { error: 'Say what you want to accomplish first.' });
          return;
        }
        const prompt = buildNewMapPrompt({ repo: requestedRepo, goal, mapLabel: config.mapLabel, typePrefix: config.typePrefix });
        if (body.preview === true) {
          json(response, 200, { prompt });
          return;
        }
        if (body.copyOnly === true) {
          json(response, 200, { prompt, ...(await copyOnly(prompt)) });
          return;
        }
        // Planning a map runs in the repository's clone, so starting one needs a verified checkout (#6).
        const workspaceRoot = await clones.resolve(requestedRepo);
        if (workspaceRoot === null) {
          json(response, 409, { error: `Choose a local clone of ${requestedRepo} before starting in T3 Code.`, prompt });
          return;
        }
        const runtime = await detect();
        const tier = typeof body.tier === 'string' && TIERS.includes(body.tier as Tier) ? (body.tier as Tier) : null;
        const result = await handOff(
          {
            title: `New map: ${goal.replace(/\s+/g, ' ').slice(0, 48)}`,
            workspaceRoot,
            branch: 'wayfinder/new-map',
            model: parseModelChoice(body.model),
            prompt: () => prompt,
          },
          t3.steps(runtime),
        );
        const { tracking, ...publicResult } = result;
        try {
          const saved = await handOffTracker.record({
            repo: requestedRepo,
            mapNumber: null,
            mapTitle: goal,
            ticketNumber: null,
            title: goal,
            tier,
            environmentId: tracking?.environmentId ?? null,
            t3Origin: runtime.origin,
            projectId: tracking?.projectId ?? null,
            branch: tracking?.branch ?? null,
            worktreePath: tracking?.worktreePath ?? null,
            threadId: result.threadId,
            requestedBranch: 'wayfinder/new-map',
            rung: result.rung,
          });
          json(response, 200, { ...publicResult, handOffId: saved.id });
        } catch (error) {
          json(response, 200, {
            ...publicResult,
            handOffId: null,
            trackingWarning: `The hand-off started, but Wayfinder could not save its tracking record: ${(error as Error).message}`,
          });
        }
        return;
      }

      if (requestedRepo !== null && (scoped?.action === 'hand-off' || path === '/api/hand-off') && request.method === 'POST') {
        const body = (await readBody(request)) as {
          map?: number;
          ticket?: number;
          preview?: boolean;
          copyOnly?: boolean;
          model?: unknown;
          tier?: unknown;
          auto?: unknown;
        };

        const snapshot = await repositories.currentForAction(requestedRepo, Number.isSafeInteger(Number(body.map)) ? [Number(body.map)] : []);
        let map: WayfinderMap | null = null;
        let ticket: Ticket | null = null;

        if (body.map !== undefined && body.map !== null && !Number.isNaN(Number(body.map)) && body.ticket !== undefined) {
          const found = find(snapshot, Number(body.map), Number(body.ticket));
          if (found) {
            map = found.map;
            ticket = found.ticket;
          }
        }

        if (!ticket && body.ticket !== undefined && !Number.isNaN(Number(body.ticket))) {
          const ticketNumber = Number(body.ticket);
          for (const candidateMap of snapshot.maps) {
            const candidate = candidateMap.tickets.find((t) => t.number === ticketNumber);
            if (candidate) {
              map = candidateMap;
              ticket = candidate;
              break;
            }
          }
          if (!ticket) {
            ticket = await fetchTicket(requestedRepo, ticketNumber, config.typePrefix);
          }
        }

        if (!ticket) {
          json(response, 404, { error: 'No such ticket.' });
          return;
        }

        if (body.preview === true) {
          // A start names the worktree it prepares. Without one, or when only copying is possible, the plain prompt goes out.
          const startable = ticket.state !== 'done' && ticket.state !== 'blocked';
          const workspaceRoot = startable ? await clones.resolve(requestedRepo) : null;
          const worktree = workspaceRoot === null ? null : await t3.previewWorktree?.(await detect(), workspaceRoot, ticketBranch(ticket));
          json(response, 200, {
            prompt: buildPrompt({ repo: requestedRepo, map, ticket, template: map ? template : undefined, ...(worktree ? { worktree } : {}) }),
          });
          return;
        }
        const prompt = buildPrompt({ repo: requestedRepo, map, ticket, template: map ? template : undefined });
        if (body.copyOnly === true) {
          json(response, 200, { prompt, ...(await copyOnly(prompt)) });
          return;
        }
        const tier = typeof body.tier === 'string' && TIERS.includes(body.tier as Tier) ? (body.tier as Tier) : null;
        const reply = await startTicketHandOff(requestedRepo, map, ticket, { model: parseModelChoice(body.model), tier, auto: buildAutoDecision(body.auto, new Date(), ticket.type), threadOnly: false });
        json(response, reply.status, reply.body);
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'auto-rate' && request.method === 'POST') {
        const body = (await readBody(request)) as { map?: unknown; tickets?: unknown; model?: unknown };
        const mapNumber = Number(body.map);
        const choice = parseModelChoice(body.model);
        if (!Number.isSafeInteger(mapNumber) || !Array.isArray(body.tickets) || choice === null) {
          json(response, 400, { error: 'Choose a map, its tickets and a model to rate with.' });
          return;
        }
        const map = (await repositories.currentForAction(requestedRepo, [mapNumber])).maps.find((candidate) => candidate.number === mapNumber);
        if (map === undefined) {
          json(response, 404, { error: 'No such map.' });
          return;
        }
        const wanted = map.tickets.filter((ticket) => (body.tickets as unknown[]).includes(ticket.number)).slice(0, 16);
        const ratings = await Promise.all(wanted.map(async (ticket) => ({ ticket: ticket.number, ...(await rateWithModel(ticket, choice, ratingRunner)) })));
        json(response, 200, { ratings });
        return;
      }

      if (requestedRepo !== null && scoped?.action === 'start-next' && request.method === 'POST') {
        const reply = await startNextBatch(requestedRepo, await readBody(request));
        json(response, reply.status, reply.body);
        return;
      }

      json(response, 404, { error: `No route for ${path}` });
      return;
    }

    const prototypeFile = parsePrototypeFilePath(path);
    if (prototypeFile !== null) {
      if (!hostAllowed(request)) {
        response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Forbidden');
        return;
      }
      try {
        const bytes = viewerPrototypeBytes(prototypeFile.file, await prototypeFiles.get(prototypeFile.repo, prototypeFile.branch, prototypeFile.file, prototypeFile.sha));
        response.writeHead(200, {
          'content-type': MIME[extensionOf(prototypeFile.file)] ?? 'application/octet-stream',
          'content-security-policy': PROTOTYPE_CSP,
          'x-content-type-options': 'nosniff',
          'cache-control': prototypeFile.sha && prototypeFile.renderVersion ? 'public, max-age=31536000, immutable' : 'no-store',
        });
        response.end(bytes);
      } catch (error) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(`Not on ${prototypeFile.branch}: ${prototypeFile.file}\n\n${(error as Error).message}`);
      }
      return;
    }

    const shot = parsePrototypeShotPath(path);
    if (shot !== null) {
      if (!hostAllowed(request)) {
        response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Forbidden');
        return;
      }
      try {
        const bytes = await fetchDefaultBranchFile(shot.repo, `${PROTOTYPE_SHOTS_DIR}/${shot.file}`);
        response.writeHead(200, {
          'content-type': MIME[extensionOf(shot.file)] ?? 'application/octet-stream',
          'x-content-type-options': 'nosniff',
          'cache-control': 'max-age=300',
        });
        response.end(bytes);
      } catch (error) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(`No screenshot ${shot.file}\n\n${(error as Error).message}`);
      }
      return;
    }

    const pageRoute = parseRepoPagePath(path);
    const file =
      path === '/settings'
        ? 'settings.html'
        : path === '/' || path === GALLERY_PATH || path === '/new-map' || pageRoute?.mapNumber === null
          ? 'home.html'
          : pageRoute !== null
            ? 'index.html'
            : path.replace(/^\/+/, '');
    if (file.includes('..')) {
      json(response, 400, { error: 'Bad path' });
      return;
    }

    try {
      const bytes = await readFile(join(uiDir, file));
      const extension = file.slice(file.lastIndexOf('.'));
      response.writeHead(200, {
        'content-type': MIME[extension] ?? 'application/octet-stream',
        'cache-control': 'no-store',
        'content-security-policy': PAGE_CSP,
      });
      response.end(extension === '.html' ? bytes.toString('utf8').replace('<head>', `<head><meta name="wayfinder-cache-scope" content="${cacheScope}">`) : bytes);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    }
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once('error', onError);
    server.listen(config.port, config.host, () => {
      server.off('error', onError);
      resolve();
    });
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('Wayfinder server did not report a TCP port');
  }
  port = address.port;
  url = `http://${config.host}:${String(port)}`;
  server.once('close', () => authFlow.cancel());

  return { server, url, flushPrototypeFiles: () => prototypeFiles.flush() };
}

function parseScopedApiPath(path: string): { repo: string; action: ScopedApiAction } | null {
  const match = /^\/api(\/repos\/[^/]+\/[^/]+)\/(snapshot|hand-off|new-map|prototypes|standalone|ticket|workspace|clone|icon|events|settle|follow|start-next|auto-rate|canvas-notes|canvas-thread|canvas-thread-open|prototype-head)$/.exec(path);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const route = parseRepoPagePath(match[1]);
  if (route === null || route.mapNumber !== null) return null;
  return { repo: route.repo, action: match[2] as ScopedApiAction };
}

type MapTicket = WayfinderMap['tickets'][number];

interface MapWatchTarget {
  repo: string;
  mapNumber: number;
}

function parseMapWatchTargets(url: URL): MapWatchTarget[] | null {
  const values = url.searchParams.getAll('watch');
  if (values.length === 0 || values.length > 200) return null;
  const targets: MapWatchTarget[] = [];
  for (const value of values) {
    const separator = value.lastIndexOf(':');
    const repo = separator < 0 ? null : normalizeRepo(value.slice(0, separator));
    const mapNumber = Number(separator < 0 ? Number.NaN : value.slice(separator + 1));
    if (repo === null || !Number.isSafeInteger(mapNumber) || mapNumber <= 0) return null;
    if (!targets.some((target) => target.repo.toLowerCase() === repo.toLowerCase() && target.mapNumber === mapNumber)) {
      targets.push({ repo, mapNumber });
    }
  }
  return targets;
}

/** `?map=N`: the settled map a page opened, whose tickets it needs read. */
function openedMaps(url: URL): number[] {
  const mapNumber = Number(url.searchParams.get('map'));
  return Number.isSafeInteger(mapNumber) && mapNumber > 0 ? [mapNumber] : [];
}

/**
 * Server-sent events for one map: its recent history first, then each change as the
 * watcher finds it. The browser resends the last `id` on reconnect, so nothing repeats.
 */
function streamMapEvents(
  request: IncomingMessage,
  response: ServerResponse,
  watcher: MapWatcher,
  targets: readonly MapWatchTarget[],
  after: string | null,
  ended: readonly MapWatchTarget[] = [],
): void {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  response.flushHeaders();
  const send = (event: MapEvent): void => {
    response.write(`id: ${String(event.id)}\nevent: map\ndata: ${JSON.stringify(event)}\n\n`);
  };
  const headerId = Number(request.headers['last-event-id']);
  const queryId = Number(after ?? 0);
  const lastId = Number.isFinite(headerId) && headerId > 0 ? headerId : Number.isFinite(queryId) ? queryId : 0;
  const history = targets.flatMap((target) => watcher.history(target.repo, target.mapNumber, lastId)).sort((a, b) => a.id - b.id);
  for (const event of history) send(event);
  const stops = new Map<string, () => void>();
  for (const target of ended) {
    response.write(`event: watch-ended\ndata: ${JSON.stringify(target)}\n\n`);
  }
  for (const target of targets) {
    const id = `${target.repo.toLowerCase()}#${String(target.mapNumber)}`;
    const stop = watcher.watch(target.repo, target.mapNumber, send, () => {
      if (response.destroyed) return;
      response.write(`event: watch-ended\ndata: ${JSON.stringify(target)}\n\n`);
      stops.delete(id);
      if (stops.size === 0) response.end();
    });
    stops.set(id, stop);
  }
  if (targets.length === 0) response.end();
  response.once('close', () => {
    for (const stop of stops.values()) stop();
    stops.clear();
  });
}

async function copyOnly(prompt: string): Promise<{ copied: boolean; error: string | null }> {
  try {
    await copyToClipboard(prompt);
    return { copied: true, error: null };
  } catch (error) {
    return { copied: false, error: (error as Error).message };
  }
}

export { DEFAULT_TEMPLATE };
