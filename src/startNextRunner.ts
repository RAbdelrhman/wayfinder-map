import { randomUUID } from 'node:crypto';

import { isUsageLimitError } from './autoDecision.js';
import type { AutoDecision } from './autoDecision.js';
import type { ModelChoice, Tier } from './models.js';
import { REPICK_AFTER_MS } from './autoRepick.js';
import type { Repick } from './autoRepick.js';
import type { HandOffStatus } from './handOffTracking.js';
import { normalizeCap } from './startNext.js';

const MAX_LIMITS = 50;
/** How long the first ticket after a usage limit must run without an error before the others follow. */
export const TRIAL_MS = 2 * 60_000;
/** A gap this long between two looks means the computer slept, so the time in it does not count as running. */
const TRIAL_GAP_MS = 90_000;
/** A thread still starting after this long shows nothing, so another ticket goes first. */
const TRIAL_START_MS = 10 * 60_000;

/** One ticket in a Start next batch, as the confirm list chose it. */
export interface BatchRequestItem {
  ticketNumber: number;
  title: string;
  tier: Tier;
  /** The model the tier resolves to, or null to let T3 Code decide. */
  model: ModelChoice | null;
  /** What Auto proposed and the user confirmed, saved on the hand-off for calibration (#172). Null for a plain tier. */
  auto?: AutoDecision | null;
  /** The hand-off whose thread continues the ticket after a usage limit, instead of a new thread. */
  continues?: string;
  /** That thread runs already, continued by T3 Code or the user, so taking it on needs no free slot. */
  runs?: boolean;
  /** Set when the ticket is already known not to start, e.g. it is no longer next. */
  skip?: string;
}

/**
 * `queued` waits for a slot, `starting` is being handed off, `started` has a T3 Code thread.
 * `back-to-next` is a queued ticket the batch stopped before reaching.
 */
export type BatchItemStatus = 'queued' | 'starting' | 'started' | 'skipped' | 'failed' | 'back-to-next';

export interface BatchItem {
  ticketNumber: number;
  title: string;
  tier: Tier;
  model: ModelChoice | null;
  auto: AutoDecision | null;
  status: BatchItemStatus;
  handOffId: string | null;
  /** Why it was skipped or failed, why it went back to next, or what it waits for. */
  reason: string | null;
  /** Set when it continues the thread of this hand-off rather than starting a new one. */
  continues?: string;
  /** That thread runs already, continued by T3 Code or the user, so taking it on needs no free slot. */
  runs?: boolean;
}

export interface UsageLimit {
  message: string;
  /** When the provider says the limit resets, in its own words ("4:00 PM"), or null. */
  resetsAt: string | null;
}

/** A provider instance a batch saw hit its usage limit, so Auto can steer clear of it for a while. */
export interface UsageLimitSeen {
  instanceId: string;
  at: string;
}

export type BatchStop = ({ kind: 'usage-limit'; ticketNumber: number } & UsageLimit) | { kind: 'user' };

export interface Batch {
  id: string;
  repo: string;
  mapNumber: number;
  /** Running hand-offs allowed on this machine while the batch drains. */
  cap: number;
  createdAt: string;
  /** `done` once nothing is queued or starting. `stopped` by the user or a usage limit. */
  status: 'running' | 'done' | 'stopped';
  stop: BatchStop | null;
  /** Started by a map's auto map rather than from the confirm list (#164). */
  auto: boolean;
  /** Set on a map that resumed after a usage limit: `trying` while one ticket goes first and the rest wait for it. */
  trial?: 'trying' | 'passed';
  items: BatchItem[];
}

/** What the first ticket after a limit is doing. `claimed` is whether GitHub shows the ticket taken. */
export interface TrialRun {
  status: HandOffStatus;
  claimed: boolean;
}

interface TrialMap {
  repo: string;
  mapNumber: number;
  /** `new` until its tickets arrive, `told` once the map was told it may go on. */
  state: 'new' | 'waiting' | 'told';
}

/** One ticket going first after a usage limit, for every map that waited on the same provider. */
interface Trial {
  provider: string | null;
  maps: Map<string, TrialMap>;
  batch: Batch | null;
  item: BatchItem | null;
  startedAt: number;
  /** Since when it has been seen running without a break. */
  workingSince: number | null;
  lookedAt: number;
}

