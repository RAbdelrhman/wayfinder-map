import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

import { autoResultOf, confirmModelChange, isUsageLimitError, observeModelSelection, observeThread, parseStoredAutoDecision } from './autoDecision.js';
import type { AutoDecision, ModelChangeReason, ModelObservation } from './autoDecision.js';
import { gh } from './github.js';
import { isLiveHandOff } from './handOffLiveness.js';
import { trackedPullRequestsByTicket } from './mapWatch.js';
import type { WatchedPullRequest } from './mapWatch.js';
import { parseModelChoice } from './models.js';
import type { ModelChoice, Tier } from './models.js';

export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 30_000;
const PULL_REQUEST_LOOKUP_INTERVAL_MS = 5 * 60 * 1000;
const MAX_CONCURRENT_PULL_REQUEST_LOOKUPS = 2;
// T3 Code's PR snapshot is authoritative; GitHub fills in when T3 is offline or has no snapshot.
const PULL_REQUEST_STATE_INTERVAL_MS = 60 * 1000;
// A ticket closed on GitHub ends its hand-off, even when T3 Code's thread just sits idle (a grilling ticket has no PR).
const TICKET_STATE_INTERVAL_MS = 60 * 1000;
// A thread just created may not be in a snapshot read moments earlier, so an unseen hand-off gets this long to show up.
const NEW_THREAD_GRACE_MS = 2 * 60 * 1000;
// T3 Code shows the failed run until the continuing one starts, so that old failure is not news for this long.
const CONTINUE_GRACE_MS = 2 * 60 * 1000;
const STORE_LOCK_RETRY_MS = 25;
const STORE_LOCK_TIMEOUT_MS = 5_000;
const STORE_LOCK_STALE_MS = 30_000;
const RENAME_RETRY_LIMIT = 4;
const RENAME_RETRY_MS = 20;
/** Saved in place of a usage-limit error's text, which can carry a quota percentage, a reset time or an account detail. */
export const USAGE_LIMIT_LABEL = 'Usage limit reached';

export type HandOffStatus = 'starting' | 'running' | 'waiting' | 'ready' | 'finished' | 'interrupted' | 'failed' | 'untracked';
export type HandOffRung = 'thread' | 'app' | 'clipboard' | null;

export interface PullRequestRef {
  number: number | null;
  url: string;
  state: string | null;
  checksState: string | null;
  reviewDecision: string | null;
  isDraft: boolean | null;
  hasSnapshot: boolean;
  mergedAt: string | null;
  syncedAt: string | null;
  source: 't3' | 'github';
}

export interface PullRequestState {
  state: string | null;
  mergedAt: string | null;
}

export interface StoredHandOff {
  id: string;
  repo: string;
  mapNumber: number | null;
  mapTitle: string | null;
  ticketNumber: number | null;
  title: string | null;
  tier?: Tier;
  /** Set only for tickets started with Auto. Local to this store; never sent to GitHub. */
  auto?: AutoDecision;
  environmentId: string | null;
  t3Origin: string | null;
  projectId: string | null;
  threadId: string | null;
  requestedBranch: string | null;
  branch: string | null;
  worktreePath: string | null;
  rung: HandOffRung;
  status: HandOffStatus;
  acknowledged: boolean;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string | null;
  terminalAt: string | null;
  sequence: number | null;
  rawSessionStatus: string | null;
  rawTurnState: string | null;
  lastError: string | null;
  pendingApproval: boolean;
  pendingUserInput: boolean;
  pullRequests: PullRequestRef[];
  /** When GitHub was first seen reporting the ticket closed. Absent while it is open or unchecked. */
  ticketClosedAt?: string;
  /** Set when an auto map started it, with the model it chose. Only these continue by themselves after a usage limit. */
  autoMap?: { model: ModelChoice | null };
  /** T3 Code's id for the thread's latest run, where it gives one. */
  runId?: string;
  /** When Wayfinder last continued the thread after a usage limit, and the run that had failed. */
  continued?: { at: string; runId: string | null };
  /** When the thread was last seen to go on after a usage limit without Wayfinder: T3 Code resumed it, or the user did. */
  resumed?: string;
}

export interface RecordHandOffInput {
  repo: string;
  mapNumber: number | null;
  mapTitle?: string | null;
  ticketNumber: number | null;
  title: string | null;
  tier?: Tier | null;
  auto?: AutoDecision | null;
  environmentId?: string | null;
  t3Origin?: string | null;
  projectId?: string | null;
  branch?: string | null;
  worktreePath?: string | null;
  threadId: string | null;
  requestedBranch?: string | null;
  rung: HandOffRung;
  autoMap?: { model: ModelChoice | null };
}

export interface HandOffStatusDto {
  id: string;
  repo: string;
  mapNumber: number | null;
  mapTitle: string | null;
  ticketNumber: number | null;
  title: string | null;
  tier?: Tier;
  threadId: string | null;
  rung: HandOffRung;
  status: HandOffStatus;
  acknowledged: boolean;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string | null;
  stale: boolean;
  sequence: number | null;
  branch: string | null;
  pendingApproval: boolean;
  pendingUserInput: boolean;
  pullRequests: PullRequestRef[];
  /** The ticket is closed on GitHub, so the hand-off is done whatever its thread says. */
  ticketClosed?: boolean;
  /** It hit a usage limit again after it was continued, which its auto map waits out. Not news to alert about. */
  limitedAgain?: boolean;
  /** The oldest Auto model change the user has not been asked about, so the UI asks once. Model names only, never a guessed reason. */
  modelChange?: { at: string; from: string; to: string };
}

export interface T3HandOffSnapshot {
  environmentId: string | null;
  origin: string;
  snapshot: unknown;
}

export interface HandOffTrackingClient {
  readHandOffSnapshot: () => Promise<T3HandOffSnapshot>;
  subscribeShell?: (
    afterSequence: number | null,
    onValue: (value: unknown) => void,
    onClose: () => void,
  ) => Promise<() => void>;
}

/** A hand-off whose T3 thread just changed, as the map watcher needs it. */
export interface ThreadChange {
  repo: string;
  mapNumber: number;
  ticketNumber: number | null;
}

/** The thread a v1 or v2 shell update is about, or null for any other event. */
export function upsertedThreadId(value: unknown): string | null {
  const event = record(value);
  if (event === null) return null;
  const eventValue = record(event['value']);
  const kind = firstText(event['kind'], event['type'], event['event'], event['_tag']);
  if (kind !== 'thread-upserted' && kind !== 'thread.updated') return null;
  return text(record(event['thread'] ?? eventValue?.['thread'] ?? event['data'] ?? event['value'])?.['id']);
}

