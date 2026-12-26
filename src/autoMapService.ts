import type { Calibration } from './autoCalibration.js';
import { autoDecisionBody, pickAuto, rateByRules, tierMappingOf } from './autoPick.js';
import type { ProviderUsage, Rating } from './autoPick.js';
import { criticalFirst } from './criticalFirst.js';
import { buildCalibrations, rateByRulesTimed, shadowTickets, sharesRatingModel } from './autoShadow.js';
import type { RatingAnswer } from './autoShadow.js';
import type { ModelRatingResult } from './autoRater.js';
import { autoMapKey, autoMapUsageStop, autoStartTickets, AUTO_MAP_TIERS, parseAutoMapSetting, resolveAutoMapTier, turnedOff, turnedOn } from './autoMap.js';
import type { AutoMapSetting, AutoMapStartBody, AutoMapTier } from './autoMap.js';
import { repickQueued } from './autoRepick.js';
import type { Repick } from './autoRepick.js';
import { clockWentBack, limitInReading, mergeWaits, waitFor, waitIsDue } from './autoMapWait.js';
import type { AutoMapWait } from './autoMapWait.js';
import { NOTICE_LIMIT } from './autoMapStore.js';
import type { AutoMapEntry, AutoMapMachineSettings, AutoMapNotice, AutoMapStateStore } from './autoMapStore.js';
import { parseResetTime } from './limitReset.js';
import type { MapEvent } from './mapWatch.js';
import type { MapWatcher } from './mapWatcher.js';
import { liveChoice, parseAutoRater, parseCalibrationMode, parseTierModels } from './models.js';
import type { ModelCatalog, ModelChoice, Tier } from './models.js';
import type { DesktopNotification, NotificationKind } from './notifications.js';
import { readingHolds } from './providerUsage.js';
import type { UsageReading } from './providerUsage.js';
import { normalizeCap } from './startNext.js';
import type { Batch, BatchItem, UsageLimit } from './startNextRunner.js';
import type { Ticket, WayfinderMap } from './types.js';

/* The auto map's trigger, run in the server (#182): it keeps watching a map while no page is open, hands off what becomes next, and turns itself off on a usage limit, until the limit resets when Resume after limits is on. */

const BATCH_MS = 400;
/** How often turning a map on tries to read what is next on it, and how long it waits between tries. */
const READ_ATTEMPTS = 3;
const RETRY_MS = 5000;
/** How often waiting maps are looked at. Reading the clock each time, rather than one long timer, survives sleep and clock changes. */
const WAIT_CHECK_MS = 30_000;
/** How many looks in a row may fail to read a due map before it is only tried at the ordinary 30-minute check. */
const FAILED_READS = 10;
/** The most tickets one batch asks a model to rate, as the auto-rate route allows. */
const MAX_RATED = 16;
/** A notice the page has not picked up in this long is stale news. */
const NOTICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface AutoMapServiceDeps {
  store: AutoMapStateStore;
  watcher: Pick<MapWatcher, 'watch' | 'catchUp'>;
  /** The map as it is now, or null when it cannot be read. */
  loadMap: (repo: string, mapNumber: number) => Promise<WayfinderMap | null>;
  /** Hands one batch to the Start next runner. `ok` is false when it did not accept the request. */
  submit: (repo: string, body: AutoMapStartBody) => Promise<{ ok: boolean; error: string | null }>;
  /** What T3 Code can run, or null while it cannot be reached. */
  catalog: () => Promise<ModelCatalog | null>;
  usage: () => Promise<Readonly<Record<string, ProviderUsage>>>;
  rate: (ticket: Ticket, choice: ModelChoice) => Promise<ModelRatingResult>;
  /** Whether Settings lets this kind of notification through. */
  notificationOn: (kind: NotificationKind) => Promise<boolean>;
  /** The desktop app's OS notification. Absent in the CLI. */
  desktop?: (notification: DesktopNotification) => void;
  /** Whether the map is archived as last read. A batch checks it again just before it submits or posts ready notices. */
  archived?: (repo: string, mapNumber: number) => boolean;
  /** A provider instance's usage reading, taken now where that is possible. It can say when a limit resets, or that it has not yet. */
  usageReading?: (instanceId: string) => Promise<UsageReading | null>;
  /** A map's tickets the user confirmed or stopped by hand, which resuming leaves alone. */
  handledByHand?: (repo: string, mapNumber: number) => readonly number[];
  /** The map resumes after a limit: what the limit stopped is history, and one ticket must now go first on this provider. */
  onResume?: (repo: string, mapNumber: number, provider: string | null) => void;
  /** The map was turned off while one ticket went first, so the others go back to next. */
  onTrialEnd?: (repo: string, mapNumber: number) => void;
  /** The map's tickets whose thread the limit it waited for stopped, to continue there. Throws while T3 Code cannot be read. */
  toContinue?: (repo: string, map: WayfinderMap, wait: AutoMapWait) => Promise<ContinuedTicket[]>;
  /**
   * At start-up, which of a repository's maps may be watched: archived ones may not. Without it every map
   * that is on is watched at once.
   */
  watchable?: (repo: string) => Promise<(mapNumber: number) => boolean>;
  now?: () => Date;
  batchMs?: number;
  retryMs?: number;
  waitCheckMs?: number;
}