function keyOf(repo: string, mapNumber: number): string {
  return `${repo.toLowerCase()}#${String(mapNumber)}`;
}

export type StartOutcome = { kind: 'started'; handOffId: string | null } | { kind: 'skipped'; reason: string } | { kind: 'failed'; reason: string } | /** A thread that ran by itself has stopped, so it takes its turn. */ { kind: 'stopped-again' };

export interface RunnerDeps {
  startTicket: (input: { repo: string; mapNumber: number; item: BatchRequestItem; auto: boolean }) => Promise<StartOutcome>;
  /** Live hand-offs on this machine, across every repository and map. */
  running: () => Promise<number>;
  /** The last error of each given hand-off that has one. */
  lastErrors: (handOffIds: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  /** Which dispatched hand-offs still exist and are live after lastErrors refreshed tracking. */
  activeHandOffIds?: (handOffIds: readonly string[]) => Promise<ReadonlySet<string>>;
  /** Called once when a usage-limit error stops a batch. The batch is a copy. */
  onUsageStop?: (batch: Batch) => void;
  /** What a trial's hand-off is doing, or null while T3 Code cannot be read. Without it a trial never ends well. */
  trialRun?: (input: { repo: string; mapNumber: number; ticketNumber: number; handOffId: string }) => Promise<TrialRun | null>;
  /** The trial showed that the limit reset, or there was nothing left to try. */
  onTrialPassed?: (repo: string, mapNumber: number) => void;
  /**
   * A queued Auto ticket that has waited past a usage reading's life: re-pick its model against a fresh reading
   * before it starts (#189). Absent where Wayfinder has no usage to read. A rejection keeps the ticket's model.
   */
  repick?: (item: Readonly<BatchItem>) => Promise<Repick>;
  /**
   * A map's next tickets, the one to start first at the front, as last read (`criticalFirst`). An auto map submits
   * tickets as they become next, so its waiting batches share a map and are served in this order, not oldest first.
   */
  startOrder?: (repo: string, mapNumber: number) => readonly number[];
  intervalMs?: number;
  /** How many finished batches to keep for the page to read. */
  keep?: number;
  now?: () => Date;
}

/** The first line of a provider's error and, when it says so, when the limit resets. */
export function parseUsageLimit(message: string): UsageLimit {
  const line = message.trim().split(/\r?\n/)[0] ?? '';
  // The time ends at a full stop, a "·" or a closing bracket, but keeps a zone in brackets: "5:50pm (America/New_York)".
  const resets = /(?:\bresets?\s+(?:at\s+|on\s+|in\s+)?|\btry again\s+(?:at|in)\s+)((?:\b[ap]\.\s?m\.?|(?<=\d)[ap]\.\s?m\.?|[^.()·]|\([A-Za-z0-9_+\-/]+\))+)/i.exec(line)?.[1]?.trim() ?? '';
  return { message: line.slice(0, 200), resetsAt: resets === '' ? null : resets.slice(0, 60) };
}

/**
 * Starts a batch of tickets without passing the machine's cap: as many as fit now, the rest queued
 * and started as slots free. The first usage-limit error stops the batch and sends what is still
 * queued back to next, because every later start would hit the same limit (#123).
 */
export class StartNextRunner {
  private readonly batches: Batch[] = [];
  private readonly limits: UsageLimitSeen[] = [];
  /** Completed Auto queues still need usage-error observation until their dispatched threads end. */
  private readonly observing = new Map<string, Batch>();
  private readonly trials = new Map<string, Trial>();
  private readonly intervalMs: number;
  private readonly keep: number;
  private readonly now: () => Date;
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<void> | null = null;
  private again = false;
  private closed = false;

  constructor(private readonly deps: RunnerDeps) {
    this.intervalMs = deps.intervalMs ?? 5_000;
    this.keep = deps.keep ?? 5;
    this.now = deps.now ?? (() => new Date());
  }

  /** Every batch, newest first. */
  snapshot(): Batch[] {
    return this.batches.map((batch) => structuredClone(batch)).reverse();
  }

  /** Usage limits the batches have hit since Wayfinder started, oldest first. */
  usageLimits(): UsageLimitSeen[] {
    return [...this.limits];
  }