export interface MappedT3Thread {
  id: string;
  projectId: string | null;
  status: Exclude<HandOffStatus, 'untracked'>;
  branch: string | null;
  worktreePath: string | null;
  sessionStatus: string | null;
  turnState: string | null;
  /** What is saved: a usage-limit error is its fixed label, any other error its message. */
  lastError: string | null;
  runId: string | null;
  /** T3 Code's own message. Held in memory only, never saved. */
  rawError: string | null;
  model: ModelObservation | null;
  pendingApproval: boolean;
  pendingUserInput: boolean;
  pullRequests: PullRequestRef[];
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function flag(value: unknown): boolean {
  return value === true;
}

function firstFlag(...values: unknown[]): boolean | null {
  for (const value of values) {
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function firstText(...values: unknown[]): string | null {
  for (const value of values) {
    const found = text(value);
    if (found !== null) return found;
  }
  return null;
}

function parsePullRequest(value: unknown): PullRequestRef | null {
  if (typeof value === 'string') {
    return value.startsWith('https://')
      ? {
          number: null,
          url: value,
          state: null,
          checksState: null,
          reviewDecision: null,
          isDraft: null,
          hasSnapshot: false,
          mergedAt: null,
          syncedAt: null,
          source: 't3',
        }
      : null;
  }
  const item = record(value);
  if (item === null) return null;
  const snapshot = record(item['snapshot']);
  const url = firstText(item['url'], item['htmlUrl'], item['html_url']);
  if (url === null || !url.startsWith('https://')) return null;
  return {
    number: finiteNumber(item['number']),
    url,
    state: snapshot === null ? firstText(item['state'], item['status']) : text(snapshot['state']),
    checksState: snapshot === null ? text(item['checksState']) : text(snapshot['checksState']),
    reviewDecision: snapshot === null ? text(item['reviewDecision']) : text(snapshot['reviewDecision']),
    isDraft: snapshot === null ? firstFlag(item['isDraft']) : firstFlag(snapshot['isDraft']),
    hasSnapshot: snapshot !== null,
    mergedAt: snapshot === null ? firstText(item['mergedAt'], item['merged_at']) : text(snapshot['mergedAt']),
    syncedAt: snapshot === null ? firstText(item['syncedAt'], item['synced_at']) : text(snapshot['syncedAt']),
    source: 't3',
  };
}

function pullRequests(thread: Record<string, unknown>): PullRequestRef[] {
  const candidates: unknown[] = [];
  if (Array.isArray(thread['pullRequests'])) candidates.push(...thread['pullRequests']);
  candidates.push(thread['branchPullRequest'], thread['linkedPullRequest']);
  const seen = new Set<string>();
  const result: PullRequestRef[] = [];
  for (const candidate of candidates) {
    const parsed = parsePullRequest(candidate);
    if (parsed === null || seen.has(parsed.url)) continue;
    seen.add(parsed.url);
    result.push(parsed);
  }
  return result;
}

/** The form of a thread error that is safe to save. */
export function storableError(message: string | null): string | null {
  return message === null ? null : isUsageLimitError(message) ? USAGE_LIMIT_LABEL : message.slice(0, 500);
}

export function mapT3Status(thread: unknown): MappedT3Thread | null {
  const item = record(thread);
  if (item === null) return null;
  const id = text(item['id']);
  if (id === null) return null;

  const session = record(item['session']);
  const latestTurn = record(item['latestTurn']);
  const sessionStatus = firstText(session?.['status'], item['sessionStatus'], item['status']);
  const turnState = firstText(item['activityRunStatus'], latestTurn?.['state'], item['latestTurnState'], item['status']);
  const lastErrorClass = text(item['lastErrorClass']);
  // Protocol 2 names the failure class; trust it over matching the message text.
  const errorText = firstText(session?.['lastError'], item['lastError']);
  const lastError = lastErrorClass === 'usage_limit' ? USAGE_LIMIT_LABEL : storableError(errorText);
  // Protocol 2 rows always carry `pendingRuntimeRequest`, null when nothing is pending.
  const v2 = 'pendingRuntimeRequest' in item;
  const request = record(item['pendingRuntimeRequest']);
  const requestKind = text(request?.['kind']);
  // An async question (`blocking: false`) still needs the user, but the run keeps working past it.
  const requestBlocks = request !== null && request['blocking'] !== false;
  const pendingApproval = flag(item['hasPendingApprovals']) || flag(item['pendingApproval']) ||
    (requestKind !== null && ['command', 'file-read', 'file-change', 'mcp-elicitation', 'permission'].includes(requestKind));
  const pendingUserInput = flag(item['hasPendingUserInput']) || flag(item['pendingUserInput']) || requestKind === 'user_input';
  const background = record(item['backgroundLiveness']);
  const backgroundState = firstText(background?.['state'], background?.['status'], item['backgroundLiveness']);
  // A v2 run also reports `waiting` while it finishes up or waits on its own background work;
  // only a pending request means it waits on the user.
  const waitsOnUser = v2
    ? requestBlocks
    : pendingApproval || pendingUserInput || turnState === 'waiting';

  let status: MappedT3Thread['status'] = 'starting';
  if (sessionStatus === 'error' || turnState === 'error' || turnState === 'failed' || errorText !== null || lastErrorClass !== null) {
    status = 'failed';
  } else if (turnState === 'interrupted' || sessionStatus === 'interrupted' || turnState === 'cancelled' || turnState === 'rolled_back') {
    status = 'interrupted';
  } else if (waitsOnUser) {
    status = 'waiting';
  } else if (v2 && turnState === 'waiting') {
    status = 'running';
  } else if (sessionStatus === 'starting') {
    status = 'starting';
  } else if (
    sessionStatus === 'running' ||
    turnState === 'running' ||
    backgroundState === 'working' ||
    backgroundState === 'running'
  ) {
    status = 'running';
  } else if (
    turnState === 'completed' &&
    (text(latestTurn?.['settledAt']) !== null || flag(latestTurn?.['settledOverride']) || text(item['settledAt']) !== null || item['settledOverride'] === 'settled')
  ) {
    status = 'finished';
  } else if (sessionStatus === 'ready' || sessionStatus === 'idle' || sessionStatus === 'stopped' || turnState === 'completed') {
    status = 'ready';
  }

  return {
    id,
    projectId: text(item['projectId']),
    status,
    branch: text(item['branch']),
    worktreePath: text(item['worktreePath']),
    sessionStatus,
    turnState,
    lastError,
    runId: firstText(item['latestRunId'], latestTurn?.['turnId']),
    rawError: errorText?.slice(0, 500) ?? null,
    model: observeModelSelection(item['modelSelection']),
    pendingApproval,
    pendingUserInput,
    pullRequests: pullRequests(item),
  };
}

/**
 * Lower is better: a live thread T3 Code has moved past starting, then one still starting, then one
 * that finished, then one that failed. A retry that is still starting outranks the finished thread
 * before it, because it is the one that is live (#98).
 */
function handOffRank(handOff: HandOffStatusDto): number {
  if (handOff.threadId === null || handOff.status === 'failed' || handOff.status === 'interrupted') return 3;
  if (handOff.status === 'finished') return 2;
  return handOff.status === 'starting' ? 1 : 0;
}

/**
 * One hand-off per ticket: the thread that is actually running wins over a duplicate stuck at
 * starting or a failed attempt, and the newest wins among equals. Polling bumps `updatedAt` on
 * every live thread, so recency alone can't pick. Map hand-offs are each their own draft and stay.
 */
export function representativeHandOffs(records: readonly HandOffStatusDto[]): HandOffStatusDto[] {
  const best = new Map<string, HandOffStatusDto>();
  for (const handOff of records) {
    if (handOff.ticketNumber === null) continue;
    const key = `${handOff.repo.toLowerCase()}#${String(handOff.ticketNumber)}`;
    const current = best.get(key);
    if (
      current === undefined ||
      handOffRank(handOff) < handOffRank(current) ||
      (handOffRank(handOff) === handOffRank(current) && Date.parse(handOff.createdAt) > Date.parse(current.createdAt))
    ) {
      best.set(key, handOff);
    }
  }
  const kept = new Set(best.values());
  return records.filter((handOff) => handOff.ticketNumber === null || kept.has(handOff));
}

export function handOffStorePath(home = homedir()): string {
  return join(home, '.wayfinder-map', 'hand-offs.json');
}

function normalizeStoredHandOffs(value: unknown): StoredHandOff[] {
  const root = record(value);
  if ((root?.['version'] !== 1 && root?.['version'] !== 2) || !Array.isArray(root['records'])) {
    throw new Error('Unsupported hand-off store format.');
  }
  return root['records'].filter(isStoredHandOff).map(({ auto, autoMap, runId, continued, resumed, ...item }) => ({
    ...item,
    // Records saved before usage-limit text was withheld.
    lastError: storableError(item.lastError),
    ...withAuto(auto),
    ...withContinuing(autoMap, runId, continued, resumed),
    mapTitle: item.mapTitle ?? null,
    acknowledged: item.acknowledged === true,
    pullRequests: item.pullRequests.map((ref) => ({
      ...ref,
      checksState: ref.checksState ?? null,
      reviewDecision: ref.reviewDecision ?? null,
      isDraft: ref.isDraft ?? null,
      hasSnapshot: ref.hasSnapshot === true,
    })),
  }));
}

function unaskedModelChange(item: StoredHandOff): { modelChange?: NonNullable<HandOffStatusDto['modelChange']> } {
  const change = item.auto?.modelChanges.find((candidate) => candidate.askedAt === null);
  return change === undefined ? {} : { modelChange: { at: change.at, from: change.from.model, to: change.to.model } };
}

function withAuto(value: unknown): { auto?: AutoDecision } {
  const auto = parseStoredAutoDecision(value);
  return auto === null ? {} : { auto };
}

function withContinuing(autoMap: unknown, runId: unknown, continued: unknown, resumed: unknown): Pick<StoredHandOff, 'autoMap' | 'runId' | 'continued' | 'resumed'> {
  const started = record(autoMap);
  const mark = record(continued);
  const at = text(mark?.['at']);
  return {
    ...(started === null ? {} : { autoMap: { model: parseModelChoice(started['model']) } }),
    ...(typeof runId === 'string' ? { runId } : {}),
    ...(at === null || Number.isNaN(Date.parse(at)) ? {} : { continued: { at, runId: text(mark?.['runId']) } }),
    ...(typeof resumed !== 'string' || Number.isNaN(Date.parse(resumed)) ? {} : { resumed }),
  };
}

function cloneHandOff(item: StoredHandOff): StoredHandOff {
  return { ...item, ...withAuto(item.auto), pullRequests: item.pullRequests.map((ref) => ({ ...ref })) };
}

async function readStoredHandOffs(filePath: string): Promise<StoredHandOff[]> {
  try {
    return normalizeStoredHandOffs(JSON.parse(await readFile(filePath, 'utf8')) as unknown);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function removeFailedStoreLock(lockPath: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await unlink(lockPath);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return;
      if ((code !== 'EPERM' && code !== 'EBUSY') || attempt >= 3) throw error;
      await wait(STORE_LOCK_RETRY_MS * (attempt + 1));
    }
  }
}

export async function acquireStoreLock(lockPath: string): Promise<() => Promise<void>> {
  const startedAt = Date.now();
  const token = randomUUID();
  while (true) {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(lockPath, 'wx', 0o600);
    } catch (error) {
      // Windows can report EPERM while another writer's deleted lock is still closing.
      // Retry within the same acquisition budget; a permanent permission error still fails.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') {
        if (Date.now() - startedAt >= STORE_LOCK_TIMEOUT_MS) throw error;
        await wait(STORE_LOCK_RETRY_MS);
        continue;
      }
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const details = await stat(lockPath);
        if (Date.now() - details.mtimeMs > STORE_LOCK_STALE_MS) {
          await unlink(lockPath).catch((unlinkError: unknown) => {
            if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
          });
          continue;
        }
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code !== 'ENOENT') throw statError;
        continue;
      }
      if (Date.now() - startedAt >= STORE_LOCK_TIMEOUT_MS) {
        throw new Error(`Timed out waiting for hand-off store lock: ${lockPath}`, { cause: error });
      }
      await wait(STORE_LOCK_RETRY_MS);
      continue;
    }
    // Once we own a lock, write/close failures must propagate rather than retry acquisition.
    try {
      await handle.writeFile(token, 'utf8');
      await handle.close();
    } catch (error) {
      await handle.close().catch(() => undefined);
      await removeFailedStoreLock(lockPath).catch(() => undefined);
      throw error;
    }
    return async () => {
      let owner: string;
      try {
        owner = await readFile(lockPath, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      if (owner === token) await unlink(lockPath).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
    };
  }
}

async function renameWithRetry(source: string, destination: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM' || attempt >= RENAME_RETRY_LIMIT) throw error;
      await wait(RENAME_RETRY_MS * (attempt + 1));
    }
  }
}

