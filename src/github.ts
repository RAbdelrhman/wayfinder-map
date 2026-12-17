import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';

import { criticalPath } from './criticalPath.js';
import { ticketStateOf } from './ticketState.js';
export { ticketStateOf } from './ticketState.js';
import { parseBlockedByLine, parseChildNumbers, parseMapBody } from './mapBody.js';
import { PROTOTYPE_BRANCH_PREFIX, PROTOTYPE_SHOTS_DIR, PROTOTYPE_SNAPSHOT_FILE, canvasEntries, isHtml, isSelfContained, pickPreview, prototypeTicketNumber, prototypeVariantInfo, unlistedCanvasBoards, verdictComment } from './prototypes.js';
import { canvasCatalog } from './canvasCatalog.js';
import { idleCutoff, isIdleCandidate, settlementOf } from './settling.js';
import { isMapShown, mapVisibility } from './visibility.js';
import type { Viewer } from './visibility.js';
import type { MapIssueFacts, SettleChoices } from './settling.js';
import { TICKET_TYPES } from './types.js';
import type { MapSettlement, OutsideTicket, Prototype, PublicMap, PrototypeVariant, Ticket, TicketType, WayfinderMap } from './types.js';

const run = promisify(execFile);

const ghEnv: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
delete ghEnv.GH_FORCE_TTY;

/** GitHub CLI can still decorate piped output when launched from a terminal app. */
export function plainGhOutput(output: string): string {
  // ANSI escape sequences intentionally start with the ESC control character.
  // eslint-disable-next-line no-control-regex
  return output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '');
}

function ghTextOutput(output: unknown): string {
  return Buffer.isBuffer(output) ? output.toString('utf8') : typeof output === 'string' ? output : '';
}

/** Shown in place of GitHub's own rate-limit text, which is a wall of request IDs and terms-of-service links. */
export const RATE_LIMIT_WARNING = "Wayfinder hit GitHub's rate limit. Try again in a few minutes.";

/** A failed gh call, put in words a person can act on. */
export function ghProblem(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /rate limit/i.test(message) ? RATE_LIMIT_WARNING : message;
}

/** `#3`, `#3 and #14`, `#3, #14 and #35`. */
function numberList(numbers: readonly number[]): string {
  const tags = numbers.map((number) => `#${String(number)}`);
  return tags.length < 2 ? tags.join('') : `${tags.slice(0, -1).join(', ')} and ${tags[tags.length - 1]!}`;
}

/** One line for every map whose sub-issues GitHub didn't return, instead of one line each. */
export function fallbackWarning(mapNumbers: readonly number[], rateLimited: boolean): string {
  const why = rateLimited ? "Wayfinder hit GitHub's rate limit" : "GitHub didn't return sub-issues";
  const maps = mapNumbers.length === 1
    ? `map ${numberList(mapNumbers)} is showing the tickets listed in its description`
    : `maps ${numberList(mapNumbers)} are showing the tickets listed in their descriptions`;
  return `${why}, so ${maps}. Sub-issues not listed there won't show until the next sync.`;
}

/** Names the body-listed tickets GitHub did not return as sub-issues. */
export function unattachedTicketsWarning(mapNumber: number, ticketNumbers: readonly number[]): string {
  const singular = ticketNumbers.length === 1;
  const verb = singular ? "isn't" : "aren't";
  const noun = singular ? 'a sub-issue' : 'sub-issues';
  return `${numberList(ticketNumbers)} ${singular ? 'is' : 'are'} listed on map #${String(mapNumber)} but ${verb} attached as ${noun}.`;
}

export class GhError extends Error {
  constructor(
    message: string,
    readonly args: string[],
  ) {
    super(message);
    this.name = 'GhError';
  }
}

/** `gh api` reports HTTP 304 on stderr and exits 1, even though the request succeeded. */
export function gh304Output(error: unknown): Buffer | null {
  if (typeof error !== 'object' || error === null) return null;
  const value = error as { message?: unknown; stdout?: unknown; stderr?: unknown };
  const combined = [value.message, value.stdout, value.stderr].map(ghTextOutput).join('\n');
  if (!/HTTP 304\b/i.test(combined)) return null;
  if (Buffer.isBuffer(value.stdout)) return value.stdout;
  return Buffer.from(ghTextOutput(value.stdout), 'utf8');
}

/** Run `gh` and return stdout. Throws GhError with gh's own stderr, which is usually the useful part. */
export async function gh(args: string[]): Promise<string> {
  return plainGhOutput((await ghBytes(args)).toString('utf8'));
}

/** `gh` stdout as raw bytes, for files that may not be text. */
export async function ghBytes(args: string[]): Promise<Buffer> {
  try {
    const { stdout } = await run('gh', args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: 'buffer', env: ghEnv });
    return stdout;
  } catch (error) {
    const notModified = gh304Output(error);
    if (notModified !== null) return notModified;
    const stderr = (error as { stderr?: unknown }).stderr;
    const text = Buffer.isBuffer(stderr) ? stderr.toString('utf8') : typeof stderr === 'string' ? stderr : '';
    const reason = text.trim() || (error as Error).message;
    throw new GhError(reason, args);
  }
}

/**
 * `gh api -i` stdout, even when gh exits non-zero. gh prints a `304 Not Modified` and
 * then exits 1, so a conditional request's answer is only in stdout.
 */
export async function ghIncludingHeaders(args: string[]): Promise<string> {
  try {
    const { stdout } = await run('gh', args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: ghEnv });
    return plainGhOutput(ghTextOutput(stdout));
  } catch (error) {
    const stdout = ghTextOutput((error as { stdout?: unknown }).stdout);
    if (stdout.startsWith('HTTP/')) return plainGhOutput(stdout);
    const stderr = (error as { stderr?: unknown }).stderr;
    throw new GhError((typeof stderr === 'string' ? stderr.trim() : '') || (error as Error).message, args);
  }
}

/** Post a comment on an issue. The body goes through stdin: a long comment overflows Windows' command line. */
export async function postIssueComment(repo: string, number: number, body: string): Promise<{ url: string }> {
  const args = ['api', '--method', 'POST', `repos/${repo}/issues/${String(number)}/comments`, '--input', '-'];
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile('gh', args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: ghEnv }, (error, out, err) => {
      if (error) reject(new GhError(ghTextOutput(err).trim() || error.message, args));
      else resolve(plainGhOutput(ghTextOutput(out)));
    });
    child.stdin?.end(JSON.stringify({ body }));
  });
  const posted = JSON.parse(stdout) as { html_url?: unknown };
  return { url: typeof posted.html_url === 'string' ? posted.html_url : `https://github.com/${repo}/issues/${String(number)}` };
}

async function ghJson<T>(args: string[]): Promise<T> {
  return JSON.parse(await gh(args)) as T;
}

/** The repo `gh` would act on in `cwd`, as `owner/name`. */
export async function currentRepo(cwd: string): Promise<string> {
  const { stdout } = await run('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], {
    cwd,
    windowsHide: true,
    env: ghEnv,
  });
  return plainGhOutput(stdout).trim();
}