  /** Tickets in `repo` that a running batch has queued or is starting. */
  pendingTickets(repo: string): Set<number> {
    const pending = new Set<number>();
    for (const batch of this.batches) {
      if (batch.status !== 'running' || batch.repo.toLowerCase() !== repo.toLowerCase()) continue;
      for (const item of batch.items) if (item.status === 'queued' || item.status === 'starting') pending.add(item.ticketNumber);
    }
    return pending;
  }

  /**
   * This map's tickets the user decided about by hand: any ticket whose latest batch came from the confirm list, or
   * was queued when the user stopped it. An auto map that resumes by itself leaves them alone.
   */
  handledByHand(repo: string, mapNumber: number): number[] {
    const byHand = new Map<number, boolean>();
    for (const batch of this.batches) {
      if (batch.repo.toLowerCase() !== repo.toLowerCase() || batch.mapNumber !== mapNumber) continue;
      for (const item of batch.items) {
        if (item.status !== 'skipped') byHand.set(item.ticketNumber, !batch.auto || (batch.stop?.kind === 'user' && item.status === 'back-to-next'));
      }
    }
    return [...byHand].flatMap(([ticketNumber, held]) => (held ? [ticketNumber] : []));
  }

  /** Clear a map's auto map batches that a usage limit stopped, once the auto map is running again. */
  clearUsageStops(repo: string, mapNumber: number): void {
    for (const batch of [...this.batches]) {
      if (batch.auto && batch.repo.toLowerCase() === repo.toLowerCase() && batch.mapNumber === mapNumber && batch.stop?.kind === 'usage-limit') this.stop(batch.id);
    }
  }

  /**
   * A map resumes after a usage limit: one of its tickets goes first, and the rest wait until that one has shown the
   * limit is gone. Maps that waited on the same provider share the trial. A provider nobody chose is never shared.
   */
  beginTrial(repo: string, mapNumber: number, provider: string | null): void {
    const key = keyOf(repo, mapNumber);
    this.leaveTrial(key);
    const shared = provider === null ? undefined : [...this.trials.values()].find((trial) => trial.provider === provider);
    const trial = shared ?? { provider, maps: new Map<string, TrialMap>(), batch: null, item: null, startedAt: 0, workingSince: null, lookedAt: 0 };
    trial.maps.set(key, { repo, mapNumber, state: 'new' });
    this.trials.set(key, trial);
  }

  /**
   * The user turned the map off during its trial, so what still waits goes back to next. If its ticket was the one
   * going first, a map that shared the trial sends one of its own: nobody is told any more how that ticket ends.
   */
  endTrial(repo: string, mapNumber: number): void {
    const key = keyOf(repo, mapNumber);
    const trial = this.trials.get(key);
    if (trial === undefined) return;
    this.leaveTrial(key);
    for (const batch of this.batches) {
      if (!batch.auto || batch.status !== 'running' || keyOf(batch.repo, batch.mapNumber) !== key) continue;
      this.backToNext(batch, 'Auto map was turned off');
      batch.status = 'stopped';
      batch.stop = { kind: 'user' };
    }
    if (trial.maps.size === 0 || trial.batch === null || keyOf(trial.batch.repo, trial.batch.mapNumber) !== key) return;
    this.tryAnother(trial);
    void this.tick();
  }

  private leaveTrial(key: string): void {
    this.trials.get(key)?.maps.delete(key);
    this.trials.delete(key);
  }