/** A ticket a usage limit cut off: the hand-off whose thread takes it up again, and what it ran on. */
export interface ContinuedTicket {
  ticket: number;
  handOffId: string;
  tier: Tier;
  model: ModelChoice | null;
  /** T3 Code or the user continued it already, so it needs no message and no free slot. */
  runs?: boolean;
  /** It was continued after the reset and hit the limit again, with the reset time that run named. */
  failedAgain?: { resetsAt: string | null };
}

/** What the page reads: every map's setting, the machine settings, and the notices to put in its inbox. */
export interface AutoMapView {
  maps: Array<{ repo: string; mapNumber: number; stop: UsageLimit | null; /** Resumed, with one ticket going first to see whether the limit is gone. */ trying: boolean; wait: Pick<AutoMapWait, 'at' | 'known' | 'byHand'> | null } & AutoMapSetting>;
  settings: AutoMapMachineSettings;
  notices: AutoMapNotice[];
}

export type AutoMapChange =
  | { op: 'enable'; tier?: AutoMapTier; resumeAfterLimits?: boolean }
  | { op: 'disable' }
  | { op: 'tier'; tier: AutoMapTier }
  /** The Resume after limits switch. Turning it off ends a wait, which leaves the auto map off. */
  | { op: 'after-limits'; on: boolean }
  /** Resume now, without waiting for the limit to reset. Changes nothing on a map that is not waiting. */
  | { op: 'resume' }
  /** A setting the page kept in its browser before the server held them. Taken only for a map the server has none for. */
  | { op: 'import'; setting: AutoMapSetting };

export function parseAutoMapChange(value: unknown): AutoMapChange | null {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const tier = AUTO_MAP_TIERS.find((candidate) => candidate === raw['tier']);
  const after = raw['resumeAfterLimits'];
  if (raw['op'] === 'enable') return { op: 'enable', ...(tier === undefined ? {} : { tier }), ...(typeof after === 'boolean' ? { resumeAfterLimits: after } : {}) };
  if (raw['op'] === 'after-limits') return typeof raw['on'] === 'boolean' ? { op: 'after-limits', on: raw['on'] } : null;
  if (raw['op'] === 'resume') return { op: 'resume' };
  if (raw['op'] === 'disable') return { op: 'disable' };
  if (raw['op'] === 'tier') return tier === undefined ? null : { op: 'tier', tier };
  if (raw['op'] === 'import') return { op: 'import', setting: parseAutoMapSetting(raw['setting']) };
  return null;
}

interface Pending {
  repo: string;
  mapNumber: number;
  setting: AutoMapSetting;
  events: Map<number, MapEvent>;
}

function desktopNotificationOf(notice: AutoMapNotice, waiting: boolean): DesktopNotification {
  const ticket = `#${String(notice.ticketNumber)} ${notice.ticketTitle}`;
  return {
    kind: notice.kind,
    title: `${notice.repo} · Map #${String(notice.mapNumber)} ${notice.mapTitle}`,
    body: notice.kind === 'unblocked' ? `Ready to start: ${ticket}` : waiting ? `A usage limit stopped auto map, which resumes by itself: ${ticket}` : `Auto map turned off by a usage limit: ${ticket}`,
    repo: notice.repo,
    mapNumber: notice.mapNumber,
    ticketNumber: notice.ticketNumber,
  };
}

/**
 * Starts the tickets that become next on every map whose auto map is on, with or without a page. It collects
 * a map's events for a moment, then hands them to Start next as one batch, so the cap and the queue work as they do
 * for Start next. Events from a catch-up after a quit start nothing (#124).
 */