/** `gh issue list` reports OPEN/CLOSED, `gh api` reports open/closed. Accept both. */
export function isOpenState(state: string): boolean {
  return state.toLowerCase() !== 'closed';
}

interface RawIssue {
  node_id?: string;
  /** Filled only by the native sub-issues endpoint when it omits parent_issue_url. */
  nativeParentNumber?: number;
  number: number;
  title: string;
  html_url?: string;
  url?: string;
  body?: string | null;
  state: string;
  updated_at?: string | null;
  closed_at?: string | null;
  assignee?: { login?: string } | null;
  assignees?: Array<{ login?: string }> | null;
  labels?: Array<string | { name?: string }> | null;
  user?: { login?: string } | null;
  issue_dependencies_summary?: { blocked_by?: number; total_blocking?: number } | null;
  sub_issues_summary?: { total?: number; completed?: number } | null;
  /** Present when the issue is really a pull request. */
  pull_request?: unknown;
  /** Set when the issue is a sub-issue, e.g. of a map. */
  parent_issue_url?: string | null;
}

function labelNames(raw: RawIssue): string[] {
  return (raw.labels ?? [])
    .map((label) => (typeof label === 'string' ? label : (label.name ?? '')))
    .filter((name) => name.length > 0);
}

/** `gh api --paginate --slurp` returns one array for each response page. */
export function flattenIssuePages<T extends { number: number; pull_request?: unknown }>(pages: readonly (readonly T[])[]): T[] {
  return pages.flatMap((page) => page.filter((issue) => issue.pull_request === undefined || issue.pull_request === null));
}

function ticketType(labels: string[], prefix: string): TicketType | null {
  for (const label of labels) {
    if (!label.startsWith(prefix)) continue;
    const rest = label.slice(prefix.length);
    const match = TICKET_TYPES.find((type) => type === rest);
    if (match) return match;
  }
  return null;
}

function issueUrl(raw: { number: number; html_url?: string; url?: string }, repo: string): string {
  return raw.html_url ?? raw.url ?? `https://github.com/${repo}/issues/${raw.number}`;
}

export interface OutsideLinks {
  /** Tickets on the map it blocks. */
  blocks?: number[];
  /** Tickets on the map it waits on. */
  waitsOn?: number[];
  /** Its own blockers, with their open state already settled. */
  blockers?: Array<{ number: number; open: boolean }>;
  typePrefix?: string;
}

export function toOutsideTicket(raw: RawIssue, repo: string, links: OutsideLinks = {}): OutsideTicket {
  const pullRequest = raw.pull_request !== undefined && raw.pull_request !== null;
  const open = isOpenState(raw.state);
  const labels = labelNames(raw);
  const assignee = raw.assignee?.login ?? raw.assignees?.[0]?.login ?? (pullRequest ? raw.user?.login : undefined) ?? null;
  const blockers = links.blockers ?? [];
  const openBlockers = blockers.filter((blocker) => blocker.open).map((blocker) => blocker.number);
  return {
    number: raw.number,
    title: raw.title,
    url: raw.html_url ?? `https://github.com/${repo}/${pullRequest ? 'pull' : 'issues'}/${raw.number}`,
    body: raw.body ?? '',
    type: ticketType(labels, links.typePrefix ?? 'wayfinder:'),
    labels,
    open,
    assignee,
    blockedBy: blockers.map((blocker) => blocker.number),
    openBlockers,
    state: ticketStateOf(open, openBlockers, assignee),
    updatedAt: raw.updated_at ?? null,
    pullRequest,
    blocks: links.blocks ?? [],
    waitsOn: links.waitsOn ?? [],
  };
}

export interface FetchOptions {
  repo: string;
  /** Label that marks a map issue. */
  mapLabel: string;
  /** Prefix in front of a ticket's type label, e.g. `wayfinder:`. */
  typePrefix: string;
  /** Cap on parallel `gh` calls, so a big map does not open 60 processes at once. */
  concurrency?: number;
}

/** Run `tasks` with at most `limit` in flight, preserving input order in the result. */
async function pool<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await task(item);
    }
  });
  await Promise.all(workers);
  return results;
}

export interface GhApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** Parse the single HTTP response printed by `gh api --include`. */
export function parseGhApiResponse(output: string): GhApiResponse {
  const separator = /\r?\n\r?\n/.exec(output);
  if (separator === null) throw new Error('GitHub CLI did not include HTTP response headers.');
  const headerText = output.slice(0, separator.index);
  const [statusLine = '', ...headerLines] = headerText.split(/\r?\n/);
  const status = /^HTTP\/\S+\s+(\d{3})(?:\s|$)/i.exec(statusLine)?.[1];
  if (status === undefined) throw new Error('GitHub CLI returned an unrecognized HTTP status line.');

  const headers: Record<string, string> = {};
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return {
    status: Number(status),
    headers,
    body: output.slice(separator.index + separator[0].length),
  };
}

type GhApiRunner = (args: string[]) => Promise<string>;

function hasNextPage(link: string | undefined): boolean {
  return link !== undefined && /;\s*rel="?next"?(?:,|\s|$)/i.test(link);
}

function subIssuesArgs(repo: string, mapNumber: number, page: number, etag?: string): string[] {
  const args = ['api', '--include', '-X', 'GET'];
  if (etag !== undefined) args.push('-H', `If-None-Match: ${etag}`);
  args.push('-F', 'per_page=100', '-F', `page=${String(page)}`, `repos/${repo}/issues/${String(mapNumber)}/sub_issues`);
  return args;
}

/** Keeps ETags for every sub-issue page so unchanged map polls receive free 304 responses. */
export class SubIssueWatcher {
  private readonly etags = new Map<string, Map<number, Map<number, string | null>>>();
  private readonly bodyIssueEtags = new Map<string, Map<number, Map<number, string | null>>>();

  constructor(private readonly runGh: GhApiRunner = ghIncludingHeaders) {}

  async fetch(repo: string, mapNumber: number): Promise<RawIssue[]> {
    const issues: RawIssue[] = [];
    const pageEtags = new Map<number, string | null>();
    let page = 1;

    for (;;) {
      const args = subIssuesArgs(repo, mapNumber, page);
      const response = parseGhApiResponse(await this.runGh(args));
      if (response.status !== 200) {
        throw new GhError(response.body.trim() || `GitHub returned HTTP ${String(response.status)} for map #${String(mapNumber)} sub-issues.`, args);
      }
      const pageIssues = JSON.parse(response.body) as RawIssue[];
      if (!Array.isArray(pageIssues)) throw new Error(`GitHub returned an invalid sub-issue list for map #${String(mapNumber)}.`);
      issues.push(...pageIssues);
      pageEtags.set(page, response.headers.etag ?? null);

      if (hasNextPage(response.headers.link) || pageIssues.length === 100) {
        page += 1;
        continue;
      }
      break;
    }

    const repoEtags = this.etags.get(repo) ?? new Map<number, Map<number, string | null>>();
    repoEtags.set(mapNumber, pageEtags);
    this.etags.set(repo, repoEtags);
    return issues;
  }