  /** Create a batch and start what fits right away. The returned batch is its state before any start finishes. */
  submit(input: { repo: string; mapNumber: number; cap: number; items: readonly BatchRequestItem[]; auto?: boolean }): Batch {
    const pending = this.pendingTickets(input.repo);
    const seen = new Set<number>();
    const items = input.items.map((item): BatchItem => {
      const duplicate = seen.has(item.ticketNumber);
      seen.add(item.ticketNumber);
      const skip = item.skip ?? (pending.has(item.ticketNumber) || duplicate ? 'Already in a running batch' : null);
      return {
        ticketNumber: item.ticketNumber,
        title: item.title,
        tier: item.tier,
        model: item.model,
        auto: item.auto ?? null,
        status: skip === null ? 'queued' : 'skipped',
        handOffId: null,
        reason: skip,
        ...(item.continues === undefined ? {} : { continues: item.continues }),
        ...(item.runs === true ? { runs: true } : {}),
      };
    });
    const waiting = input.auto === true ? this.trials.get(keyOf(input.repo, input.mapNumber)) : undefined;
    const map = waiting?.maps.get(keyOf(input.repo, input.mapNumber));
    if (map?.state === 'new') map.state = 'waiting';
    const batch: Batch = {
      id: randomUUID(),
      repo: input.repo,
      mapNumber: input.mapNumber,
      cap: normalizeCap(input.cap),
      createdAt: this.now().toISOString(),
      status: items.some((item) => item.status === 'queued') ? 'running' : 'done',
      stop: null,
      auto: input.auto === true,
      ...(waiting === undefined ? {} : { trial: 'trying' as const }),
      items,
    };
    this.batches.push(batch);
    if (batch.status === 'running') {
      this.ensureTimer();
      void this.tick();
    } else {
      this.trim();
    }
    return structuredClone(batch);
  }

  /** Stop a running batch, sending its queued tickets back to next, or clear one that has ended. */
  stop(id: string): boolean {
    const index = this.batches.findIndex((batch) => batch.id === id);
    const batch = this.batches[index];
    if (batch === undefined) return false;
    if (batch.status !== 'running') {
      this.batches.splice(index, 1);
      return true;
    }
    this.backToNext(batch, 'Queue stopped');
    batch.status = 'stopped';
    batch.stop = { kind: 'user' };
    this.observing.delete(batch.id);
    return true;
  }

  /** One pass over every running batch. Passes never overlap: a call during one runs again right after it. */
  tick(): Promise<void> {
    if (this.ticking !== null) {
      this.again = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      do {
        this.again = false;
        await this.checkTrials();
        for (const batch of this.inStartOrder()) if (batch.status === 'running') await this.advance(batch);
        await this.observeCompleted();
        this.endIdleTrials();
      } while (this.again && !this.closed);
    })().finally(() => {
      this.ticking = null;
      this.trim();
      if (!this.batches.some((batch) => batch.status === 'running') && this.observing.size === 0 && ![...this.trials.values()].some((trial) => trial.item !== null)) this.clearTimer();
    });
    return this.ticking;
  }

  close(): void {
    this.closed = true;
    this.observing.clear();
    this.clearTimer();
  }

  /**
   * The batches in the order they get free slots: oldest first, except that one map's running auto map batches trade
   * places so the batch whose next queued ticket holds up the most work goes first. A batch's own order never changes.
   */
  private inStartOrder(): Batch[] {
    const startOrder = this.deps.startOrder;
    if (startOrder === undefined) return [...this.batches];
    const isAuto = (batch: Batch): boolean => batch.auto && batch.items.some((item) => item.status === 'queued');
    const mapOf = (batch: Batch): string => keyOf(batch.repo, batch.mapNumber);
    const byMap = new Map<string, Batch[]>();
    for (const batch of this.batches) if (isAuto(batch)) byMap.set(mapOf(batch), [...(byMap.get(mapOf(batch)) ?? []), batch]);
    for (const [key, group] of byMap) {
      const [first] = group;
      if (first === undefined || group.length < 2) continue;
      const order = startOrder(first.repo, first.mapNumber);
      const rank = (batch: Batch): number => {
        const next = batch.items.find((item) => item.status === 'queued');
        // Work a limit cut off goes on before anything new starts.
        if (next?.continues !== undefined) return -1;
        const index = order.indexOf(next?.ticketNumber ?? -1);
        return index === -1 ? order.length : index;
      };
      byMap.set(key, [...group].sort((a, b) => rank(a) - rank(b)));
    }
    return this.batches.map((batch) => (isAuto(batch) ? byMap.get(mapOf(batch))?.shift() ?? batch : batch));
  }