export class AutoMapService {
  private readonly entries = new Map<string, AutoMapEntry>();
  private readonly stops = new Map<string, () => void>();
  /** Why each map's auto map last turned itself off. Kept in memory only: it is the provider's own words. */
  private readonly limits = new Map<string, UsageLimit>();
  private readonly pending = new Map<string, Pending>();
  private settings: AutoMapMachineSettings = { cap: null, tierModels: null, rater: null, calibration: null };
  private notices: AutoMapNotice[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waitTimer: ReturnType<typeof setInterval> | null = null;
  /** The clock at the last look at the waits, to notice it going back. */
  private lastSeen: Date;
  /** Maps whose wait is being ended right now, so two looks never resume one twice. */
  private readonly resuming = new Set<string>();
  private readonly failedReads = new Map<string, number>();
  /** Maps the last look did not find in their repository. */
  private readonly missing = new Set<string>();
  private persistTail: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly now: () => Date;

  constructor(private readonly deps: AutoMapServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.lastSeen = this.now();
  }

  /** Settles once start-up has watched the saved maps that may be watched. */
  resumed: Promise<void> = Promise.resolve();

  /**
   * Load what was saved and start watching every map that is on, so a quit and restart keeps it going. With
   * `watchable`, an archived map is left unwatched; that check runs in the background so start-up doesn't wait on it.
   */
  async init(): Promise<void> {
    const state = await this.deps.store.load();
    this.settings = state.settings;
    this.notices = this.fresh(state.notices);
    for (const entry of state.maps) {
      const { trial } = entry;
      this.entries.set(autoMapKey(entry.repo, entry.mapNumber), entry);
      // The tickets that waited for the first one were only in memory, so the map waits again, and is due at once.
      if (trial !== null && entry.setting.resumeAfterLimits) this.put({ ...entry, setting: turnedOff(entry.setting), trial: null, wait: { ...trial, ...this.dueNow() } });
    }
    this.keepTime();
    const repos = new Set<string>();
    for (const entry of this.entries.values()) if (entry.setting.enabled) repos.add(entry.repo);
    const watchable = this.deps.watchable;
    if (watchable === undefined) {
      for (const repo of repos) this.resume(repo, () => true);
      return;
    }
    this.resumed = Promise.all(
      [...repos].map(async (repo) => {
        // A check that fails watches nothing; the next snapshot of the repository watches what is active.
        const keep = await watchable(repo).catch(() => () => false);
        this.resume(repo, keep);
      }),
    ).then(() => undefined);
  }

  private resume(repo: string, keep: (mapNumber: number) => boolean): void {
    if (this.closed) return;
    for (const entry of this.entries.values()) {
      if (entry.repo === repo && entry.setting.enabled && keep(entry.mapNumber)) this.watch(entry);
    }
    void this.deps.watcher.catchUp(repo).catch(() => undefined);
  }

  view(): AutoMapView {
    return {
      maps: [...this.entries.values()].map((entry) => ({
        repo: entry.repo,
        mapNumber: entry.mapNumber,
        ...entry.setting,
        stop: this.limits.get(autoMapKey(entry.repo, entry.mapNumber)) ?? null,
        trying: entry.trial !== null,
        wait: entry.wait === null ? null : { at: entry.wait.at, known: entry.wait.known, byHand: [...entry.wait.byHand] },
      })),
      settings: structuredClone(this.settings),
      notices: structuredClone(this.notices),
    };
  }

  setting(repo: string, mapNumber: number): AutoMapSetting {
    return this.entries.get(autoMapKey(repo, mapNumber))?.setting ?? parseAutoMapSetting(undefined);
  }

  /** Change one map's setting. Turning it on starts watching the map, with no page needed. */
  async change(repo: string, mapNumber: number, change: AutoMapChange): Promise<void> {
    const id = autoMapKey(repo, mapNumber);
    const known = this.entries.get(id);
    const current = known?.setting ?? parseAutoMapSetting(undefined);
    let wait = known?.wait ?? null;
    let trial = known?.trial ?? null;
    let resumedAt = known?.resumedAt ?? null;
    let next: AutoMapSetting;
    if (change.op === 'resume') {
      if (known !== undefined && wait !== null) await this.resumeNow(known, wait);
      return;
    }
    if (change.op === 'enable') {
      next = turnedOn(current, this.now(), change.tier, change.resumeAfterLimits);
      // Saving the settings of a map that is trying one ticket keeps its trial, which must still count as this run's.
      if (trial !== null) next = { ...next, enabledAt: current.enabledAt };
      this.limits.delete(id);
      wait = null;
      resumedAt = null;
    } else if (change.op === 'disable') {
      next = turnedOff(current);
      if (trial !== null) this.deps.onTrialEnd?.(repo, mapNumber);
      wait = null;
      trial = null;
      resumedAt = null;
    } else if (change.op === 'tier') {
      next = { ...current, tier: change.tier };
    } else if (change.op === 'after-limits') {
      next = { ...current, resumeAfterLimits: change.on };
      if (!change.on) wait = null;
    } else {
      if (known !== undefined) return;
      next = change.setting;
    }
    const entry = this.put({ repo, mapNumber, setting: next, wait, trial, resumedAt });
    if (next.enabled) {
      this.watch(entry);
      void this.deps.watcher.catchUp(repo).catch(() => undefined);
    } else {
      this.unwatch(id);
    }
    // Before the save, which can fail after the map is already on and watched in memory.
    if (change.op === 'enable' && !current.enabled) void this.startAlreadyNext(repo, mapNumber, next).catch(() => undefined);
    await this.persist();
  }

  /** Keep a map's entry, stamped later than the one it replaces even when the clock went back. */
  private put(entry: Omit<AutoMapEntry, 'updatedAt'>): AutoMapEntry {
    const id = autoMapKey(entry.repo, entry.mapNumber);
    const before = Date.parse(this.entries.get(id)?.updatedAt ?? '') || 0;
    const stamped = { ...entry, updatedAt: new Date(Math.max(this.now().getTime(), before + 1)).toISOString() };
    this.entries.set(id, stamped);
    this.keepTime();
    return stamped;
  }

  /** Look at the waits from time to time while there are any. */
  private keepTime(): void {
    const waiting = !this.closed && [...this.entries.values()].some((entry) => entry.wait !== null);
    if (!waiting) {
      if (this.waitTimer !== null) clearInterval(this.waitTimer);
      this.waitTimer = null;
    } else if (this.waitTimer === null) {
      this.lastSeen = this.now();
      this.waitTimer = setInterval(() => void this.checkWaits().catch(() => undefined), this.deps.waitCheckMs ?? WAIT_CHECK_MS);
      this.waitTimer.unref();
    }
  }

  /** Resume every map whose wait is over. A map that cannot be read keeps waiting and is tried again at the next look. */
  async checkWaits(): Promise<void> {
    const now = this.now();
    const wentBack = clockWentBack(this.lastSeen, now);
    this.lastSeen = now;
    await Promise.all(
      [...this.entries].map(async ([id, entry]) => {
        const { wait } = entry;
        if (this.closed || wait === null || this.resuming.has(id)) return;
        this.resuming.add(id);
        try {
          if (this.deps.archived?.(entry.repo, entry.mapNumber) === true) await this.endWait(entry);
          // A time worked out on a clock that was wrong is no longer known.
          else if (wentBack || clockWentBack(new Date(wait.since), now)) await this.putOff(entry, wait, null);
          else if (waitIsDue(wait, now)) await this.resumeIfReset(entry, wait);
        } finally {
          this.resuming.delete(id);
        }
      }),
    );
  }

  private dueNow(): Pick<AutoMapWait, 'at' | 'known'> {
    return { at: this.now().toISOString(), known: false };
  }

  /** Resume now, whatever the provider's reading says. While the map or T3 Code cannot be read it stays due, so the next look tries again. */
  private async resumeNow(entry: AutoMapEntry, wait: AutoMapWait): Promise<void> {
    const id = autoMapKey(entry.repo, entry.mapNumber);
    if (this.resuming.has(id)) return;
    this.resuming.add(id);
    try {
      const due = this.put({ ...entry, wait: { ...wait, ...this.dueNow() } });
      await this.resumeIfReset(due, due.wait ?? wait, true);
    } finally {
      this.resuming.delete(id);
    }
  }

  private async resumeIfReset(entry: AutoMapEntry, wait: AutoMapWait, asked = false): Promise<void> {
    const id = autoMapKey(entry.repo, entry.mapNumber);
    const same = (): boolean => !this.closed && this.entries.get(id) === entry;
    // Another Wayfinder process may have resumed or cancelled it already. Its newer word is the one that counts.
    const stored = (await this.deps.store.load()).maps.find((candidate) => autoMapKey(candidate.repo, candidate.mapNumber) === id);
    if (!same()) return;
    if (stored !== undefined && Date.parse(stored.updatedAt) > Date.parse(entry.updatedAt)) {
      this.entries.set(id, stored);
      if (stored.setting.enabled) this.watch(stored);
      this.keepTime();
      return;
    }
    const limit = asked ? undefined : await this.limitNow(wait.provider);
    if (!same()) return;
    if (limit !== undefined) {
      await this.putOff(entry, wait, limit);
      return;
    }
    let map = await this.deps.loadMap(entry.repo, entry.mapNumber).catch(() => undefined);
    const over = map != null && (!map.open || map.settled !== null);
    // Without T3 Code nothing can continue or start, which is no different from a map that cannot be read.
    const threads = map == null || over ? [] : await (this.deps.toContinue?.(entry.repo, map, wait) ?? Promise.resolve([])).catch(() => undefined);
    if (threads === undefined) map = undefined;
    if (!same()) return;
    // Often just a computer that woke up without its network yet, so look again soon before settling for the slow check.
    const failed = map === undefined ? (this.failedReads.get(id) ?? 0) + 1 : 0;
    this.failedReads.set(id, failed);
    if (map === undefined && failed < FAILED_READS) return;
    // One read without the map could be a bad read. Two in a row are a map that was deleted.
    const gone = map === null && this.missing.has(id);
    if (map === null) this.missing.add(id);
    else this.missing.delete(id);
    if (map === undefined) {
      this.failedReads.delete(id);
      await this.putOff(entry, wait, null);
    } else if (gone || over) {
      this.missing.delete(id);
      await this.endWait(entry);
    } else if (map !== null) {
      const again = asked ? undefined : threads?.find((thread) => thread.failedAgain !== undefined)?.failedAgain;
      // T3 Code tried a thread right after the reset and it failed, so the limit is still there.
      if (again !== undefined) await this.putOff(entry, wait, again.resetsAt === null ? null : parseResetTime(again.resetsAt, this.now()));
      else await this.turnBackOn(entry, wait, map, threads ?? []);
    }
  }

  /** The reset time of a limit this provider still shows, null when it gives no time, or undefined when it shows no limit. */
  private async limitNow(provider: string | null): Promise<Date | null | undefined> {
    if (provider === null || this.deps.usageReading === undefined) return undefined;
    const reading = await this.deps.usageReading(provider).catch(() => null);
    return limitInReading(reading, reading !== null && readingHolds(reading, this.now()));
  }

  private async putOff(entry: AutoMapEntry, wait: AutoMapWait, resetsAt: Date | null): Promise<void> {
    this.put({ ...entry, wait: { ...waitFor({ provider: wait.provider, resetsAt, byHand: wait.byHand, now: this.now() }), providers: wait.providers } });
    await this.persist();
  }

  /** The map was archived, closed or deleted, so its wait ends and the auto map stays off. */
  private async endWait(entry: AutoMapEntry): Promise<void> {
    this.put({ ...entry, wait: null, resumedAt: null });
    await this.persist();
  }

  /**
   * Resume: turn the map on again, continue the threads the limit stopped, then start what is next, but not what the
   * user handled by hand. One ticket goes first, and the runner holds the rest until it shows that the limit is gone.
   */
  private async turnBackOn(entry: AutoMapEntry, wait: AutoMapWait, map: WayfinderMap, threads: readonly ContinuedTicket[]): Promise<void> {
    const { repo, mapNumber } = entry;
    const now = this.now();
    const byHand = new Set([...wait.byHand, ...(this.deps.handledByHand?.(repo, mapNumber) ?? [])]);
    const resumed = this.put({ ...entry, setting: turnedOn(entry.setting, now), wait: null, trial: { ...wait, byHand: [...byHand] }, resumedAt: now.toISOString() });
    this.limits.delete(autoMapKey(repo, mapNumber));
    this.deps.onResume?.(repo, mapNumber, wait.provider);
    this.watch(resumed);
    void this.deps.watcher.catchUp(repo).catch(() => undefined);
    const continued = threads.filter((thread) => !byHand.has(thread.ticket));
    const except = new Set([...byHand, ...continued.map((thread) => thread.ticket)]);
    const nothing = continued.length === 0 && !map.tickets.some((ticket) => ticket.state === 'frontier' && !except.has(ticket.number));
    if (nothing) await this.trialPassed(repo, mapNumber);
    else void this.startResumed(resumed, map, continued, except).catch(() => undefined);
    await this.persist();
  }

  /** One batch with the threads to continue in front, so they get the slots before anything new. */
  private async startResumed(entry: AutoMapEntry, map: WayfinderMap, continued: readonly ContinuedTicket[], except: ReadonlySet<number>): Promise<void> {
    const { repo, mapNumber, setting } = entry;
    const next = criticalFirst(map.tickets.filter((ticket) => ticket.state === 'frontier' && !except.has(ticket.number)), map.tickets).map((ticket) => ticket.number);
    const fresh = next.length === 0 ? [] : await this.entriesFor(setting.tier, map, next);
    // A tier change replaces the setting but keeps the map on; only turning it off, or on again, ends this.
    const current = this.setting(repo, mapNumber);
    if (this.closed || !current.enabled || current.enabledAt !== setting.enabledAt) return;
    const threads = continued.map(({ ticket, handOffId, tier, model, runs }) => ({ ticket, tier, model, continues: handOffId, ...(runs === true ? { runs } : {}) }));
    const result = await this.deps
      .submit(repo, { map: mapNumber, cap: normalizeCap(this.settings.cap), auto: true, tickets: [...threads, ...fresh] })
      .catch((error: unknown) => ({ ok: false, error: (error as Error).message }));
    const now = this.entries.get(autoMapKey(repo, mapNumber));
    if (result.ok || this.closed || now?.trial == null) return;
    // Nothing was taken on, so the map waits as before rather than sit idle.
    this.deps.onTrialEnd?.(repo, mapNumber);
    this.unwatch(autoMapKey(repo, mapNumber));
    this.put({ ...now, setting: turnedOff(now.setting), trial: null, wait: { ...waitFor({ provider: now.trial.provider, resetsAt: null, byHand: now.trial.byHand, now: this.now() }), providers: now.trial.providers } });
    await this.persistWithRetry();
  }

  /** The first ticket showed that the limit is gone, so the notice that it stopped the map is out of date. */
  async trialPassed(repo: string, mapNumber: number): Promise<void> {
    const entry = this.entries.get(autoMapKey(repo, mapNumber));
    if (entry === undefined || entry.trial === null) return;
    this.put({ ...entry, trial: null });
    this.notices = this.notices.filter((notice) => !(notice.id.startsWith('automap:') && notice.repo.toLowerCase() === repo.toLowerCase() && notice.mapNumber === mapNumber));
    await this.persistWithRetry();
  }

  /** Turning a map on also starts what is next on it already: no event will ever say those tickets became next. */
  private async startAlreadyNext(repo: string, mapNumber: number, setting: AutoMapSetting): Promise<void> {
    // A tier change replaces the setting but keeps the map on; only turning it off, or on again, ends this read.
    const stillOn = (): boolean => {
      const current = this.setting(repo, mapNumber);
      return current.enabled && current.enabledAt === setting.enabledAt;
    };
    let map: WayfinderMap | null = null;
    for (let attempt = 0; map === null && attempt < READ_ATTEMPTS; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, this.deps.retryMs ?? RETRY_MS).unref());
      if (this.closed || !stillOn()) return;
      map = await this.deps.loadMap(repo, mapNumber).catch(() => null);
    }
    // The watcher drops a closed or settled map, so the auto map starts nothing on one either.
    if (map === null || !map.open || map.settled !== null || this.closed || !stillOn() || setting.enabledAt === null) return;
    for (const ticket of map.tickets) {
      if (ticket.state !== 'frontier') continue;
      this.take({ type: 'ticket-next', from: ticket.state, ticket: { number: ticket.number, title: ticket.title }, id: ticket.number, repo, mapNumber, at: setting.enabledAt });
    }
  }

  /** Settings → Tasks' model for each tier, as last saved here. The phone shows them as its tier defaults. */
  tierModels(): Partial<Record<Tier, ModelChoice>> {
    return { ...(this.settings.tierModels ?? {}) };
  }

  /** Save the machine-wide settings the trigger reads. Returns false when the patch held nothing usable. */
  async updateSettings(patch: unknown): Promise<boolean> {
    const raw = typeof patch === 'object' && patch !== null ? (patch as Record<string, unknown>) : {};
    const next = { ...this.settings };
    let changed = false;
    if (typeof raw['cap'] === 'number' && normalizeCap(raw['cap']) === raw['cap']) {
      next.cap = raw['cap'];
      changed = true;
    }
    if (typeof raw['tierModels'] === 'object' && raw['tierModels'] !== null) {
      next.tierModels = parseTierModels(raw['tierModels']);
      changed = true;
    }
    if (typeof raw['rater'] === 'object' && raw['rater'] !== null) {
      next.rater = parseAutoRater(raw['rater']);
      changed = true;
    }
    if (typeof raw['calibration'] === 'object' && raw['calibration'] !== null) {
      next.calibration = parseCalibrationMode(raw['calibration']);
      changed = true;
    }
    if (!changed) return false;
    this.settings = next;
    await this.persist();
    return true;
  }

  /**
   * A page loaded a map's snapshot: watch the on maps in it that lost their watch when a page closed or the
   * map was settled, so the trigger keeps running after the page leaves.
   */
  reconcile(repo: string, activeMaps: ReadonlySet<number>): void {
    for (const entry of this.entries.values()) {
      if (entry.repo.toLowerCase() === repo.toLowerCase() && entry.setting.enabled && activeMaps.has(entry.mapNumber)) this.watch(entry);
    }
  }

  /**
   * The runner stopped a batch on a usage limit. The first one turns that map's auto map off and says so. With Resume
   * after limits on, the map then waits for the limit to reset; a later stop while it waits only moves the time.
   */
  async usageStopped(batch: Batch): Promise<void> {
    const id = autoMapKey(batch.repo, batch.mapNumber);
    const entry = this.entries.get(id);
    if (entry === undefined) return;
    const byHand = [...(this.deps.handledByHand?.(batch.repo, batch.mapNumber) ?? [])];
    if (!batch.auto) {
      // A batch the user confirmed waits for the user, so note its tickets before a restart forgets the batch.
      if (entry.wait === null) return;
      this.put({ ...entry, wait: { ...entry.wait, byHand: [...new Set([...entry.wait.byHand, ...byHand])] } });
      await this.persistWithRetry();
      return;
    }
    const stopped = autoMapUsageStop([batch], batch.repo, batch.mapNumber, { ...entry.setting, enabled: entry.setting.enabled || entry.wait !== null });
    const stop = stopped?.stop?.kind === 'usage-limit' ? stopped.stop : null;
    if (stop === null) return;
    const item = batch.items.find((candidate) => candidate.ticketNumber === stop.ticketNumber) ?? batch.items[0];
    const now = this.now();
    const waits = entry.setting.resumeAfterLimits && this.deps.archived?.(batch.repo, batch.mapNumber) !== true;
    const { trial } = entry;
    const provider = item?.model?.instanceId ?? trial?.provider ?? null;
    const resetsAt = stop.resetsAt === null ? null : parseResetTime(stop.resetsAt, now);
    // What the resumed map had yet to take up again is still to do after this limit.
    const carried = (next: AutoMapWait): AutoMapWait => (trial === null ? next : { ...next, byHand: [...new Set([...trial.byHand, ...next.byHand])], providers: [...new Set([...trial.providers, ...next.providers])] });
    const wait = waits ? carried(waitFor({ provider, resetsAt, byHand, now, resumedAt: entry.resumedAt })) : null;
    const saved = this.put({ ...entry, trial: null, setting: turnedOff(entry.setting), wait: wait !== null && entry.wait !== null ? mergeWaits(entry.wait, wait) : wait });
    this.limits.set(id, { message: stop.message, resetsAt: stop.resetsAt });
    this.unwatch(id);
    if (trial !== null && provider !== null) this.waitTogether(id, trial.provider, provider, resetsAt, { message: stop.message, resetsAt: stop.resetsAt });
    await this.persistWithRetry();
    if (wait !== null && resetsAt === null) {
      // The error did not say when, but the provider's own usage data may.
      const reset = await this.limitNow(provider);
      if (reset instanceof Date && !this.closed && this.entries.get(id) === saved) {
        const better = carried(waitFor({ provider, resetsAt: reset, byHand, now: this.now(), resumedAt: entry.resumedAt }));
        this.put({ ...saved, wait: entry.wait === null ? better : mergeWaits(entry.wait, better) });
        await this.persistWithRetry();
      }
    }
    // One notice for one stop, however many batches it took down and however many checks find the limit still there.
    if (this.closed || item === undefined || entry.wait !== null || (trial !== null && wait !== null)) return;
    const map = await this.deps.loadMap(batch.repo, batch.mapNumber).catch(() => null);
    if (this.closed) return;
    await this.publish({
      id: `automap:${batch.id}`,
      kind: 'handOffError',
      repo: batch.repo,
      mapNumber: batch.mapNumber,
      mapTitle: map?.title ?? `Map #${String(batch.mapNumber)}`,
      ticketNumber: item.ticketNumber,
      ticketTitle: item.title,
      createdAt: this.now().toISOString(),
    }, () => true, wait !== null);
  }

  /**
   * One ticket went first for every map that resumed on this provider, and hit the limit. They all wait again, and a
   * map still waiting without a known time joins them, so they share the next check too. The ticket may have run on
   * another provider than the one the maps share, and then its reset time says nothing about theirs.
   */
  private waitTogether(except: string, shared: string | null, provider: string, resetsAt: Date | null, limit: UsageLimit): void {
    for (const [id, entry] of this.entries) {
      const before = entry.trial !== null && shared !== null && entry.trial.provider === shared ? entry.trial : entry.wait?.provider === provider && !entry.wait.known ? entry.wait : null;
      // One that is resuming right now is about to try a ticket of its own.
      if (id === except || before === null || (entry.trial === null && this.resuming.has(id))) continue;
      const waits = entry.setting.resumeAfterLimits;
      const wait = waits ? { ...waitFor({ provider: before.provider, resetsAt: before.provider === provider ? resetsAt : null, byHand: before.byHand, now: this.now(), resumedAt: entry.resumedAt }), providers: before.providers } : null;
      this.put({ ...entry, setting: turnedOff(entry.setting), trial: null, wait });
      this.limits.set(id, limit);
      this.unwatch(id);
    }
  }

  /**
   * A queued Auto ticket has waited past a usage reading's life: pick its model again from a fresh reading and the
   * tier mapping in Settings (#189). Without the mapping, or when a reading cannot be taken, it keeps its model.
   */
  async repick(item: Readonly<BatchItem>): Promise<Repick> {
    const tierModels = this.settings.tierModels;
    if (tierModels === null) return { kind: 'keep' };
    const [catalog, usage] = await Promise.all([this.deps.catalog().catch(() => null), this.deps.usage()]);
    return repickQueued({ item, catalog, tierModels, usage, now: this.now() });
  }

  /** Hand off everything collected so far. */
  async flush(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const batches = [...this.pending.values()];
    this.pending.clear();
    await Promise.all(batches.map((batch) => this.start(batch)));
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    this.keepTime();
    for (const id of [...this.stops.keys()]) this.unwatch(id);
  }

  private watch(entry: AutoMapEntry): void {
    const id = autoMapKey(entry.repo, entry.mapNumber);
    if (this.closed || this.stops.has(id)) return;
    // The watcher drops a settled or closed map and every listener on it, which ends this watch too.
    this.stops.set(id, this.deps.watcher.watch(entry.repo, entry.mapNumber, (event) => this.take(event), () => void this.stops.delete(id)));
  }

  private unwatch(id: string): void {
    this.stops.get(id)?.();
    this.stops.delete(id);
  }

  private take(event: MapEvent): void {
    if (event.type !== 'ticket-next' || autoStartTickets([event], this.setting(event.repo, event.mapNumber)).length === 0) return;
    const id = autoMapKey(event.repo, event.mapNumber);
    const setting = this.setting(event.repo, event.mapNumber);
    const existing = this.pending.get(id);
    // Retain earlier events and their generation; an invalidated mixed batch falls back to ready notices.
    const batch = existing ?? { repo: event.repo, mapNumber: event.mapNumber, setting, events: new Map<number, MapEvent>() };
    batch.events.set(event.ticket.number, event);
    this.pending.set(id, batch);
    if (this.timer === null) {
      this.timer = setTimeout(() => void this.flush().catch(() => undefined), this.deps.batchMs ?? BATCH_MS);
      this.timer.unref();
    }
  }

  private async start(batch: Pending): Promise<void> {
    if (this.closed) return;
    // It may have been turned off while the tickets waited to be batched.
    const setting = this.setting(batch.repo, batch.mapNumber);
    const map = await this.deps.loadMap(batch.repo, batch.mapNumber).catch(() => null);
    // The batch starts in this order, so when slots are scarce the ticket holding up the most work goes first.
    const events = criticalFirst([...batch.events.values()].map((event) => ({ number: event.ticket.number, event })), map?.tickets ?? []).map(({ event }) => event);
    // An archived map gets nothing: no start and no ready notice, however long the batch waited.
    const archived = (): boolean => this.deps.archived?.(batch.repo, batch.mapNumber) === true;
    if ((map !== null && map.settled !== null) || archived()) return;
    if (setting.enabled && batch.setting === setting && !this.closed && this.setting(batch.repo, batch.mapNumber) === setting) {
      const tickets = await this.entriesFor(setting.tier, map, events.map((event) => event.ticket.number));
      // A change replaces the setting object even if a disable/re-enable has the same timestamp.
      if (this.closed || archived()) return;
      if (this.setting(batch.repo, batch.mapNumber) === setting) {
        const result = await this.deps
          .submit(batch.repo, { map: batch.mapNumber, cap: normalizeCap(this.settings.cap), auto: true, tickets })
          .catch((error: unknown) => ({ ok: false, error: (error as Error).message }));
        if (result.ok) return;
      }
    }
    // A map waiting for a usage limit starts these itself once it resumes, so they need nobody.
    if (this.entries.get(autoMapKey(batch.repo, batch.mapNumber))?.wait != null) return;
    if (this.closed || archived()) return;
    // The ticket goes back to the ordinary "ready" notification, so a start that failed is not silent.
    const errors: unknown[] = [];
    for (const event of events) {
      if (archived()) break;
      try {
        await this.publish(
          {
          id: `map:${event.repo.toLowerCase()}#${String(event.mapNumber)}:${String(event.id)}:${event.at}`,
          kind: 'unblocked',
          repo: event.repo,
          mapNumber: event.mapNumber,
          mapTitle: map?.title ?? `Map #${String(event.mapNumber)}`,
          ticketNumber: event.ticket.number,
          ticketTitle: event.ticket.title,
          createdAt: event.at,
          },
          () => !archived(),
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Could not save ready notifications.');
  }

  /** What each ticket starts on: the map's tier, or for Auto the tier and model it rates the ticket to. Auto runs on Mid when it cannot rate. */
  private async entriesFor(tierSetting: AutoMapTier, map: WayfinderMap | null, numbers: readonly number[]): Promise<AutoMapStartBody['tickets']> {
    const catalog = await this.deps.catalog().catch(() => null);
    const tierModels = this.settings.tierModels ?? {};
    const tier = resolveAutoMapTier(tierSetting);
    const fixed = (ticket: number): AutoMapStartBody['tickets'][number] => ({ ticket, tier, model: catalog === null ? null : liveChoice(catalog, tierModels[tier]) });
    if (tierSetting !== 'auto' || map === null) return numbers.map(fixed);
    try {
      const wanted = map.tickets.filter((ticket) => numbers.includes(ticket.number));
      const { ratings, calibrations } = await this.rate(wanted);
      const usage = await this.deps.usage().catch(() => ({}));
      const byNumber = new Map(wanted.map((ticket) => [ticket.number, ticket]));
      const tierMapping = tierMappingOf(catalog, tierModels);
      return numbers.map((number) => {
        const ticket = byNumber.get(number);
        if (ticket === undefined) return fixed(number);
        const proposal = pickAuto({ rating: ratings.get(number) ?? rateByRules(ticket), catalog, tierModels, usage });
        const context = { selection: 'auto' as const, tierMapping, calibration: calibrations.get(number) ?? null };
        return { ticket: number, tier: proposal.tier, model: proposal.choice, auto: autoDecisionBody(proposal, { tier: proposal.tier, choice: proposal.choice }, context) };
      });
    } catch {
      return numbers.map(fixed);
    }
  }

  /**
   * Each ticket's rating: by the rules, and by the user's model when Settings says so. A model that cannot rate leaves
   * the rules' rating, and says so. In calibration mode a task or research ticket is also rated by the shadow model,
   * and both predictions are paired for the record (#186); they never change the pick.
   */
  private async rate(tickets: readonly Ticket[]): Promise<{ ratings: Map<number, Rating>; calibrations: Map<number, Calibration> }> {
    const ratings = new Map<number, Rating>(tickets.map((ticket) => [ticket.number, rateByRules(ticket)]));
    const rater = this.settings.rater ?? { kind: 'logic' as const };
    const mode = this.settings.calibration ?? { kind: 'off' as const };
    const shadowed = mode.kind === 'shadow' ? shadowTickets(tickets) : [];
    // A shadow model equal to the rating model needs no second call: its answer is both the proposal and the shadow.
    const shared = mode.kind === 'shadow' && sharesRatingModel(rater, mode.choice);
    const ask = async (choice: ModelChoice, wanted: readonly Ticket[]): Promise<RatingAnswer[]> =>
      Promise.all(
        wanted.slice(0, MAX_RATED).map(async (ticket): Promise<RatingAnswer> => {
          const answer = await this.deps.rate(ticket, choice);
          return answer.ok ? { ticket: ticket.number, ok: true, rating: answer.rating, prediction: answer.prediction } : { ticket: ticket.number, ok: false, error: answer.error, prediction: answer.prediction };
        }),
      );
    const [answers, shadowAnswers, rulesRuns] = await Promise.all([
      rater.kind === 'model' ? ask(rater.choice, tickets) : Promise.resolve(null),
      mode.kind === 'shadow' && !shared ? ask(mode.choice, shadowed) : Promise.resolve(null),
      Promise.all(shadowed.map(async (ticket) => [ticket.number, await rateByRulesTimed(ticket)] as const)),
    ]);
    for (const answer of answers ?? []) {
      const fallback = ratings.get(answer.ticket);
      if (fallback === undefined) continue;
      if (answer.ok && answer.rating !== undefined) ratings.set(answer.ticket, answer.rating);
      else ratings.set(answer.ticket, { ...fallback, reason: `${fallback.reason} (${answer.error ?? 'the model could not rate'}; logic rated it)` });
    }
    const calibrations = mode.kind === 'shadow' ? buildCalibrations({ shadow: mode.choice, rater, rules: new Map(rulesRuns), ratings, answers, shadowAnswers }) : new Map<number, Calibration>();
    return { ratings, calibrations };
  }

  /**
   * Put a notice where the page's inbox will find it, and show it as an OS notification in the desktop app.
   * `wanted` is asked again after each wait, so a notice made stale meanwhile is dropped, from the inbox too.
   */
  private async publish(notice: AutoMapNotice, wanted: () => boolean = () => true, waiting = false): Promise<void> {
    if (this.closed || !(await this.deps.notificationOn(notice.kind).catch(() => true)) || this.closed || !wanted() || this.notices.some((existing) => existing.id === notice.id)) return;
    this.notices = this.fresh([notice, ...this.notices]);
    await this.persistWithRetry();
    if (this.closed) return;
    if (!wanted()) {
      this.notices = this.notices.filter((existing) => existing.id !== notice.id);
      await this.persistWithRetry();
      return;
    }
    this.deps.desktop?.(desktopNotificationOf(notice, waiting));
  }

  private fresh(notices: readonly AutoMapNotice[]): AutoMapNotice[] {
    const oldest = this.now().getTime() - NOTICE_MAX_AGE_MS;
    return notices.filter((notice) => Date.parse(notice.createdAt) >= oldest).slice(0, NOTICE_LIMIT);
  }

  /** Retry transient writes for usage shutdowns and ready notices without losing current state. */
  private async persistWithRetry(): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        // Capture current state on every attempt, preserving a concurrent settings change.
        await this.persist();
        return;
      } catch (error) {
        if (this.closed || attempt === 2) throw error;
      }
    }
  }

  private persist(): Promise<void> {
    const state = { maps: [...this.entries.values()], settings: this.settings, notices: this.notices };
    const save = this.persistTail.then(() => this.deps.store.save(structuredClone(state)));
    this.persistTail = save.then(() => undefined, () => undefined);
    return save;
  }
}