  resetBodyIssues(repo: string, mapNumber: number): void {
    const maps = this.bodyIssueEtags.get(repo) ?? new Map<number, Map<number, string | null>>();
    maps.set(mapNumber, new Map());
    this.bodyIssueEtags.set(repo, maps);
  }

  async fetchBodyIssue(repo: string, mapNumber: number, issueNumber: number): Promise<RawIssue | null> {
    const args = ['api', '--include', `repos/${repo}/issues/${String(issueNumber)}`];
    try {
      const response = parseGhApiResponse(await this.runGh(args));
      this.recordBodyIssueEtag(repo, mapNumber, issueNumber, response.headers.etag ?? null);
      if (response.status !== 200) return null;
      return JSON.parse(response.body) as RawIssue;
    } catch {
      this.recordBodyIssueEtag(repo, mapNumber, issueNumber, null);
      return null;
    }
  }

  clear(repo: string, mapNumber: number): void {
    this.etags.get(repo)?.delete(mapNumber);
    this.bodyIssueEtags.get(repo)?.delete(mapNumber);
  }

  retainMaps(repo: string, mapNumbers: readonly number[]): void {
    const included = new Set(mapNumbers);
    for (const maps of [this.etags.get(repo), this.bodyIssueEtags.get(repo)]) {
      if (maps === undefined) continue;
      for (const mapNumber of maps.keys()) {
        if (!included.has(mapNumber)) maps.delete(mapNumber);
      }
    }
  }

  async hasChanged(repo: string, mapNumbers: readonly number[]): Promise<boolean> {
    const results = await pool(mapNumbers, 6, async (mapNumber) => {
      const pageEtags = this.etags.get(repo)?.get(mapNumber);
      if (pageEtags === undefined || pageEtags.size === 0) return true;

      for (const [page, etag] of pageEtags) {
        if (etag === null) return true;
        const response = parseGhApiResponse(await this.runGh(subIssuesArgs(repo, mapNumber, page, etag)));
        if (response.status !== 304) return true;
        if (response.headers.etag !== undefined) pageEtags.set(page, response.headers.etag);
      }
      for (const [issueNumber, etag] of this.bodyIssueEtags.get(repo)?.get(mapNumber) ?? []) {
        if (etag === null) continue;
        const response = parseGhApiResponse(await this.runGh([
          'api',
          '--include',
          '-H',
          `If-None-Match: ${etag}`,
          `repos/${repo}/issues/${String(issueNumber)}`,
        ]));
        if (response.status !== 304) return true;
        if (response.headers.etag !== undefined) this.recordBodyIssueEtag(repo, mapNumber, issueNumber, response.headers.etag);
      }
      return false;
    });
    return results.some(Boolean);
  }

  private recordBodyIssueEtag(repo: string, mapNumber: number, issueNumber: number, etag: string | null): void {
    const maps = this.bodyIssueEtags.get(repo) ?? new Map<number, Map<number, string | null>>();
    const issues = maps.get(mapNumber) ?? new Map<number, string | null>();
    issues.set(issueNumber, etag);
    maps.set(mapNumber, issues);
    this.bodyIssueEtags.set(repo, maps);
  }
}

const subIssueWatcher = new SubIssueWatcher();

/** Whether any cached map's sub-issue list changed since its last full read. */
export function haveMapTicketsChanged(repo: string, mapNumbers: readonly number[]): Promise<boolean> {
  return subIssueWatcher.hasChanged(repo, mapNumbers);
}

async function fetchIssue(repo: string, number: number): Promise<RawIssue | null> {
  try {
    return await ghJson<RawIssue>(['api', `repos/${repo}/issues/${number}`]);
  } catch {
    return null;
  }
}

/**
 * Blockers for one ticket: GitHub's native dependencies, or the body line when unsupported.
 * Asked for unconditionally, because the summary counts only OPEN blockers and a closed
 * one still draws the edge that shows how the map was sequenced.
 */
async function fetchBlockers(repo: string, raw: RawIssue): Promise<Blocker[]> {
  try {
    const blockers = await ghJson<RawIssue[]>(['api', `repos/${repo}/issues/${raw.number}/dependencies/blocked_by`]);
    return blockers.map((blocker) => ({ number: blocker.number, open: isOpenState(blocker.state), raw: blocker }));
  } catch (error) {
    if (!dependenciesUnsupported(error)) throw error;
    // Dependencies unavailable on this repo. Fall through to the body line.
  }
  // The body line names numbers only, so the state comes from the map's own tickets.
  return parseBlockedByLine(raw.body ?? '').map((number) => ({ number, open: null }));
}

/** Only an unsupported endpoint permits the legacy body fallback. Failed reads remain failed. */
function dependenciesUnsupported(error: unknown): boolean {
  return error instanceof GhError && /\bHTTP (?:404|410)\b/.test(error.message);
}


interface Blocker {
  number: number;
  /** null when the source did not say, e.g. a `Blocked by:` line. */
  open: boolean | null;
  /** The blocker itself, when the source returned it. */
  raw?: RawIssue;
}

/** Read a single ticket directly from GitHub as a Ticket. */
export async function fetchTicket(repo: string, number: number, typePrefix = 'wayfinder:'): Promise<Ticket | null> {
  return (await fetchTicketWithParent(repo, number, typePrefix))?.ticket ?? null;
}

/** The same, with the issue it is a sub-issue of, so a caller can find its map without reading every map. */
export async function fetchTicketWithParent(
  repo: string,
  number: number,
  typePrefix = 'wayfinder:',
): Promise<{ ticket: Ticket; parent: number | null } | null> {
  const raw = await fetchIssue(repo, number);
  if (raw === null) return null;
  const parent = nativeParentNumber(repo, raw);
  const labels = labelNames(raw);
  const open = isOpenState(raw.state);
  const assignee = raw.assignee?.login ?? raw.assignees?.[0]?.login ?? null;
  const blockers = await fetchBlockers(repo, raw);
  const blockedBy = blockers.map((blocker) => blocker.number);
  const openBlockers = blockers
    .filter((blocker) => blocker.open ?? true)
    .map((blocker) => blocker.number);
  const ticket: Ticket = {
    ...(raw.node_id ? { nodeId: raw.node_id } : {}),
    ...(raw.node_id && parent !== null ? { parentIssueNumber: parent } : {}),
    number: raw.number,
    title: raw.title,
    url: issueUrl(raw, repo),
    body: raw.body ?? '',
    type: ticketType(labels, typePrefix),
    labels,
    open,
    assignee,
    blockedBy,
    openBlockers,
    state: ticketStateOf(open, openBlockers, assignee),
    updatedAt: raw.updated_at ?? null,
  };
  return { ticket, parent };
}