  private async advance(batch: Batch): Promise<void> {
    const started = batch.items.filter((item) => item.status === 'started' && item.handOffId !== null);
    if (started.length > 0) {
      const errors = await this.deps.lastErrors(started.map((item) => item.handOffId ?? ''));
      for (const item of started) {
        const error = errors.get(item.handOffId ?? '');
        if (error !== undefined && isUsageLimitError(error)) {
          this.stopForUsageLimit(batch, item, parseUsageLimit(error));
          return;
        }
      }
    }

    // Threads that run already hold their slots, so taking them on waits for nothing.
    const taken = batch.items.filter((item) => item.status === 'queued' && item.runs === true);
    for (const item of taken) item.status = 'starting';
    await Promise.all(taken.map((item) => this.startOne(batch, item)));

    const trial = batch.auto ? this.trials.get(keyOf(batch.repo, batch.mapNumber)) : undefined;
    if (trial !== undefined) {
      if (trial.item === null) await this.startTrial(trial, batch);
      this.explainHeld(trial, batch);
    } else if (batch.items.some((item) => item.status === 'queued')) {
      const free = batch.cap - (await this.deps.running());
      const next = await this.readyToStart(batch, Math.max(0, free));
      for (const item of next) item.status = 'starting';
      await Promise.all(next.map((item) => this.startOne(batch, item)));
    }

    if (batch.status === 'running' && !batch.items.some((item) => item.status === 'queued' || item.status === 'starting')) {
      batch.status = 'done';
      if (!this.closed && batch.auto && this.deps.activeHandOffIds !== undefined && batch.items.some((item) => item.handOffId !== null)) this.observing.set(batch.id, batch);
    }
  }

  /** Send one ticket of this batch ahead: one that runs on the provider in doubt, where the batch has any. */
  private async startTrial(trial: Trial, batch: Batch): Promise<void> {
    const running = batch.items.find((item) => item.runs === true && item.status === 'started' && (trial.provider === null || item.model?.instanceId === trial.provider));
    if (running !== undefined) {
      // Tried once: if it fails for another reason, the next ticket goes first.
      delete running.runs;
      Object.assign(trial, { batch, item: running, startedAt: this.now().getTime(), workingSince: null } satisfies Partial<Trial>);
      return;
    }
    if (!batch.items.some((item) => item.status === 'queued') || batch.cap - (await this.deps.running()) < 1) return;
    const proves = (item: BatchItem): boolean => trial.provider === null || item.model?.instanceId === trial.provider;
    const [item] = await this.readyToStart(batch, 1, (a, b) => Number(proves(b)) - Number(proves(a)));
    // The map may have been turned off while the count or a reading was read.
    if (item === undefined || this.trials.get(keyOf(batch.repo, batch.mapNumber)) !== trial) return;
    Object.assign(trial, { batch, item, startedAt: this.now().getTime(), workingSince: null } satisfies Partial<Trial>);
    item.status = 'starting';
    item.reason = null;
    if ((await this.startOne(batch, item)) || trial.item !== item) return;
    this.tryAnother(trial);
  }

  private tryAnother(trial: Trial): void {
    trial.item = null;
    trial.batch = null;
    this.again = true;
  }

  private explainHeld(trial: Trial, batch: Batch): void {
    if (this.trials.get(keyOf(batch.repo, batch.mapNumber)) !== trial) return;
    // The page says it once for a ticket of this batch. One on another map has to be named here.
    const elsewhere = trial.item !== null && trial.batch !== null && keyOf(trial.batch.repo, trial.batch.mapNumber) !== keyOf(batch.repo, batch.mapNumber);
    const reason = elsewhere ? `Waits for #${String(trial.item?.ticketNumber)} on map #${String(trial.batch?.mapNumber)}` : null;
    for (const item of batch.items) if (item.status === 'queued') item.reason = reason;
  }