async function lookupGitHubPullRequests(repo: string, branch: string): Promise<PullRequestRef[]> {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || branch.length === 0 || branch.length > 255 || /[\r\n]/.test(branch)) return [];
  try {
    const output = await gh([
      'pr',
      'list',
      `--repo=${repo}`,
      '--state=all',
      `--head=${branch}`,
      '--json',
      'number,state,url,mergedAt',
    ]);
    const parsed: unknown = JSON.parse(output);
    if (!Array.isArray(parsed)) return [];
    const refs: PullRequestRef[] = [];
    for (const item of parsed) {
      const ref = parsePullRequest(item);
      if (ref !== null) refs.push({ ...ref, source: 'github' });
    }
    return refs;
  } catch {
    return [];
  }
}

async function lookupGitHubPullRequestState(url: string): Promise<PullRequestState | null> {
  if (!/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+$/.test(url)) return null;
  try {
    const parsed = record(JSON.parse(await gh(['pr', 'view', url, '--json', 'state,mergedAt'])) as unknown);
    const state = text(parsed?.['state']);
    if (state === null) return null;
    return { state, mergedAt: state.toUpperCase() === 'MERGED' ? text(parsed?.['mergedAt']) : null };
  } catch {
    return null;
  }
}

async function lookupGitHubTicketClosed(repo: string, number: number): Promise<boolean | null> {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || !Number.isSafeInteger(number) || number <= 0) return null;
  try {
    const state = text(record(JSON.parse(await gh(['api', `repos/${repo}/issues/${String(number)}`])) as unknown)?.['state']);
    return state === null ? null : state.toLowerCase() === 'closed';
  } catch {
    return null;
  }
}

/** Failed, or its pull request reported: nothing a closed ticket would change once the user has seen it. */
function isSettledHandOff(item: StoredHandOff): boolean {
  return item.status === 'failed' || item.status === 'interrupted' || item.pullRequests.some((ref) => ref.source === 't3');
}