function nativeParentNumber(repo: string, issue: RawIssue): number | null {
  if (issue.parent_issue_url) {
    try {
      const path = new URL(issue.parent_issue_url).pathname;
      const match = /^\/repos\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/.exec(path);
      const number = Number(match?.[2]);
      return match?.[1]?.toLowerCase() === repo.toLowerCase() && Number.isSafeInteger(number) ? number : null;
    } catch { return null; }
  }
  return issue.nativeParentNumber ?? null;
}

interface Fallbacks {
  maps: number[];
  rateLimited: boolean;
  unattachedTickets: Array<{ mapNumber: number; ticketNumbers: number[] }>;
  foreignTickets: Map<number, Set<number>>;
}

/** Missing ownership supports legacy body lists; unreadable ownership never proves completion. */
function bodyTicketScope(repo: string, mapNumber: number, issue: RawIssue): 'eligible' | 'foreign' | 'unknown' {
  if (!issue.parent_issue_url) return 'eligible';
  try {
    const path = new URL(issue.parent_issue_url).pathname.toLowerCase();
    if (!/^\/repos\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/.test(path)) return 'unknown';
    return path === `/repos/${repo}/issues/${String(mapNumber)}`.toLowerCase() ? 'eligible' : 'foreign';
  } catch {
    return 'unknown';
  }
}

async function fetchChildren(repo: string, map: { number: number; body?: string | null }, fallbacks: Fallbacks): Promise<RawIssue[]> {
  const numbers = parseChildNumbers(map.body ?? '', repo).filter((number) => number !== map.number);
  const eligibleBodyIssues = (fetched: readonly (RawIssue | null)[]): RawIssue[] => {
    fallbacks.foreignTickets.set(map.number, new Set(fetched
      .filter((issue): issue is RawIssue => issue !== null && bodyTicketScope(repo, map.number, issue) === 'foreign')
      .map((issue) => issue.number)));
    return fetched.filter((issue): issue is RawIssue => issue !== null && bodyTicketScope(repo, map.number, issue) === 'eligible');
  };
  let subIssues: RawIssue[];
  subIssueWatcher.resetBodyIssues(repo, map.number);
  try {
    subIssues = (await subIssueWatcher.fetch(repo, map.number)).map(issue => ({ ...issue, nativeParentNumber: map.number }));
  } catch (error) {
    subIssueWatcher.clear(repo, map.number);
    if (numbers.length > 0) {
      fallbacks.maps.push(map.number);
      if (ghProblem(error) === RATE_LIMIT_WARNING) fallbacks.rateLimited = true;
    }
    const fetched = await pool(numbers, 8, (number) => subIssueWatcher.fetchBodyIssue(repo, map.number, number));
    return eligibleBodyIssues(fetched);
  }

  const attached = new Set(subIssues.map((issue) => issue.number));
  const unattachedNumbers = numbers.filter((number) => !attached.has(number));
  const fetched = await pool(unattachedNumbers, 8, (number) => subIssueWatcher.fetchBodyIssue(repo, map.number, number));
  const eligible = eligibleBodyIssues(fetched);
  const foreign = fallbacks.foreignTickets.get(map.number) ?? new Set<number>();
  const unattached = unattachedNumbers.filter((number) => !foreign.has(number));
  if (unattached.length > 0) {
    fallbacks.unattachedTickets.push({ mapNumber: map.number, ticketNumbers: unattached });
  }
  return [...subIssues, ...eligible];
}

export interface FetchResult {
  maps: WayfinderMap[];
  /** Maps from other people left out for the viewer. */
  hiddenMaps?: number;
  /** Other people's public maps, for the Public maps list. */
  publicMaps?: PublicMap[];
  /** What each finished check was based on, for `haveFinishedMapsChanged`. */
  finishedWatch?: Record<number, FinishedWatch>;
  warnings: string[];
}

/** The map issue as `gh issue list` returns it. */
interface MapIssue {
  nodeId?: string;
  number: number;
  title: string;
  url?: string;
  body?: string | null;
  state: string;
  updatedAt?: string | null;
  closedAt?: string | null;
  author?: string | null;
  progress?: PublicMap['progress'];
}

export interface MapListOptions extends FetchOptions {
  /** Hand-made settle choices for this repository. */
  choices?: SettleChoices;
  /** Settled maps to read in full anyway, because someone opened them. */
  expand?: readonly number[];
  /** Tickets each map had when last read, so the idle rule can see them without reading the map again. */
  knownTickets?: ReadonlyMap<number, readonly number[]>;
  now?: Date;
  /** Who is looking. Their own maps and the public maps they follow are listed; the rest are counted, not read. Omit to list every map. */
  viewer?: Viewer | null;
}

/** GitHub search stops at 1000 results. Past that Wayfinder can't tell what went quiet, so nothing settles as idle. */
const SEARCH_CAP = 1000;

const RECENT_QUERY = `query($q: String!, $endCursor: String) {
  search(query: $q, type: ISSUE, first: 100, after: $endCursor) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on Issue { number parent { number } } }
  }
}`;

/**
 * Issues in `repo` updated since `since`, and the issues they are sub-issues of, or null when there
 * are too many to tell. One paginated GraphQL search.
 */
async function recentlyUpdated(repo: string, since: Date): Promise<Set<number> | null> {
  const output = await gh([
    'api',
    'graphql',
    '--paginate',
    '-f',
    `query=${RECENT_QUERY}`,
    '-f',
    `q=repo:${repo} is:issue updated:>=${since.toISOString().slice(0, 10)}`,
    '--jq',
    '"count \\(.data.search.issueCount)", (.data.search.nodes[] | "\\(.number) \\(.parent.number // 0)")',
  ]);
  const numbers = new Set<number>();
  for (const line of output.split(/\r?\n/)) {
    const [first = '', second = ''] = line.trim().split(' ');
    if (first === 'count') {
      if (Number(second) > SEARCH_CAP) return null;
      continue;
    }
    for (const number of [Number(first), Number(second)]) if (Number.isSafeInteger(number) && number > 0) numbers.add(number);
  }
  return numbers;
}

/** Every issue in `repo` carrying the map label, with the summary and body the finished rule reads. */
async function listMapIssues(repo: string, mapLabel: string): Promise<MapIssue[]> {
  const mapIssuePages = await ghJson<RawIssue[][]>([
    'api',
    '--paginate',
    '--slurp',
    `repos/${repo}/issues?state=all&labels=${encodeURIComponent(mapLabel)}&per_page=100`,
  ]);
  return flattenIssuePages(mapIssuePages).map((issue): MapIssue => ({
    ...(issue.node_id ? { nodeId: issue.node_id } : {}),
    number: issue.number,
    title: issue.title,
    url: issueUrl(issue, repo),
    body: issue.body ?? '',
    state: issue.state,
    updatedAt: issue.updated_at ?? null,
    closedAt: issue.closed_at ?? null,
    author: issue.user?.login ?? null,
    progress: { completed: issue.sub_issues_summary?.completed ?? 0, total: issue.sub_issues_summary?.total ?? 0 },
  }));
}