  /** Look at each ticket that went first: a limit stops its maps again, two minutes of work or a claim lets the rest start. */
  private async checkTrials(): Promise<void> {
    for (const trial of new Set(this.trials.values())) {
      const { item, batch } = trial;
      if (item === null || batch === null || item.status !== 'started') continue;
      const handOffId = item.handOffId;
      // A thread whose record could not be saved cannot be watched, so it shows nothing.
      if (handOffId === null) {
        this.tryAnother(trial);
        continue;
      }
      const error = (await this.deps.lastErrors([handOffId])).get(handOffId) ?? null;
      const run = isUsageLimitError(error) ? null : ((await this.deps.trialRun?.({ repo: batch.repo, mapNumber: batch.mapNumber, ticketNumber: item.ticketNumber, handOffId })) ?? null);
      if (this.closed || trial.item !== item || trial.maps.size === 0) continue;
      if (error !== null && isUsageLimitError(error)) {
        this.stopForUsageLimit(batch, item, parseUsageLimit(error));
        continue;
      }
      if (run === null) continue;
      const now = this.now().getTime();
      if (run.status === 'failed' || run.status === 'interrupted' || run.status === 'untracked') this.tryAnother(trial);
      else if (run.status === 'finished' || (run.claimed && item.continues === undefined)) this.passTrial(trial);
      else if (run.status === 'starting') {
        if (now - trial.startedAt >= TRIAL_START_MS) this.tryAnother(trial);
      } else {
        if (trial.workingSince === null || now < trial.workingSince || now - trial.lookedAt > TRIAL_GAP_MS) trial.workingSince = now;
        trial.lookedAt = now;
        if (now - trial.workingSince >= TRIAL_MS) this.passTrial(trial);
      }
    }
  }

  private passTrial(trial: Trial): void {
    for (const [key, map] of trial.maps) {
      this.trials.delete(key);
      for (const batch of this.batches) {
        if (!batch.auto || batch.trial !== 'trying' || keyOf(batch.repo, batch.mapNumber) !== key) continue;
        batch.trial = 'passed';
        for (const item of batch.items) if (item.status === 'queued') item.reason = null;
      }
      if (map.state !== 'told') this.deps.onTrialPassed?.(map.repo, map.mapNumber);
    }
  }

  /** Nothing was left to try, so the map just runs. Whatever becomes next still goes first alone. */
  private endIdleTrials(): void {
    for (const trial of new Set(this.trials.values())) {
      if (trial.item !== null || [...trial.maps.values()].some((map) => map.state === 'new')) continue;
      if (this.batches.some((batch) => batch.auto && batch.status === 'running' && trial.maps.has(keyOf(batch.repo, batch.mapNumber)))) continue;
      for (const map of trial.maps.values()) {
        if (map.state === 'told') continue;
        map.state = 'told';
        this.deps.onTrialPassed?.(map.repo, map.mapNumber);
      }
    }
  }

  private async observeCompleted(): Promise<void> {
    const activeHandOffIds = this.deps.activeHandOffIds;
    if (activeHandOffIds === undefined || this.observing.size === 0 || this.closed) return;
    const batches = [...this.observing.values()];
    const ids = batches.flatMap((batch) => batch.items.flatMap((item) => item.handOffId === null ? [] : [item.handOffId]));
    const errors = await this.deps.lastErrors(ids);
    const active = await activeHandOffIds(ids);
    if (this.closed) return;
    for (const batch of batches) {
      const limited = batch.items.find((item) => item.handOffId !== null && isUsageLimitError(errors.get(item.handOffId) ?? ''));
      if (limited !== undefined && batch.status !== 'stopped') this.stopForUsageLimit(batch, limited, parseUsageLimit(errors.get(limited.handOffId ?? '') ?? ''));
      if (batch.status === 'stopped' || !batch.items.some((item) => item.handOffId !== null && active.has(item.handOffId))) this.observing.delete(batch.id);
    }
  }

  /**
   * The queued tickets to start in the free slots, in order. One that has waited over a minute is re-picked first:
   * it may take another provider's model, or stay queued without using a slot, while its provider is limited (#189).
   * The batch may have been stopped while the count or a reading was read, so it is checked again at the end.
   */
  private async readyToStart(batch: Batch, free: number, order: (a: BatchItem, b: BatchItem) => number = () => 0): Promise<BatchItem[]> {
    const ready: BatchItem[] = [];
    for (const item of batch.items.filter((candidate) => candidate.status === 'queued').sort(order)) {
      if (ready.length >= free || batch.status !== 'running') break;
      if (await this.settleQueued(batch, item)) ready.push(item);
    }
    return batch.status === 'running' ? ready.filter((item) => item.status === 'queued') : [];
  }