/** A pull request whose state can still change: open, or not looked up yet. */
function isOpenPullRequest(ref: PullRequestRef): boolean {
  const state = ref.state?.toUpperCase() ?? null;
  return state !== 'MERGED' && state !== 'CLOSED';
}

/** If T3 omits a PR snapshot on an update, keep its last known values until one returns. */
function keepKnownState(ref: PullRequestRef, known: readonly PullRequestRef[]): PullRequestRef {
  const previous = known.find((item) => item.url === ref.url);
  if (previous === undefined || ref.hasSnapshot) return ref;
  return {
    ...ref,
    state: ref.state ?? previous.state,
    mergedAt: ref.state === null ? previous.mergedAt : ref.mergedAt,
    checksState: ref.checksState ?? previous.checksState,
    reviewDecision: ref.reviewDecision ?? previous.reviewDecision,
    isDraft: ref.isDraft ?? previous.isDraft,
    syncedAt: ref.syncedAt ?? previous.syncedAt,
  };
}

export class HandOffStore {
  private records: StoredHandOff[] | null = null;
  private writes: Promise<void> = Promise.resolve();
  private readonly rawErrors = new Map<string, string>();
  private readonly now: () => Date;

  constructor(
    private readonly options: { filePath?: string | null; now?: () => Date } = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async record(input: RecordHandOffInput): Promise<StoredHandOff> {
    return this.withStoreLock(() => this.recordCurrent(input));
  }

  private async recordCurrent(input: RecordHandOffInput): Promise<StoredHandOff> {
    const now = this.now().toISOString();
    const handOff: StoredHandOff = {
      id: randomUUID(),
      repo: input.repo,
      mapNumber: input.mapNumber,
      mapTitle: input.mapTitle ?? null,
      ticketNumber: input.ticketNumber,
      title: input.title,
      ...(input.tier === undefined || input.tier === null ? {} : { tier: input.tier }),
      ...(input.auto === undefined || input.auto === null
        ? {}
        : { auto: { ...input.auto, outcome: input.threadId === null ? { result: 'untracked' as const, at: now } : null } }),
      environmentId: input.environmentId ?? null,
      t3Origin: input.t3Origin ?? null,
      projectId: input.projectId ?? null,
      threadId: input.threadId,
      requestedBranch: input.requestedBranch ?? null,
      branch: input.branch ?? null,
      worktreePath: input.worktreePath ?? null,
      rung: input.rung,
      status: input.threadId === null ? 'untracked' : 'starting',
      acknowledged: false,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: null,
      terminalAt: input.threadId === null ? now : null,
      sequence: null,
      rawSessionStatus: null,
      rawTurnState: null,
      lastError: null,
      pendingApproval: false,
      pendingUserInput: false,
      pullRequests: [],
      ...(input.autoMap === undefined ? {} : { autoMap: input.autoMap }),
    };
    this.current().push(handOff);
    await this.persist();
    return cloneHandOff(handOff);
  }

  async list(): Promise<StoredHandOff[]> {
    return this.withStoreLock(() => this.listCurrent());
  }

  private async listCurrent(): Promise<StoredHandOff[]> {
    const pruned = this.prune();
    if (pruned) await this.persist();
    return this.current().map(cloneHandOff);
  }

  /** T3 Code's own message for a hand-off's last error, as of the latest snapshot. Never saved. */
  rawError(id: string): string | undefined {
    return this.rawErrors.get(id);
  }

  /** The thread of a hand-off a usage limit stopped took a message to continue, so it is starting again. */
  async markContinued(id: string): Promise<void> {
    return this.withStoreLock(async () => {
      const handOff = this.current().find((item) => item.id === id);
      // The next look at T3 Code may already have found it running.
      if (handOff === undefined || handOff.status !== 'failed') return;
      const now = this.now().toISOString();
      this.rawErrors.delete(id);
      Object.assign(handOff, { status: 'starting', lastError: null, terminalAt: null, acknowledged: false, updatedAt: now, continued: { at: now, runId: handOff.runId ?? null } } satisfies Partial<StoredHandOff>);
      await this.persist();
    });
  }

  async acknowledge(id: string): Promise<boolean> {
    return this.withStoreLock(() => this.acknowledgeCurrent(id));
  }

  private async acknowledgeCurrent(id: string): Promise<boolean> {
    const handOff = this.current().find((item) => item.id === id);
    if (handOff === undefined) return false;
    if (handOff.acknowledged) return true;
    handOff.acknowledged = true;
    handOff.updatedAt = this.now().toISOString();
    await this.persist();
    return true;
  }

  /** Save the reason the user gave for a model change in an Auto session. False when the hand-off or the change is not there. */
  async confirmModelChange(id: string, at: string, reason: ModelChangeReason): Promise<boolean> {
    return this.withStoreLock(() => this.confirmModelChangeCurrent(id, at, reason));
  }

  private async confirmModelChangeCurrent(id: string, at: string, reason: ModelChangeReason): Promise<boolean> {
    const handOff = this.current().find((item) => item.id === id);
    const confirmed = handOff?.auto === undefined ? null : confirmModelChange(handOff.auto, at, reason, this.now());
    if (handOff === undefined || confirmed === null) return false;
    handOff.auto = confirmed;
    handOff.updatedAt = this.now().toISOString();
    await this.persist();
    return true;
  }

  async addPullRequests(id: string, refs: readonly PullRequestRef[]): Promise<void> {
    return this.withStoreLock(() => this.addPullRequestsCurrent(id, refs));
  }

  private async addPullRequestsCurrent(id: string, refs: readonly PullRequestRef[]): Promise<void> {
    if (refs.length === 0) return;
    const handOff = this.current().find((item) => item.id === id);
    if (handOff === undefined || handOff.pullRequests.length > 0) return;
    handOff.pullRequests = refs.map((ref) => ({ ...ref }));
    handOff.updatedAt = this.now().toISOString();
    await this.persist();
  }

  async setPullRequestState(id: string, url: string, update: PullRequestState): Promise<void> {
    return this.withStoreLock(() => this.setPullRequestStateCurrent(id, url, update));
  }

  private async setPullRequestStateCurrent(id: string, url: string, update: PullRequestState): Promise<void> {
    const ref = this.current().find((item) => item.id === id)?.pullRequests.find((item) => item.url === url);
    if (ref === undefined || (ref.state === update.state && ref.mergedAt === update.mergedAt)) return;
    ref.state = update.state;
    ref.mergedAt = update.mergedAt;
    ref.syncedAt = this.now().toISOString();
    await this.persist();
  }

  async setTicketClosed(id: string): Promise<void> {
    return this.withStoreLock(() => this.setTicketClosedCurrent(id));
  }

  private async setTicketClosedCurrent(id: string): Promise<void> {
    const handOff = this.current().find((item) => item.id === id);
    if (handOff === undefined || handOff.ticketClosedAt !== undefined) return;
    const now = this.now().toISOString();
    handOff.ticketClosedAt = now;
    handOff.updatedAt = now;
    await this.persist();
  }

  async applySnapshot(environmentId: string | null, origin: string, snapshot: unknown): Promise<void> {
    return this.withStoreLock(() => this.applySnapshotCurrent(environmentId, origin, snapshot));
  }

  private async applySnapshotCurrent(environmentId: string | null, origin: string, snapshot: unknown): Promise<void> {
    const shell = record(snapshot);
    if (shell === null || !Array.isArray(shell['threads']) ||
      (shell['archivedThreads'] !== undefined && !Array.isArray(shell['archivedThreads']))) {
      throw new Error('T3 Code returned an incompatible orchestration shell');
    }
    const sequence = finiteNumber(shell['snapshotSequence']);
    const threads = [
      ...shell['threads'],
      ...(Array.isArray(shell['archivedThreads']) ? shell['archivedThreads'] : []),
    ];
    const byId = new Map<string, MappedT3Thread>();
    for (const raw of threads) {
      if (text(record(raw)?.['id']) === null) throw new Error('T3 Code returned an incompatible orchestration thread');
      if (text(record(raw)?.['deletedAt']) !== null) continue;
      const parsed = mapT3Status(raw);
      if (parsed !== null) byId.set(parsed.id, parsed);
    }
    let changed = false;
    const deleted = new Set<StoredHandOff>();
    for (const handOff of this.current()) {
      if (handOff.threadId === null || !this.matchesEnvironment(handOff, environmentId, origin)) continue;
      const thread = byId.get(handOff.threadId);
      if (thread === undefined) {
        if (this.isGoneFrom(handOff, sequence)) deleted.add(handOff);
        continue;
      }
      if (this.applyThread(handOff, thread, environmentId, origin, sequence)) changed = true;
    }
    if (this.drop(deleted)) changed = true;
    if (this.prune()) changed = true;
    if (changed) await this.persist();
  }

  async applyEvent(environmentId: string | null, origin: string, value: unknown): Promise<void> {
    return this.withStoreLock(() => this.applyEventCurrent(environmentId, origin, value));
  }

  private async applyEventCurrent(environmentId: string | null, origin: string, value: unknown): Promise<void> {
    const event = record(value);
    if (event === null) return;
    const kind = firstText(event['kind'], event['type'], event['event'], event['_tag']);
    const eventValue = record(event['value']);
    const sequence = finiteNumber(event['sequence']) ?? finiteNumber(eventValue?.['sequence']);

    if (kind === 'snapshot' || kind === 'synchronized') {
      const snapshot = event['snapshot'] ?? eventValue?.['snapshot'] ?? event['value'];
      const shell = record(snapshot);
      // The completion marker (`{kind: 'synchronized'}`) carries no shell; there is nothing to apply.
      if (shell === null && kind === 'synchronized') return;
      // A resumed subscription (afterSequence) opens with T3 Code's project metadata snapshot, whose
      // thread lists are always empty. That says nothing about threads, so it must not delete hand-offs.
      const noThreads = (key: string): boolean => !Array.isArray(shell?.[key]) || (shell[key] as unknown[]).length === 0;
      if (shell !== null && noThreads('threads') && noThreads('archivedThreads')) return;
      const snapshotWithSequence = sequence !== null && shell !== null && finiteNumber(shell['snapshotSequence']) === null
        ? { ...shell, snapshotSequence: sequence }
        : snapshot;
      await this.applySnapshotCurrent(environmentId, origin, snapshotWithSequence);
      return;
    }
    if (kind === 'thread-removed' || kind === 'thread.removed') {
      // V2 uses the same removal event for archive moves and deletions.
      // Reconcile with a complete shell before dropping a saved hand-off.
      if (kind === 'thread.removed') return;
      const threadId = firstText(event['threadId'], eventValue?.['threadId']);
      if (threadId === null) return;
      const removed = this.current().filter(
        (handOff) => handOff.threadId === threadId && this.matchesEnvironment(handOff, environmentId, origin),
      );
      if (this.drop(new Set(removed))) await this.persist();
      return;
    }
    if (kind !== 'thread-upserted' && kind !== 'thread.updated') return;

    const rawThread = event['thread'] ?? eventValue?.['thread'] ?? event['data'] ?? event['value'];
    const thread = mapT3Status(rawThread);
    if (thread === null) return;
    let changed = false;
    for (const handOff of this.current()) {
      if (handOff.threadId !== thread.id || !this.matchesEnvironment(handOff, environmentId, origin)) continue;
      if (this.applyThread(handOff, thread, environmentId, origin, sequence)) changed = true;
    }
    if (this.prune()) changed = true;
    if (changed) await this.persist();
  }

  private matchesEnvironment(handOff: StoredHandOff, environmentId: string | null, origin: string): boolean {
    if (environmentId === null) return false;
    if (handOff.environmentId !== null) return handOff.environmentId === environmentId;
    return handOff.t3Origin === origin;
  }

  private applyThread(
    handOff: StoredHandOff,
    seen: MappedT3Thread,
    environmentId: string | null,
    origin: string,
    sequence: number | null,
  ): boolean {
    const thread = this.isOldFailure(handOff, seen) ? { ...seen, status: 'starting' as const, lastError: null, rawError: null } : seen;
    if (handOff.projectId !== null && thread.projectId !== null && handOff.projectId !== thread.projectId) return false;
    if (sequence !== null && handOff.sequence !== null && sequence < handOff.sequence) return false;

    const now = this.now().toISOString();
    const hasT3PullRequest = [...handOff.pullRequests, ...thread.pullRequests].some((pullRequest) => pullRequest.source === 't3');
    const terminal = thread.status === 'finished' || thread.status === 'interrupted' || thread.status === 'failed' || hasT3PullRequest;
    const nextTerminalAt = terminal ? (handOff.terminalAt ?? now) : null;
    const nextSequence = sequence === null ? handOff.sequence : Math.max(handOff.sequence ?? sequence, sequence);
    const auto = handOff.auto === undefined
      ? null
      : observeThread(handOff.auto, {
          at: now,
          model: thread.model,
          error: thread.lastError,
          previousError: handOff.lastError,
          result: autoResultOf(thread.status, hasT3PullRequest),
          resultAt: nextTerminalAt,
        });
    if (thread.rawError === null) this.rawErrors.delete(handOff.id);
    else this.rawErrors.set(handOff.id, thread.rawError);
    const next = {
      ...handOff,
      environmentId: handOff.environmentId ?? environmentId,
      t3Origin: origin,
      projectId: handOff.projectId ?? thread.projectId,
      branch: thread.branch ?? handOff.branch,
      worktreePath: thread.worktreePath ?? handOff.worktreePath,
      status: thread.status,
      updatedAt: now,
      lastSeenAt: now,
      terminalAt: nextTerminalAt,
      sequence: nextSequence,
      rawSessionStatus: thread.sessionStatus,
      rawTurnState: thread.turnState,
      lastError: thread.lastError,
      pendingApproval: thread.pendingApproval,
      pendingUserInput: thread.pendingUserInput,
      pullRequests: thread.pullRequests.length > 0
        ? thread.pullRequests.map((ref) => keepKnownState(ref, handOff.pullRequests))
        : handOff.pullRequests,
      ...(auto === null ? {} : { auto }),
      ...(thread.runId === null ? {} : { runId: thread.runId }),
      ...(this.wentOn(handOff, thread) ? { resumed: now } : {}),
    };
    Object.assign(handOff, next);
    return true;
  }

  /** Whether a thread a usage limit stopped has a new run Wayfinder did not ask for. That run may have failed already. */
  private wentOn(handOff: StoredHandOff, thread: MappedT3Thread): boolean {
    if (handOff.autoMap === undefined || handOff.status !== 'failed' || handOff.lastError !== USAGE_LIMIT_LABEL) return false;
    if (thread.runId !== null && handOff.runId !== undefined) return thread.runId !== handOff.runId;
    return thread.status === 'starting' || thread.status === 'running' || thread.status === 'waiting';
  }

  /** The failure a hand-off was just continued from, which T3 Code reports until the new run starts. */
  private isOldFailure(handOff: StoredHandOff, thread: MappedT3Thread): boolean {
    const { continued } = handOff;
    if (continued === undefined || thread.status !== 'failed' || thread.runId !== continued.runId) return false;
    const age = this.now().getTime() - Date.parse(continued.at);
    return age >= 0 && age < CONTINUE_GRACE_MS;
  }

  /** A thread missing from a snapshot is deleted, unless it is new enough not to be in it yet or the snapshot is older. */
  private isGoneFrom(handOff: StoredHandOff, sequence: number | null): boolean {
    if (sequence !== null && handOff.sequence !== null && sequence < handOff.sequence) return false;
    if (handOff.lastSeenAt !== null) return true;
    return this.now().getTime() - Date.parse(handOff.createdAt) >= NEW_THREAD_GRACE_MS;
  }

  private drop(handOffs: ReadonlySet<StoredHandOff>): boolean {
    if (handOffs.size === 0) return false;
    for (const handOff of handOffs) this.rawErrors.delete(handOff.id);
    this.records = this.current().filter((item) => !handOffs.has(item));
    return true;
  }

  private prune(): boolean {
    const cutoff = this.now().getTime() - RETENTION_MS;
    const retained = this.current().filter((item) => {
      if (item.terminalAt === null) return true;
      const terminalTime = Date.parse(item.terminalAt);
      return !Number.isFinite(terminalTime) || terminalTime > cutoff;
    });
    if (retained.length === this.current().length) return false;
    const retainedIds = new Set(retained.map((item) => item.id));
    for (const handOff of this.current()) {
      if (retainedIds.has(handOff.id)) continue;
      this.rawErrors.delete(handOff.id);
    }
    this.records = retained;
    return true;
  }

  private current(): StoredHandOff[] {
    if (this.records === null) throw new Error('Hand-off store has not loaded.');
    return this.records;
  }

  /** Serialize local operations and apply their mutations to the latest records while holding the shared lock. */
  private withStoreLock<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.catch(() => undefined).then(async () => {
      const filePath = this.options.filePath;
      if (filePath === null || filePath === undefined) {
        this.records ??= [];
        return operation();
      }
      await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
      const release = await acquireStoreLock(`${filePath}.lock`);
      try {
        const next = await readStoredHandOffs(filePath);
        const previousById = new Map(this.records?.map((handOff) => [handOff.id, handOff]));
        const nextById = new Map(next.map((handOff) => [handOff.id, handOff]));
        const trackingFields = [
          'environmentId', 'threadId', 'sequence', 'lastSeenAt', 'status',
          'rawSessionStatus', 'rawTurnState', 'lastError',
        ] as const;
        // Raw messages belong to the locally observed tracking generation, not
        // to acknowledgements or other metadata written by another process.
        for (const id of this.rawErrors.keys()) {
          const previous = previousById.get(id);
          const current = nextById.get(id);
          if (previous === undefined || current === undefined
            || trackingFields.some((field) => previous[field] !== current[field])) {
            this.rawErrors.delete(id);
          }
        }
        this.records = next;
        if (this.prune()) await this.persist();
        return await operation();
      } finally {
        await release();
      }
    });
    // A failed operation must not prevent later operations from acquiring the lock and reloading.
    this.writes = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Called only from an operation holding the store lock. The cache is the exact state being saved. */
  private async persist(): Promise<void> {
    const filePath = this.options.filePath;
    if (filePath === null || filePath === undefined) return;
    const records = this.current().map(cloneHandOff);
    const temporary = `${filePath}.${String(process.pid)}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 2, records }, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      await renameWithRetry(temporary, filePath);
      this.records = records;
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}

function isStoredHandOff(value: unknown): value is StoredHandOff {
  const item = record(value);
  if (item === null) return false;
  const nullableString = (field: string): boolean => item[field] === null || typeof item[field] === 'string';
  const nullableNumber = (field: string): boolean => item[field] === null || typeof item[field] === 'number';
  const validRung = item['rung'] === null || item['rung'] === 'thread' || item['rung'] === 'app' || item['rung'] === 'clipboard';
  return (
    typeof item['id'] === 'string' &&
    typeof item['repo'] === 'string' &&
    nullableNumber('mapNumber') &&
    (item['mapTitle'] === undefined || nullableString('mapTitle')) &&
    nullableNumber('ticketNumber') &&
    nullableString('title') &&
    nullableString('environmentId') &&
    nullableString('t3Origin') &&
    nullableString('projectId') &&
    nullableString('threadId') &&
    nullableString('requestedBranch') &&
    nullableString('branch') &&
    nullableString('worktreePath') &&
    validRung &&
    typeof item['createdAt'] === 'string' &&
    (item['acknowledged'] === undefined || typeof item['acknowledged'] === 'boolean') &&
    typeof item['updatedAt'] === 'string' &&
    nullableString('lastSeenAt') &&
    nullableString('terminalAt') &&
    nullableNumber('sequence') &&
    nullableString('rawSessionStatus') &&
    nullableString('rawTurnState') &&
    nullableString('lastError') &&
    typeof item['pendingApproval'] === 'boolean' &&
    typeof item['pendingUserInput'] === 'boolean' &&
    (item['ticketClosedAt'] === undefined || typeof item['ticketClosedAt'] === 'string') &&
    ['starting', 'running', 'waiting', 'ready', 'finished', 'interrupted', 'failed', 'untracked'].includes(String(item['status'])) &&
    Array.isArray(item['pullRequests']) &&
    item['pullRequests'].every((ref) => {
      const pullRequest = record(ref);
      return (
        pullRequest !== null &&
        nullableNumberValue(pullRequest['number']) &&
        typeof pullRequest['url'] === 'string' &&
        nullableStringValue(pullRequest['state']) &&
        optionalNullableStringValue(pullRequest['checksState']) &&
        optionalNullableStringValue(pullRequest['reviewDecision']) &&
        optionalNullableBooleanValue(pullRequest['isDraft']) &&
        (pullRequest['hasSnapshot'] === undefined || typeof pullRequest['hasSnapshot'] === 'boolean') &&
        nullableStringValue(pullRequest['mergedAt']) &&
        nullableStringValue(pullRequest['syncedAt']) &&
        (pullRequest['source'] === 't3' || pullRequest['source'] === 'github')
      );
    })
  );
}

function nullableStringValue(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function optionalNullableStringValue(value: unknown): boolean {
  return value === undefined || nullableStringValue(value);
}

function optionalNullableBooleanValue(value: unknown): boolean {
  return value === undefined || value === null || typeof value === 'boolean';
}

function nullableNumberValue(value: unknown): boolean {
  return value === null || typeof value === 'number';
}

export class HandOffTracker {
  private online = false;
  private environmentId: string | null = null;
  private origin: string | null = null;
  private checkedAt: string | null = null;
  private refreshInFlight: Promise<void> | null = null;
  private streamStop: (() => void) | null = null;
  private streamKey: string | null = null;
  private streamOpening: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private closed = false;
  private started = false;
  private readonly now: () => Date;
  private readonly pollIntervalMs: number;
  private readonly lookupPullRequests: (repo: string, branch: string) => Promise<PullRequestRef[]>;
  private readonly lookupPullRequestState: (url: string) => Promise<PullRequestState | null>;
  private readonly lookupTicketClosed: (repo: string, number: number) => Promise<boolean | null>;
  private readonly pendingLookups = new Set<string>();
  private readonly pullRequestLookupAt = new Map<string, number>();
  private readonly threadListeners = new Set<(change: ThreadChange) => void>();

  constructor(
    private readonly store: HandOffStore,
    private readonly client: HandOffTrackingClient | null,
    options: {
      now?: () => Date;
      pollIntervalMs?: number;
      lookupPullRequests?: (repo: string, branch: string) => Promise<PullRequestRef[]>;
      lookupPullRequestState?: (url: string) => Promise<PullRequestState | null>;
      lookupTicketClosed?: (repo: string, number: number) => Promise<boolean | null>;
    } = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.lookupPullRequests = options.lookupPullRequests ?? lookupGitHubPullRequests;
    this.lookupPullRequestState = options.lookupPullRequestState ?? lookupGitHubPullRequestState;
    this.lookupTicketClosed = options.lookupTicketClosed ?? lookupGitHubTicketClosed;
  }

  start(): void {
    if (this.started || this.closed) return;
    this.started = true;
    this.timer = setInterval(() => void this.refresh(), this.pollIntervalMs);
    this.timer.unref();
    void this.refresh();
  }

  async record(input: RecordHandOffInput): Promise<StoredHandOff> {
    const saved = await this.store.record(input);
    this.start();
    await this.refresh();
    return saved;
  }

  async snapshot(): Promise<{ handOffs: HandOffStatusDto[]; t3: { available: boolean; checkedAt: string | null } }> {
    this.start();
    await this.refresh();
    const records = await this.store.list();
    this.syncPullRequestStates(records);
    this.syncTicketStates(records);
    return {
      handOffs: representativeHandOffs(records.map((item) => this.toDto(item))),
      t3: { available: this.online, checkedAt: this.checkedAt },
    };
  }

  async acknowledge(id: string): Promise<boolean> {
    return this.store.acknowledge(id);
  }

  async confirmModelChange(id: string, at: string, reason: ModelChangeReason): Promise<boolean> {
    return this.store.confirmModelChange(id, at, reason);
  }

  /** The ticket's live hand-off, read from every stored record after a fresh look at T3 Code, if it has one. */
  async liveTicketHandOff(repo: string, ticketNumber: number): Promise<HandOffStatusDto | undefined> {
    this.start();
    await this.refresh();
    const records = await this.store.list();
    const live = records.find((item) => item.repo.toLowerCase() === repo.toLowerCase() && item.ticketNumber === ticketNumber && isLiveHandOff(item));
    return live === undefined ? undefined : this.toDto(live);
  }

  /** The newest hand-off that started a T3 Code thread for the ticket, live or not: the thread its agent reads. */
  async ticketThread(repo: string, ticketNumber: number): Promise<StoredHandOff | undefined> {
    const records = await this.store.list();
    return records
      .filter((item) => item.repo.toLowerCase() === repo.toLowerCase() && item.ticketNumber === ticketNumber && item.threadId !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  }

  /** One stored hand-off, with the T3 Code environment its thread lives in. */
  async stored(id: string): Promise<StoredHandOff | undefined> {
    return (await this.store.list()).find((item) => item.id === id);
  }

  /** Every stored hand-off after a fresh look at T3 Code, or null when T3 Code could not be read. */
  async observed(): Promise<StoredHandOff[] | null> {
    this.start();
    await this.refresh();
    return this.online ? this.store.list() : null;
  }

  async markContinued(id: string): Promise<void> {
    await this.store.markContinued(id);
  }

  /** How many hand-offs are live on this machine, across every repository and map, after a fresh look at T3 Code. */
  async liveCount(): Promise<number> {
    this.start();
    await this.refresh();
    return (await this.store.list()).filter((item) => isLiveHandOff(item)).length;
  }

  /** Usage-limit errors seen on Auto hand-offs, by the provider instance each was running on. Local only. */
  async usageLimitEvents(): Promise<Array<{ instanceId: string; at: string }>> {
    const events: Array<{ instanceId: string; at: string }> = [];
    for (const item of await this.store.list()) {
      const instanceId = item.auto?.current?.provider ?? item.auto?.final.provider ?? null;
      if (instanceId === null) continue;
      for (const error of item.auto?.usageLimitErrors ?? []) events.push({ instanceId, at: error.at });
    }
    return events;
  }

  /** The last error T3 Code reported on each given hand-off that has one. A usage-limit error keeps its full text only while T3 Code is reachable. */
  async lastErrors(ids: readonly string[]): Promise<Map<string, string>> {
    this.start();
    await this.refresh();
    const wanted = new Set(ids);
    const errors = new Map<string, string>();
    for (const item of await this.store.list()) {
      const raw = this.store.rawError(item.id) ?? item.lastError;
      // T3 Code can class a failure as a usage limit whose words do not say so.
      const error = item.lastError === USAGE_LIMIT_LABEL && !isUsageLimitError(raw) ? USAGE_LIMIT_LABEL : raw;
      if (wanted.has(item.id) && error !== null) errors.set(item.id, error);
    }
    return errors;
  }

  /**
   * The PRs T3 Code has a snapshot for, keyed by ticket, in `repo`. Empty while T3 Code is
   * offline: a snapshot from another environment, or from before it went down, may be stale.
   */
  async trackedPullRequests(repo: string): Promise<Map<number, WatchedPullRequest[]>> {
    this.start();
    if (!this.online) return new Map();
    const records = await this.store.list();
    return trackedPullRequestsByTicket(
      records.filter((item) => item.repo.toLowerCase() === repo.toLowerCase() && item.threadId !== null && item.environmentId !== null && item.environmentId === this.environmentId),
    );
  }

  /** Every stored hand-off in `repo`, retries and failures included, as last polled. For stall detection (#160). */
  async repoHandOffs(repo: string): Promise<StoredHandOff[]> {
    this.start();
    return (await this.store.list()).filter((item) => item.repo.toLowerCase() === repo.toLowerCase());
  }

  /** Call `listener` whenever the shell stream updates the thread of a hand-off on a map. Returns the call that stops it. */
  onThreadChange(listener: (change: ThreadChange) => void): () => void {
    this.threadListeners.add(listener);
    return () => this.threadListeners.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.threadListeners.clear();
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.streamStop?.();
    this.streamStop = null;
    this.streamKey = null;
  }

  private async refresh(): Promise<void> {
    if (this.closed || this.refreshInFlight !== null) return this.refreshInFlight ?? Promise.resolve();
    if (this.client === null) {
      this.online = false;
      this.checkedAt = this.now().toISOString();
      return;
    }
    this.refreshInFlight = (async () => {
      try {
        const observed = await this.client?.readHandOffSnapshot();
        if (observed === undefined) throw new Error('T3 Code tracking is unavailable.');
        const shell = record(observed.snapshot);
        const sequence = finiteNumber(shell?.['snapshotSequence']);
        await this.store.applySnapshot(observed.environmentId, observed.origin, observed.snapshot);
        this.online = true;
        this.environmentId = observed.environmentId;
        this.origin = observed.origin;
        this.checkedAt = this.now().toISOString();
        void this.discoverMissingPullRequests(observed.environmentId, observed.origin);
        void this.ensureStream(observed.environmentId, observed.origin, sequence);
      } catch {
        this.online = false;
        this.checkedAt = this.now().toISOString();
        this.streamStop?.();
        this.streamStop = null;
        this.streamKey = null;
      }
    })().finally(() => {
      this.refreshInFlight = null;
    });
    await this.refreshInFlight;
  }

  private async ensureStream(environmentId: string | null, origin: string, sequence: number | null): Promise<void> {
    const subscribe = this.client?.subscribeShell?.bind(this.client);
    if (subscribe === undefined || this.closed) return;
    const key = environmentId ?? origin;
    if (this.streamKey === key && this.streamStop !== null) return;
    if (this.streamOpening !== null) return this.streamOpening;
    this.streamStop?.();
    this.streamStop = null;
    this.streamKey = null;
    this.streamOpening = subscribe(
      sequence,
      (value) => {
        const event = record(value);
        const removed = firstText(event?.['kind'], event?.['type'], event?.['event'], event?.['_tag']) === 'thread.removed';
        void this.store
          .applyEvent(environmentId, origin, value)
          .then(async () => { if (removed) await this.refresh(); })
          .then(() => this.announceThreadChange(upsertedThreadId(value)))
          .then(() => this.discoverMissingPullRequests(environmentId, origin))
          .catch(() => undefined);
      },
      () => {
        if (this.streamKey === key) {
          this.streamStop = null;
          this.streamKey = null;
        }
      },
    )
      .then((stop) => {
        if (this.closed || !this.online || (this.environmentId ?? this.origin) !== key) {
          stop();
          return;
        }
        this.streamStop = stop;
        this.streamKey = key;
      })
      .catch(() => undefined)
      .finally(() => {
        this.streamOpening = null;
      });
    await this.streamOpening;
  }

  private async announceThreadChange(threadId: string | null): Promise<void> {
    if (threadId === null || this.threadListeners.size === 0) return;
    for (const item of await this.store.list()) {
      if (item.threadId !== threadId || item.mapNumber === null) continue;
      const change = { repo: item.repo, mapNumber: item.mapNumber, ticketNumber: item.ticketNumber };
      for (const listener of this.threadListeners) listener(change);
    }
  }

  private async discoverMissingPullRequests(environmentId: string | null, origin: string): Promise<void> {
    if (!this.online) return;
    const records = await this.store.list();
    for (const item of records) {
      const sameEnvironment = item.environmentId !== null
        ? item.environmentId === environmentId
        : environmentId !== null && item.t3Origin === origin;
      if (item.threadId === null || !sameEnvironment || item.branch === null || item.pullRequests.length > 0) continue;
      const key = `${item.id}:${item.branch}`;
      if (this.pendingLookups.has(key)) continue;
      const lastLookup = this.pullRequestLookupAt.get(key);
      if (lastLookup !== undefined && this.now().getTime() - lastLookup < PULL_REQUEST_LOOKUP_INTERVAL_MS) continue;
      if (this.pendingLookups.size >= MAX_CONCURRENT_PULL_REQUEST_LOOKUPS) break;
      this.pendingLookups.add(key);
      this.pullRequestLookupAt.set(key, this.now().getTime());
      void this.lookupPullRequests(item.repo, item.branch)
        .then((refs) => this.store.addPullRequests(item.id, refs))
        .catch(() => undefined)
        .finally(() => this.pendingLookups.delete(key));
    }
  }

  /** Asks GitHub whether open pull requests have merged or closed, at most once a minute each. */
  private syncPullRequestStates(records: readonly StoredHandOff[]): void {
    for (const item of records) {
      for (const ref of item.pullRequests) {
        if (!isOpenPullRequest(ref) || (this.online && ref.hasSnapshot)) continue;
        const key = `state:${item.id}:${ref.url}`;
        if (this.pendingLookups.has(key)) continue;
        const lastLookup = this.pullRequestLookupAt.get(key);
        if (lastLookup !== undefined && this.now().getTime() - lastLookup < PULL_REQUEST_STATE_INTERVAL_MS) continue;
        if (this.pendingLookups.size >= MAX_CONCURRENT_PULL_REQUEST_LOOKUPS) return;
        this.pendingLookups.add(key);
        this.pullRequestLookupAt.set(key, this.now().getTime());
        void this.lookupPullRequestState(ref.url)
          .then((update) => (update === null ? undefined : this.store.setPullRequestState(item.id, ref.url, update)))
          .catch(() => undefined)
          .finally(() => this.pendingLookups.delete(key));
      }
    }
  }

  /** Asks GitHub whether the tickets of unseen hand-offs have closed, at most once a minute each. */
  private syncTicketStates(records: readonly StoredHandOff[]): void {
    for (const item of records) {
      if (item.ticketNumber === null || item.threadId === null || item.ticketClosedAt !== undefined || (item.acknowledged && isSettledHandOff(item))) continue;
      const key = `ticket:${item.id}`;
      if (this.pendingLookups.has(key)) continue;
      const lastLookup = this.pullRequestLookupAt.get(key);
      if (lastLookup !== undefined && this.now().getTime() - lastLookup < TICKET_STATE_INTERVAL_MS) continue;
      if (this.pendingLookups.size >= MAX_CONCURRENT_PULL_REQUEST_LOOKUPS) return;
      this.pendingLookups.add(key);
      this.pullRequestLookupAt.set(key, this.now().getTime());
      void this.lookupTicketClosed(item.repo, item.ticketNumber)
        .then((closed) => (closed === true ? this.store.setTicketClosed(item.id) : undefined))
        .catch(() => undefined)
        .finally(() => this.pendingLookups.delete(key));
    }
  }

  private toDto(item: StoredHandOff): HandOffStatusDto {
    const sameEnvironment = item.environmentId !== null && item.environmentId === this.environmentId;
    return {
      id: item.id,
      repo: item.repo,
      mapNumber: item.mapNumber,
      mapTitle: item.mapTitle,
      ticketNumber: item.ticketNumber,
      title: item.title,
      ...(item.tier === undefined ? {} : { tier: item.tier }),
      threadId: item.threadId,
      rung: item.rung,
      status: item.status,
      acknowledged: item.acknowledged,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      lastSeenAt: item.lastSeenAt,
      stale: item.threadId !== null && (!this.online || !sameEnvironment),
      sequence: item.sequence,
      branch: item.branch,
      pendingApproval: item.pendingApproval,
      pendingUserInput: item.pendingUserInput,
      pullRequests: item.pullRequests.map((ref) => ({ ...ref })),
      ...(item.ticketClosedAt === undefined ? {} : { ticketClosed: true }),
      ...(item.continued !== undefined && item.status === 'failed' && item.lastError === USAGE_LIMIT_LABEL ? { limitedAgain: true } : {}),
      ...unaskedModelChange(item),
    };
  }
}