/**
 * What a map's finished check was based on, so a later poll can tell whether it still holds. Kept for
 * every map whose summary says finished and every map found finished, and taken from the map list before
 * the tickets are read: anything that changes after that shows on the next poll.
 */
export interface FinishedWatch {
  /** The map's state, ticket counts and body as the list showed them. */
  basis: string;
  /** Tickets the body lists without attaching them, and whether each was open (null when it couldn't be read). Neither the sub-issues nor the summary show them. */
  unattached: Record<number, boolean | null>;
  /** When a read failed or a listed ticket couldn't be read: look again from this time (ms), whatever the list says. */
  retryAt: number | null;
}

/** How long a failed finished check waits before it is tried again. */
const FINISHED_RETRY_MS = 2 * 60_000;

function listBasis(issue: MapIssue): string {
  const { total, completed } = issue.progress ?? { total: 0, completed: 0 };
  return createHash('sha1').update(JSON.stringify([issue.state, total, completed, issue.body ?? ''])).digest('hex');
}

/** The tickets a map's body lists, apart from itself. */
function listedTickets(repo: string, issue: MapIssue): number[] {
  return parseChildNumbers(issue.body ?? '', repo).filter((number) => number !== issue.number);
}

/** Exclude even archived and hidden maps, including their legacy body lists, without loading ticket details. */
export async function mapIssueNumbers(repo: string, mapLabel: string): Promise<Set<number>> {
  const maps = await listMapIssues(repo, mapLabel);
  return new Set(maps.flatMap(map => [map.number, ...listedTickets(repo, map)]));
}

/** GitHub's summary of the map's sub-issues says there is at least one and every one is closed, whether completed or not planned. */
function summaryFinished(issue: MapIssue): boolean {
  const { total, completed } = issue.progress ?? { total: 0, completed: 0 };
  return total > 0 && completed === total;
}

/** No sub-issue is open, so an edit to the body alone can finish the map: only the tickets it lists decide. */
function onlyBodyCanOpen(issue: MapIssue): boolean {
  const { total, completed } = issue.progress ?? { total: 0, completed: 0 };
  return completed === total;
}

type FinishedState = 'finished' | 'active' | 'unknown';

/**
 * Finished means the map shows a ticket and every ticket it shows is done. `unknown` when a ticket the
 * body lists couldn't be read, since it may be open; an open ticket that was read settles it as active.
 */
function finishedState(tickets: readonly { number: number; open: boolean }[], listed: readonly number[]): FinishedState {
  if (tickets.some((ticket) => ticket.open)) return 'active';
  const read = new Set(tickets.map((ticket) => ticket.number));
  if (!listed.every((number) => read.has(number))) return 'unknown';
  return tickets.length === 0 ? 'active' : 'finished';
}

/**
 * Whether a map whose summary says finished is, from its sub-issues and any tickets its body lists
 * without attaching them, which the app shows and the summary doesn't count. Reads no blockers. Throws
 * when the sub-issues can't be read.
 */
async function checkFinished(repo: string, issue: MapIssue): Promise<{ state: FinishedState; unattached: Record<number, boolean | null> }> {
  const listed = listedTickets(repo, issue);
  const subIssues = await subIssueWatcher.fetch(repo, issue.number);
  const attached = new Set(subIssues.map((subIssue) => subIssue.number));
  const loose = listed.filter((number) => !attached.has(number));
  const fetched = await pool(loose, 8, (number) => fetchIssue(repo, number));
  const foreign = new Set(fetched.filter((raw): raw is RawIssue => raw !== null && bodyTicketScope(repo, issue.number, raw) === 'foreign').map((raw) => raw.number));
  const extra = fetched.filter((raw): raw is RawIssue => raw !== null && bodyTicketScope(repo, issue.number, raw) === 'eligible');
  const read = [...subIssues, ...extra].map((raw) => ({ number: raw.number, open: isOpenState(raw.state) }));
  const extraByNumber = new Map(extra.map((raw) => [raw.number, raw]));
  const unattached = Object.fromEntries(loose.filter((number) => !foreign.has(number)).map((number) => {
    const raw = extraByNumber.get(number);
    return [number, raw === undefined ? null : isOpenState(raw.state)];
  }));
  return { state: finishedState(read, listed.filter((number) => !foreign.has(number))), unattached };
}

/**
 * Whether anything a finished check was based on has changed: one read of the map list, plus the
 * tickets the sub-issues don't show. Reads nothing when nothing is watched.
 */
export async function haveFinishedMapsChanged(
  options: { repo: string; mapLabel: string },
  watch: Readonly<Record<number, FinishedWatch>>,
  now: Date,
): Promise<boolean> {
  const numbers = Object.keys(watch).map(Number);
  if (numbers.length === 0) return false;
  if (numbers.some((number) => (watch[number]?.retryAt ?? Infinity) <= now.getTime())) return true;
  const listed = new Map((await listMapIssues(options.repo, options.mapLabel)).map((issue) => [issue.number, issue]));
  for (const number of numbers) {
    const issue = listed.get(number);
    if (issue === undefined || listBasis(issue) !== watch[number]?.basis) return true;
  }
  // A ticket that couldn't be read isn't asked about again here: its retry time covers it.
  const unattached = numbers
    .flatMap((number) => Object.entries(watch[number]?.unattached ?? {}).map(([ticket, open]) => ({ ticket: Number(ticket), open })))
    .filter((entry) => entry.open !== null);
  const current = await pool(unattached, 6, ({ ticket }) => fetchIssue(options.repo, ticket));
  return unattached.some(({ open }, index) => {
    const raw = current[index];
    return raw === null || raw === undefined || isOpenState(raw.state) !== open;
  });
}

/**
 * Read every wayfinder map in `repo`. Active maps come with their tickets, states and blocker edges;
 * archived ones (see `settlementOf`) come as their issue alone, until someone opens them.
 */