  /** Whether a queued ticket may start now. It may have changed model to do so. */
  private async settleQueued(batch: Batch, item: BatchItem): Promise<boolean> {
    const waited = this.now().getTime() - Date.parse(batch.createdAt);
    // A thread that continues keeps its model.
    if (this.deps.repick === undefined || item.continues !== undefined || item.auto?.selection !== 'auto' || waited <= REPICK_AFTER_MS) return true;
    const repick: Repick = await this.deps.repick(item).catch((): Repick => ({ kind: 'keep' }));
    // A stop during the read already sent it back to next.
    if (item.status !== 'queued') return false;
    if (repick.kind === 'hold') {
      item.reason = repick.note;
      return false;
    }
    if (repick.kind === 'switch') {
      item.model = repick.model;
      item.auto = repick.auto;
      item.reason = repick.note;
    } else {
      item.reason = null;
    }
    return true;
  }

  /** Whether the ticket's thread started. */
  private async startOne(batch: Batch, item: BatchItem): Promise<boolean> {
    let outcome: StartOutcome;
    try {
      outcome = await this.deps.startTicket({
        repo: batch.repo,
        mapNumber: batch.mapNumber,
        item: { ticketNumber: item.ticketNumber, title: item.title, tier: item.tier, model: item.model, auto: item.auto, ...(item.continues === undefined ? {} : { continues: item.continues }), ...(item.runs === true ? { runs: true } : {}) },
        auto: batch.auto,
      });
    } catch (error) {
      outcome = { kind: 'failed', reason: (error as Error).message };
    }
    // The queue may have been stopped while this start was in flight. The thread still exists.
    if (outcome.kind === 'started') {
      item.status = 'started';
      item.handOffId = outcome.handOffId;
      return true;
    }
    if (outcome.kind === 'stopped-again') {
      delete item.runs;
      item.status = batch.status === 'running' ? 'queued' : 'back-to-next';
      return false;
    }
    item.status = outcome.kind === 'skipped' ? 'skipped' : 'failed';
    item.reason = outcome.reason;
    if (outcome.kind === 'failed' && isUsageLimitError(outcome.reason) && batch.status === 'running') {
      this.stopForUsageLimit(batch, item, parseUsageLimit(outcome.reason));
    }
    return false;
  }

  private stopForUsageLimit(batch: Batch, item: BatchItem, limit: UsageLimit): void {
    if (item.model !== null) {
      this.limits.push({ instanceId: item.model.instanceId, at: this.now().toISOString() });
      this.limits.splice(0, Math.max(0, this.limits.length - MAX_LIMITS));
    }
    const stop: BatchStop = { kind: 'usage-limit', ticketNumber: item.ticketNumber, ...limit };
    const key = keyOf(batch.repo, batch.mapNumber);
    const halt = (stopped: Batch): void => {
      this.backToNext(stopped, 'Went back to next when the batch stopped');
      stopped.status = 'stopped';
      // Another map's ticket is not in this batch, so it names none.
      stopped.stop = keyOf(stopped.repo, stopped.mapNumber) === key ? stop : { ...stop, ticketNumber: 0 };
    };
    const trial = [...this.trials.values()].find((candidate) => candidate.item === item) ?? (batch.trial === 'trying' ? this.trials.get(key) : undefined);
    if (trial !== undefined) {
      // Everything that waited for this ticket waits for the limit again. The service puts the other maps back to waiting.
      for (const waiting of trial.maps.keys()) this.trials.delete(waiting);
      for (const other of this.batches) {
        if (other !== batch && other.auto && other.status === 'running' && trial.maps.has(keyOf(other.repo, other.mapNumber))) halt(other);
      }
    }
    // The user may have stopped the queue behind a trial, which stays their stop.
    if (batch.stop?.kind !== 'user') halt(batch);
    this.deps.onUsageStop?.({ ...structuredClone(batch), status: 'stopped', stop });
  }

  private backToNext(batch: Batch, reason: string): void {
    for (const item of batch.items) {
      if (item.status !== 'queued') continue;
      item.status = 'back-to-next';
      item.reason = item.continues === undefined ? reason : 'Its thread continues when auto map resumes';
    }
  }

  private trim(): void {
    const ended = this.batches.filter((batch) => batch.status !== 'running');
    for (const batch of ended.slice(0, Math.max(0, ended.length - this.keep))) this.batches.splice(this.batches.indexOf(batch), 1);
  }

  private ensureTimer(): void {
    if (this.timer !== null || this.closed) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