export async function fetchMaps(options: MapListOptions): Promise<FetchResult> {
  const { repo, mapLabel } = options;
  const now = options.now ?? new Date();
  const choices = options.choices ?? {};
  const expand = new Set(options.expand ?? []);
  const warnings: string[] = [];
  const fallbacks: Fallbacks = { maps: [], rateLimited: false, unattachedTickets: [], foreignTickets: new Map() };

  const labeled = await listMapIssues(repo, mapLabel);

  if (labeled.length === 0) {
    warnings.push(`No maps in ${repo} yet. Wayfinder looks for issues labeled ${mapLabel}.`);
  }
  // Hidden maps are dropped before anything else is read, so other people's maps cost no calls.
  const viewer = options.viewer ?? null;
  const mapIssues =
    viewer === null
      ? labeled
      : labeled.filter((issue) => isMapShown({ number: issue.number, author: issue.author ?? null, visibility: mapVisibility(issue.body ?? '') }, viewer));
  subIssueWatcher.retainMaps(repo, mapIssues.map((map) => map.number));

  // A hand-made choice settles the question, so only maps without one are checked.
  const finished = new Set<number>();
  const watch: Record<number, FinishedWatch> = {};
  const retryAt = now.getTime() + FINISHED_RETRY_MS;
  const mayFinish = (issue: MapIssue): boolean => isOpenState(issue.state) && choices[issue.number] === undefined;
  // A map with no attached ticket is read in full below, which reads what its body lists; watch it from the list meanwhile.
  for (const issue of mapIssues) {
    if (mayFinish(issue) && onlyBodyCanOpen(issue) && !summaryFinished(issue) && listedTickets(repo, issue).length === 0) watch[issue.number] = { basis: listBasis(issue), unattached: {}, retryAt: null };
  }
  // A map with no attached ticket is checked too when its body lists some: those tickets can all be done.
  await pool(
    mapIssues.filter((issue) => mayFinish(issue) && (summaryFinished(issue) || (onlyBodyCanOpen(issue) && listedTickets(repo, issue).length > 0))),
    options.concurrency ?? 6,
    async (issue) => {
      try {
        const { state, unattached } = await checkFinished(repo, issue);
        if (state === 'finished') finished.add(issue.number);
        watch[issue.number] = { basis: listBasis(issue), unattached, retryAt: state === 'unknown' ? retryAt : null };
      } catch {
        watch[issue.number] = { basis: listBasis(issue), unattached: {}, retryAt };
      }
    },
  );
  const facts = (issue: MapIssue): MapIssueFacts => ({
    open: isOpenState(issue.state),
    closedAt: issue.closedAt ?? null,
    updatedAt: issue.updatedAt ?? null,
    finished: finished.has(issue.number),
  });
  // Only ask what changed lately when some open map has itself gone quiet. A finished map is archived anyway.
  const quiet = mapIssues.some((issue) => choices[issue.number] === undefined && !finished.has(issue.number) && isIdleCandidate(facts(issue), now));
  let recent: Set<number> | null = new Set();
  if (quiet) {
    try {
      recent = await recentlyUpdated(repo, idleCutoff(now));
    } catch {
      recent = null;
    }
  }
  const ticketsChanged = (issue: MapIssue): boolean => {
    if (recent === null) return true;
    // A sub-issue names the map as its parent; a ticket only listed in the body is matched by number.
    const tickets = [issue.number, ...parseChildNumbers(issue.body ?? '', repo), ...(options.knownTickets?.get(issue.number) ?? [])];
    return tickets.some((number) => recent.has(number));
  };

  const maps = await pool(mapIssues, options.concurrency ?? 6, async (mapIssue): Promise<WayfinderMap> => {
    const issueFacts = facts(mapIssue);
    const settled = settlementOf(issueFacts, choices[mapIssue.number], ticketsChanged(mapIssue), now);
    if (settled !== null && !expand.has(mapIssue.number)) return settledMap(repo, mapIssue, settled);
    const loaded = await loadMap(options, mapIssue, fallbacks);
    // The list can be older than the tickets just read, so a map read in full is judged on those tickets too.
    const canFinish = (settled === null || settled.reason === 'idle') && mayFinish(mapIssue);
    // When the sub-issues couldn't be read the tickets are the body's alone, so all of them done proves nothing.
    const incomplete = fallbacks.maps.includes(mapIssue.number);
    const listed = listedTickets(repo, mapIssue).filter((number) => !fallbacks.foreignTickets.get(mapIssue.number)?.has(number));
    const judged = canFinish ? finishedState(loaded.tickets, listed) : 'active';
    const state = judged === 'finished' && incomplete ? 'unknown' : judged;
    const unattached = fallbacks.unattachedTickets.find((entry) => entry.mapNumber === mapIssue.number)?.ticketNumbers ?? [];
    // Still watched while active when only body-only tickets could hold it there: an edit to the body can finish it.
    if (state === 'active' && !(canFinish && onlyBodyCanOpen(mapIssue) && unattached.length > 0)) return { ...loaded, settled };
    watch[mapIssue.number] = {
      basis: listBasis(mapIssue),
      unattached: Object.fromEntries(unattached.map((number) => [number, loaded.tickets.find((ticket) => ticket.number === number)?.open ?? null])),
      retryAt: state === 'unknown' ? retryAt : null,
    };
    return state === 'finished' ? { ...loaded, settled: { reason: 'finished', since: issueFacts.updatedAt ?? now.toISOString() } } : { ...loaded, settled };
  });

  maps.sort((a, b) => Number(b.open) - Number(a.open) || a.number - b.number);
  return {
    maps,
    hiddenMaps: labeled.length - mapIssues.length,
    publicMaps: viewer === null ? [] : publicMapsOf(repo, labeled, viewer),
    finishedWatch: watch,
    warnings: [...warnings, ...fallbackWarnings(fallbacks)],
  };
}

/** Other people's public maps, newest first. Private maps never make the list, and neither do the viewer's own. */
function publicMapsOf(repo: string, labeled: readonly MapIssue[], viewer: Viewer): PublicMap[] {
  const publicMaps: PublicMap[] = [];
  for (const issue of labeled) {
    const author = issue.author ?? null;
    if (author === null || author.toLowerCase() === viewer.login.toLowerCase() || mapVisibility(issue.body ?? '') !== 'public') continue;
    publicMaps.push({
      number: issue.number,
      title: issue.title,
      url: issueUrl(issue, repo),
      author,
      open: isOpenState(issue.state),
      followed: viewer.follows.includes(issue.number),
      progress: issue.progress ?? { completed: 0, total: 0 },
    });
  }
  return publicMaps.sort((a, b) => b.number - a.number);
}

/** What the maps' ticket reads had to fall back on, in words. */
function fallbackWarnings(fallbacks: Fallbacks): string[] {
  const warnings = fallbacks.maps.length > 0 ? [fallbackWarning(fallbacks.maps.sort((a, b) => a - b), fallbacks.rateLimited)] : [];
  return [
    ...warnings,
    ...fallbacks.unattachedTickets
      .sort((a, b) => a.mapNumber - b.mapNumber)
      .map(({ mapNumber, ticketNumbers }) => unattachedTicketsWarning(mapNumber, ticketNumbers)),
  ];
}

/** Read the tickets of maps that were listed settled, keeping their settlement. */
export async function fetchMapDetails(options: FetchOptions, maps: readonly WayfinderMap[]): Promise<FetchResult> {
  const fallbacks: Fallbacks = { maps: [], rateLimited: false, unattachedTickets: [], foreignTickets: new Map() };
  const loaded = await pool(maps, options.concurrency ?? 6, async (map) => ({
    ...(await loadMap(options, { ...(map.nodeId ? { nodeId: map.nodeId } : {}), number: map.number, title: map.title, url: map.url, body: map.body, state: map.open ? 'open' : 'closed', author: map.author }, fallbacks)),
    settled: map.settled,
  }));
  return { maps: loaded, warnings: fallbackWarnings(fallbacks) };
}

/** A settled map as the list shows it: its issue, without a single ticket read. */
function settledMap(repo: string, mapIssue: MapIssue, settled: MapSettlement): WayfinderMap {
  return {
    ...(mapIssue.nodeId ? { nodeId: mapIssue.nodeId } : {}),
    number: mapIssue.number,
    title: mapIssue.title,
    url: issueUrl(mapIssue, repo),
    body: mapIssue.body ?? '',
    open: isOpenState(mapIssue.state),
    author: mapIssue.author ?? null,
    visibility: mapVisibility(mapIssue.body ?? ''),
    sections: parseMapBody(mapIssue.body ?? ''),
    tickets: [],
    outside: [],
    criticalPath: { tickets: [], remaining: 0 },
    stalled: [],
    pullRequests: [],
    settled,
    ticketsLoaded: false,
  };
}

/** One map with its tickets, states and blocker edges. */
async function loadMap(options: FetchOptions, mapIssue: MapIssue, fallbacks: Fallbacks): Promise<WayfinderMap> {
  const { repo, typePrefix } = options;
  const concurrency = options.concurrency ?? 6;
  const children = await fetchChildren(repo, mapIssue, fallbacks);
  const openByNumber = new Map(children.map((child) => [child.number, isOpenState(child.state)]));

  const blockerLists = await pool(children, concurrency, (child) => fetchBlockers(repo, child));


  const tickets = children.map((child, index): Ticket => {
    const labels = labelNames(child);
    const open = isOpenState(child.state);
    const assignee = child.assignee?.login ?? child.assignees?.[0]?.login ?? null;
    const blockers = blockerLists[index] ?? [];
    const blockedBy = blockers.map((blocker) => blocker.number);
    // Trust what the dependency read said; otherwise ask what we fetched, and assume open
    // if the blocker lives somewhere we cannot see.
    const openBlockers = blockers
      .filter((blocker) => blocker.open ?? openByNumber.get(blocker.number) ?? true)
      .map((blocker) => blocker.number);
    return {
      number: child.number,
      ...(child.node_id ? { nodeId: child.node_id } : {}),
      ...(child.node_id && nativeParentNumber(repo, child) === mapIssue.number ? { parentIssueNumber: mapIssue.number } : {}),
      title: child.title,
      url: issueUrl(child, repo),
      body: child.body ?? '',
      type: ticketType(labels, typePrefix),
      labels,
      open,
      assignee,
      blockedBy,
      openBlockers,
      state: ticketStateOf(open, openBlockers, assignee),
      updatedAt: child.updated_at ?? null,
    };
  });

  return {
    number: mapIssue.number,
    ...(mapIssue.nodeId ? { nodeId: mapIssue.nodeId } : {}),
    title: mapIssue.title,
    url: issueUrl(mapIssue, repo),
    body: mapIssue.body ?? '',
    open: isOpenState(mapIssue.state),
    author: mapIssue.author ?? null,
    visibility: mapVisibility(mapIssue.body ?? ''),
    sections: parseMapBody(mapIssue.body ?? ''),
    tickets,
    outside: [],
    criticalPath: criticalPath(tickets),
    stalled: [],
    pullRequests: [],
    settled: null,
    ticketsLoaded: true,
  };
}

interface RawRef {
  ref: string;
  object?: { sha?: string };
}

/** Leave decisions unmarked if the branch could not be confirmed at the revision read. */
export function reconcilePrototypeRefs(prototypes: readonly Prototype[], refs: readonly RawRef[] | null): Prototype[] {
  const current = refs === null ? null : new Map(refs.map((ref) => [ref.ref, ref.object?.sha]));
  return prototypes.map((prototype) => {
    if (prototype.sha && current?.get(`refs/heads/${prototype.branch}`) === prototype.sha) return prototype;
    return { ...prototype, verdict: null, canvasPages: [] };
  });
}

interface RawCompare {
  files?: Array<{ filename: string }>;
  commits?: Array<{ commit: { committer?: { date?: string } | null } }>;
}

interface RawCommit {
  commit?: { committer?: { date?: string } | null } | null;
  files?: Array<{ filename: string }>;
}

/**
 * What the branch holds. Normally that is its diff against the default branch, but a
 * prototype whose commits have landed on the default branch compares to nothing, so fall
 * back to its tip commit: behind or merged, the branch still holds the prototype.
 */
export function branchFacts(
  compare: { files?: readonly { filename: string }[]; commits?: readonly { commit: { committer?: { date?: string } | null } }[] } | null,
  tip: { commit?: { committer?: { date?: string } | null } | null; files?: readonly { filename: string }[] } | null,
): { updatedAt: string | null; files: string[] } {
  const compared = (compare?.files ?? []).map((file) => file.filename);
  return {
    updatedAt: compare?.commits?.at(-1)?.commit.committer?.date ?? tip?.commit?.committer?.date ?? null,
    files: compared.length > 0 ? compared : (tip?.files ?? []).map((file) => file.filename),
  };
}

interface RawComment {
  body?: string | null;
}

/** Branch names under `prototype/` whose ticket sits on `map`. */
export function mapPrototypeBranches(refs: readonly string[], map: Pick<WayfinderMap, 'tickets'>): string[] {
  const numbers = new Set(map.tickets.map((ticket) => ticket.number));
  return refs
    .map((ref) => ref.replace(/^refs\/heads\//, ''))
    .filter((branch) => {
      const number = prototypeTicketNumber(branch);
      return number !== null && numbers.has(number);
    });
}

/** Newest first; branches GitHub could not date go last. */
export function sortPrototypes(prototypes: Prototype[]): Prototype[] {
  return prototypes.sort(
    (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.ticketNumber - b.ticketNumber,
  );
}

/** Each map paired with the prototype branches belonging to its tickets, maps without any dropped. */
export function branchesByMap(
  refs: readonly string[],
  maps: readonly WayfinderMap[],
): Array<{ map: WayfinderMap; branches: string[] }> {
  return maps
    .map((map) => ({ map, branches: mapPrototypeBranches(refs, map) }))
    .filter((entry) => entry.branches.length > 0);
}

/** Every prototype branch on `map`, with its files, last commit and, for closed tickets, the verdict. */
export async function fetchPrototypes(repo: string, map: WayfinderMap, readFile = fetchBranchFile): Promise<Prototype[]> {
  return fetchMapPrototypes(repo, [map], readFile);
}

/** The same, across every map in the repository, so one read answers the whole repository page. */
export async function fetchAllPrototypes(repo: string, maps: readonly WayfinderMap[], readFile = fetchBranchFile): Promise<Prototype[]> {
  return fetchMapPrototypes(repo, maps, readFile);
}

async function fetchMapPrototypes(repo: string, maps: readonly WayfinderMap[], readFile: typeof fetchBranchFile): Promise<Prototype[]> {
  const refs = await ghJson<RawRef[]>(['api', `repos/${repo}/git/matching-refs/heads/${PROTOTYPE_BRANCH_PREFIX}`]);
  const work = branchesByMap(
    refs.map((ref) => ref.ref),
    maps,
  ).flatMap((entry) => entry.branches.map((branch) => ({ map: entry.map, branch })));
  if (work.length === 0) return [];

  const [base, shots] = await Promise.all([
    gh(['api', `repos/${repo}`, '-q', '.default_branch']).then((name) => name.trim()),
    prototypeShots(repo),
  ]);

  const prototypes = await pool(work, 6, async ({ map, branch }): Promise<Prototype> => {
    const sha = refs.find((ref) => ref.ref === `refs/heads/${branch}`)?.object?.sha;
    const revision = sha ?? branch;
    const ticketNumber = prototypeTicketNumber(branch) ?? 0;
    const ticket = map.tickets.find((candidate) => candidate.number === ticketNumber);
    const [compare, comments] = await Promise.all([
      ghJson<RawCompare>(['api', `repos/${repo}/compare/${base}...${branch}`]).catch(() => null),
      ticket?.open === false
        ? ghJson<RawComment[]>(['api', `repos/${repo}/issues/${String(ticketNumber)}/comments?per_page=100`]).catch(() => [])
        : Promise.resolve([]),
    ]);
    const tip =
      (compare?.files ?? []).length > 0
        ? null
        : await ghJson<RawCommit>(['api', `repos/${repo}/commits/${encodeURIComponent(branch)}`]).catch(() => null);
    const { updatedAt, files } = branchFacts(compare, tip);
    const preview = await previewOf(repo, revision, files, readFile);
    const metadata = await variantsOf(repo, revision, ticketNumber, files, preview, shots, readFile);
    return {
      branch,
      ...(sha ? { sha } : {}),
      ticketNumber,
      mapNumber: map.number,
      url: `https://github.com/${repo}/tree/${branch}`,
      updatedAt,
      files,
      ...preview,
      verdict: verdictComment(comments.map((comment) => comment.body)),
      variants: metadata.variants,
      canvasPages: metadata.pages,
    };
  });

  // A verdict and a branch snapshot are fetched separately. If the branch moved while
  // loading, do not present the old canvas metadata as the current decision.
  const checkedRefs = await ghJson<RawRef[]>(['api', `repos/${repo}/git/matching-refs/heads/${PROTOTYPE_BRANCH_PREFIX}`]).catch(() => null);
  return sortPrototypes(reconcilePrototypeRefs(prototypes, checkedRefs));
}

/** The variant screenshots a repository keeps on its default branch (#81), or none. */
async function prototypeShots(repo: string): Promise<string[]> {
  try {
    const entries = await ghJson<Array<{ name?: string; type?: string }>>(['api', `repos/${repo}/contents/${PROTOTYPE_SHOTS_DIR}`]);
    return entries.filter((entry) => entry.type === 'file' && typeof entry.name === 'string').map((entry) => entry.name as string);
  } catch {
    return [];
  }
}

/** The prototype's variants, named from its design canvas's config when it has one. */
async function variantsOf(
  repo: string,
  branch: string,
  ticketNumber: number,
  files: readonly string[],
  preview: { openable: string[]; preview: string | null },
  shots: readonly string[],
  readFile: typeof fetchBranchFile,
): Promise<{ variants: PrototypeVariant[]; pages: ReturnType<typeof canvasCatalog> }> {
  const configFile = preview.preview !== null && /(?:^|\/)index\.html$/i.test(preview.preview)
    ? preview.preview.replace(/index\.html$/i, 'config.js') : null;
  const configSource = configFile === null ? null : await readFile(repo, branch, configFile).then((bytes) => bytes.toString('utf8'), () => null);
  const canvasDir = configFile === null ? '' : configFile.replace(/config\.js$/, '');
  const pages = [...new Set([...preview.openable, ...files.filter(isHtml)])]
    .filter((file) => canvasDir === '' || file.startsWith(canvasDir));
  return { variants: prototypeVariantInfo(ticketNumber, shots, configSource, canvasDir, pages), pages: configSource === null ? [] : canvasCatalog(configSource) };
}

/** The commit a branch points at now, so a viewer pinned to an older round can move to the newest. */
export async function fetchBranchHead(repo: string, branch: string): Promise<string> {
  const ref = await ghJson<RawRef>(['api', `repos/${repo}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`]);
  const sha = ref.object?.sha;
  if (!sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error(`GitHub did not say which commit ${branch} is on.`);
  return sha;
}

/** One file off the default branch, as raw bytes. */
export async function fetchDefaultBranchFile(repo: string, file: string): Promise<Buffer> {
  const path = file.split('/').map(encodeURIComponent).join('/');
  return ghBytes(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${path}`]);
}

/** What the branch can show running: its standalone HTML files, and the one to lead with. */
async function previewOf(repo: string, branch: string, files: readonly string[], readFile: typeof fetchBranchFile): Promise<{ openable: string[]; preview: string | null; canvases: string[] }> {
  const boards = unlistedCanvasBoards(files);
  const [changed, boardsOnBranch, hasSnapshot] = await Promise.all([
    openableFiles(repo, branch, files, readFile),
    openableFiles(repo, branch, boards, readFile),
    snapshotExists(repo, branch, readFile),
  ]);
  const openable = [...boardsOnBranch, ...changed];
  const candidates = openable.filter((file) => /(?:^|\/)index\.html$/i.test(file));
  const configs = await pool(candidates, 4, async (board) => {
    const config = board.replace(/index\.html$/i, 'config.js');
    return readFile(repo, branch, config).then(() => config, () => null);
  });
  const canvasFiles = configs.filter((file): file is string => file !== null);
  const canvases = canvasEntries(openable, canvasFiles);
  const preferred = `prototypes/${branch.slice(PROTOTYPE_BRANCH_PREFIX.length)}/index.html`;
  return { openable, canvases, preview: pickPreview(hasSnapshot, openable, canvasFiles, preferred) };
}

/** Whether the branch carries a runnable snapshot. Read directly, since the diff may not list it. */
async function snapshotExists(repo: string, branch: string, readFile: typeof fetchBranchFile): Promise<boolean> {
  try {
    return isSelfContained((await readFile(repo, branch, PROTOTYPE_SNAPSHOT_FILE)).toString('utf8'));
  } catch {
    return false;
  }
}

/** Of a branch's HTML files, the ones that stand alone well enough for the page to serve them. */
async function openableFiles(repo: string, branch: string, files: readonly string[], readFile: typeof fetchBranchFile): Promise<string[]> {
  const html = files.filter(isHtml);
  const checked = await pool(html, 4, async (file) => {
    try {
      return isSelfContained((await readFile(repo, branch, file)).toString('utf8'));
    } catch {
      return false;
    }
  });
  return html.filter((_, index) => checked[index] === true);
}

/** One file off a branch, as raw bytes. */
export async function fetchBranchFile(repo: string, branch: string, file: string): Promise<Buffer> {
  const path = file.split('/').map(encodeURIComponent).join('/');
  return ghBytes([
    'api',
    '-H',
    'Accept: application/vnd.github.raw',
    `repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`,
  ]);
}
