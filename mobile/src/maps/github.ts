import {
  assignLayers,
  criticalPath,
  isMapShown,
  mapVisibility,
  parseBlockedByLine,
  parseChildNumbers,
  parseMapBody,
  ticketStateOf,
  TICKET_TYPES,
} from '../shared';
import type { MapSections, Ticket } from '../shared';
import type { UnavailableFollow } from './unreadableFollows';
import { OBJECT_NODE_QUERY, resolveObjectDestination } from '../../../src/objectLookup';
import type { ObjectLink } from '../../../src/objectLinks';
import { isCanvasNotesComment } from '../../../src/canvasNotes';
import { fixedToken, type TokenSource } from '../auth/tokenKeeper';

export type MapRef = { repo: string; number: number };
export type MapViewer = { login: string; follows: readonly MapRef[] };
export type MapSummary = MapRef & {
  title: string;
  body: string;
  url: string;
  author: string | null;
  open: boolean;
  updatedAt: string;
  completed: number;
  total: number;
};
export type MapDetail = MapSummary & {
  sections: MapSections;
  tickets: Ticket[];
  layers: Record<number, number>;
  critical: { tickets: number[]; remaining: number };
  warnings: string[];
};
const OMITTED = ' is unavailable and was omitted.';
const BODY_ONLY =
  'GitHub’s sub-issue endpoint is unavailable. Showing tickets linked in the map body.';
/** Whether GitHub held back some of the map's tickets, so the ones here are not all of them. */
export function missesTickets(map: Pick<MapDetail, 'warnings'>): boolean {
  return map.warnings.some(
    (warning) => warning === BODY_ONLY || warning.endsWith(OMITTED),
  );
}
export type Comment = {
  id: number;
  author: string;
  body: string;
  createdAt: string;
  url: string;
};
export type TicketDetail = {
  ticket: Ticket;
  needs: Ticket[];
  unblocks: Ticket[];
  comments: Comment[];
  warnings: string[];
};
type Issue = {
  number: number;
  title: string;
  body: string;
  html_url: string;
  state: string;
  user: { login: string } | null;
  assignee: { login: string } | null;
  labels: string[];
  updated_at: string;
  pull_request: boolean;
  parent_issue_url: string;
  sub_issues_summary: { total: number; completed: number };
  /** GitHub said outright that this issue has no blockers, open or closed. */
  unblocked: boolean;
};
/** `issue` is there when the read that found the blocker returned it from this repository. */
type Blocker = { number: number; open: boolean; issue?: Issue };
export class GithubError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly rateLimited = false,
  ) {
    super(message);
  }
}
export class GithubNetworkError extends Error {}
export function isGithubAccessDenied(error: unknown): boolean {
  return error instanceof GithubError && ([401, 404, 410].includes(error.status) || (error.status === 403 && !error.rateLimited));
}
export function mapKey(ref: MapRef): string {
  return `${ref.repo.toLowerCase()}#${ref.number}`;
}
export function mayViewMap(
  map: Pick<MapSummary, 'repo' | 'number' | 'author' | 'body'>,
  viewer: MapViewer,
): boolean {
  return isMapShown(
    {
      number: map.number,
      author: map.author,
      visibility: mapVisibility(map.body),
    },
    {
      login: viewer.login,
      follows: viewer.follows
        .filter((ref) => ref.repo.toLowerCase() === map.repo.toLowerCase())
        .map((ref) => ref.number),
    },
  );
}
const object = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('GitHub sent an unreadable response.');
  return value as Record<string, unknown>;
};
const string = (value: unknown): string =>
  typeof value === 'string' ? value : '';
function issue(value: unknown): Issue {
  const raw = object(value);
  if (
    !Number.isSafeInteger(raw.number) ||
    Number(raw.number) < 1 ||
    typeof raw.title !== 'string' ||
    !['open', 'closed'].includes(string(raw.state))
  )
    throw new Error('GitHub sent an unreadable issue.');
  const user =
    raw.user == null ? null : { login: string(object(raw.user).login) };
  const assigned =
    raw.assignee ?? (Array.isArray(raw.assignees) ? raw.assignees[0] : null);
  const summary =
    raw.sub_issues_summary == null ? {} : object(raw.sub_issues_summary);
  return {
    number: Number(raw.number),
    title: raw.title,
    body: string(raw.body),
    html_url: string(raw.html_url),
    state: string(raw.state),
    user,
    assignee:
      assigned == null ? null : { login: string(object(assigned).login) },
    labels: Array.isArray(raw.labels)
      ? raw.labels.map((label: unknown) =>
          typeof label === 'string' ? label : string(object(label).name),
        )
      : [],
    updated_at: string(raw.updated_at),
    pull_request: raw.pull_request != null,
    parent_issue_url: string(raw.parent_issue_url),
    sub_issues_summary: {
      total: Number(summary.total) || 0,
      completed: Number(summary.completed) || 0,
    },
    unblocked: noBlockers(raw.issue_dependencies_summary),
  };
}
/** `blocked_by` counts open blockers only; the map also needs closed ones, so both must be exactly 0. */
function noBlockers(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const counts = value as Record<string, unknown>;
  return counts.total_blocked_by === 0 && counts.blocked_by === 0;
}
function summary(raw: Issue, repo: string): MapSummary {
  return {
    repo,
    number: raw.number,
    title: raw.title,
    body: raw.body,
    url: `https://github.com/${repo}/issues/${raw.number}`,
    author: raw.user?.login ?? null,
    open: raw.state === 'open',
    updatedAt: raw.updated_at,
    completed: raw.sub_issues_summary.completed,
    total: raw.sub_issues_summary.total,
  };
}
function ticket(
  raw: Issue,
  repo: string,
  blockers: readonly { number: number; open: boolean }[],
): Ticket {
  const open = raw.state === 'open';
  const assignee = raw.assignee?.login ?? null;
  const blockedBy = blockers.map((b) => b.number);
  const openBlockers = blockers.filter((b) => b.open).map((b) => b.number);
  return {
    number: raw.number,
    title: raw.title,
    body: raw.body,
    url: `https://github.com/${repo}/${raw.pull_request ? 'pull' : 'issues'}/${raw.number}`,
    open,
    assignee,
    blockedBy,
    openBlockers,
    state: ticketStateOf(open, openBlockers, assignee),
    labels: raw.labels,
    type:
      TICKET_TYPES.find((kind) => raw.labels.includes(`wayfinder:${kind}`)) ??
      null,
    updatedAt: raw.updated_at || null,
  };
}
function repoOf(url: string): string | null {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(
    url,
  );
  return match?.[1] ?? null;
}
export function validRef(value: unknown): value is MapRef {
  if (typeof value !== 'object' || value === null) return false;
  const ref = value as Record<string, unknown>;
  return (
    typeof ref.repo === 'string' &&
    /^[\w.-]+\/[\w.-]+$/.test(ref.repo) &&
    ref.repo.split('/').every((part) => part !== '.' && part !== '..') &&
    Number.isSafeInteger(ref.number) &&
    Number(ref.number) > 0
  );
}
async function pool<T, U>(
  values: readonly T[],
  work: (value: T) => Promise<U>,
): Promise<U[]> {
  const result: U[] = new Array(values.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, values.length) }, async () => {
      while (next < values.length) {
        const index = next++;
        const value = values[index];
        if (value !== undefined) result[index] = await work(value);
      }
    }),
  );
  return result;
}

/** Phone reads GitHub directly and never imports the desktop's Node/gh client. */
export class MobileGithub {
  private readonly tokens: TokenSource;
  constructor(
    token: string | TokenSource,
    private readonly fetcher: typeof fetch = fetch,
    private readonly onRejected?: () => void,
  ) {
    this.tokens = typeof token === 'string' ? fixedToken(token) : token;
  }

  private checking: Promise<boolean | undefined> | undefined;

  // A cancelled caller stops waiting; the shared check or renewal carries on for the others.
  private async waitFor<T>(shared: Promise<T>, signal: AbortSignal) {
    let abort: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(Object.assign(new Error('Request aborted'), { name: 'AbortError' }));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
    try {
      return await Promise.race([shared, cancelled]);
    } finally {
      signal.removeEventListener('abort', abort!);
    }
  }

  // Only the authenticated-user endpoint can confirm that the token is invalid, and only a refused renewal that the
  // session is. Concurrent map and canvas requests share one confirmation.
  private checkSession() {
    if (this.checking) return this.checking;
    this.checking = this.confirmSession().catch(() => undefined).finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  private async confirmSession(): Promise<boolean | undefined> {
    const token = await this.tokens.token();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const reply = await this.fetcher('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-cache' },
        signal: controller.signal,
      });
      if (reply.status !== 401)
        return reply.ok && typeof object(await reply.json()).login === 'string' ? true : undefined;
    } finally {
      clearTimeout(timer);
    }
    const outcome = await this.tokens.renew(token);
    if (outcome === 'refused') this.onRejected?.();
    return outcome === 'unavailable' ? undefined : outcome === 'renewed';
  }

  async prototypeHead(repo: string, branch: string | undefined, signal?: AbortSignal) {
    if (!validRef({ repo, number: 1 })) throw new Error('Invalid repository.');
    const name = branch ?? object(await this.get(`/repos/${repo}`, signal)).default_branch;
    if (typeof name !== 'string' || /[ ~^:?*[\\]/.test(name) ||
      Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) ||
      name.includes('@{') || name.endsWith('.') || name.includes('..') ||
      name.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock'))) throw new Error('Invalid branch.');
    const encoded = name.split('/').map(encodeURIComponent).join('/');
    const ref = object(await this.get(`/repos/${repo}/git/ref/heads/${encoded}`, signal));
    const sha = object(ref.object).sha;
    if (ref.ref !== `refs/heads/${name}` || typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha))
      throw new Error('GitHub returned an invalid prototype revision.');
    return { branch: name, sha };
  }

  githubRead(path: string, signal?: AbortSignal) {
    return this.get(path, signal);
  }

  githubList(path: string, signal?: AbortSignal) {
    return this.list(path, signal);
  }

  /** An issue or comment as GitHub renders it. Its images carry short-lived signed links. */
  async bodyHtml(path: string): Promise<string> {
    return string(object(await this.get(path, undefined, undefined, 'application/vnd.github.html+json')).body_html);
  }

  async postCanvasFeedback(repo: string, ticket: number, message: string) {
    if (!validRef({ repo, number: ticket }) || !isCanvasNotesComment(message)) throw new Error('Invalid feedback.');
    const result = object(await this.get(`/repos/${repo}/issues/${ticket}/comments`, undefined, { body: message }));
    if (typeof result.id !== 'number') throw new Error('GitHub did not confirm the comment.');
  }

  async objectNode(id: string, signal?: AbortSignal): Promise<unknown> {
    const result = object(await this.get('/graphql', signal, { query: OBJECT_NODE_QUERY, variables: { id } }));
    if (Array.isArray(result.errors) && result.errors.length) throw new Error('GitHub could not resolve this destination.');
    return object(result.data).node;
  }

  async unparentedIssue(repo: string, number: number, signal?: AbortSignal): Promise<string | null> {
    if (!validRef({ repo, number })) return null;
    const [owner, name] = repo.split('/');
    const result = object(await this.get('/graphql', signal, {
      query: 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){title parent{number}}}}',
      variables: { owner, name, number },
    }));
    if (Array.isArray(result.errors) && result.errors.length) throw new Error('GitHub could not confirm ticket ownership.');
    const issue = object(object(object(result.data).repository).issue);
    return issue.parent === null && typeof issue.title === 'string' ? issue.title : null;
  }

  async destination(link: ObjectLink, viewer: MapViewer, signal?: AbortSignal) {
    return resolveObjectDestination(link, id => this.objectNode(id, signal), async (map) => mayViewMap(map, viewer));
  }

  async prototypeRefs(repo: string, ticket: number, signal?: AbortSignal): Promise<{ branch: string; sha: string }[]> {
    if (!validRef({ repo, number: ticket })) throw new Error('Invalid prototype ticket.');
    let raw: unknown;
    try { raw = await this.get(`/repos/${repo}/git/matching-refs/heads/prototype/${ticket}`, signal); }
    catch (error) { if (error instanceof GithubError && error.status === 404) return []; throw error; }
    if (!Array.isArray(raw)) throw new Error('GitHub sent an unreadable prototype list.');
    return raw.flatMap(value => {
      const item = object(value);
      const ref = typeof item.ref === 'string' ? item.ref.replace(/^refs\/heads\//, '') : '';
      const sha = object(item.object).sha;
      return new RegExp(`^prototype/${ticket}(?:-|$)`).test(ref) && typeof sha === 'string' && /^[a-f0-9]{40}$/i.test(sha) ? [{ branch: ref, sha }] : [];
    });
  }

  async prototypeTree(repo: string, sha: string, signal?: AbortSignal): Promise<{ path: string; sha: string; size: number }[]> {
    if (!validRef({ repo, number: 1 }) || !/^[a-f0-9]{40}$/i.test(sha)) throw new Error('Invalid prototype revision.');
    const raw = object(await this.get(`/repos/${repo}/git/trees/${sha}?recursive=1`, signal));
    if (raw.truncated !== false || !Array.isArray(raw.tree)) throw new Error('GitHub returned an incomplete prototype.');
    return raw.tree.flatMap(value => {
      const item = object(value);
      return item.type === 'blob' && typeof item.path === 'string' && typeof item.sha === 'string'
        && /^[a-f0-9]{40}$/i.test(item.sha) && typeof item.size === 'number' && Number.isSafeInteger(item.size) && item.size >= 0
        ? [{ path: item.path, sha: item.sha, size: item.size }] : [];
    });
  }

  async prototypeBlob(repo: string, sha: string, signal?: AbortSignal): Promise<string> {
    if (!validRef({ repo, number: 1 }) || !/^[a-f0-9]{40}$/i.test(sha)) throw new Error('Invalid prototype blob.');
    const raw = object(await this.get(`/repos/${repo}/git/blobs/${sha}`, signal));
    if (raw.encoding !== 'base64' || typeof raw.content !== 'string' || Number(raw.size) > 5 * 1024 * 1024) throw new Error('This prototype file cannot be downloaded.');
    return raw.content.replace(/\s/g, '');
  }

  private async get(path: string, signal?: AbortSignal, body?: unknown, accept = 'application/vnd.github+json'): Promise<unknown> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('Invalid GitHub path.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, 20_000);
    try {
      const request = async () => this.fetcher(`https://api.github.com${path}`, {
        ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          Authorization: `Bearer ${await this.waitFor(this.tokens.token(), controller.signal)}`,
          Accept: accept,
          'X-GitHub-Api-Version': '2026-03-10',
        },
        signal: controller.signal,
      });
      let response = await request();
      if (response.status === 401 && this.onRejected && !controller.signal.aborted) {
        const valid = await this.waitFor(this.checkSession(), controller.signal);
        if (valid === true && !controller.signal.aborted && (body === undefined || path === '/graphql')) {
          response = await request();
        }
        if (valid !== false && response.status === 401)
          throw new GithubNetworkError('GitHub could not verify this request. Try again.');
      }
      if (!response.ok) {
        const rateLimited =
          response.status === 429 ||
          (response.status === 403 &&
            (response.headers.get('x-ratelimit-remaining') === '0' ||
              response.headers.has('retry-after')));
        const message =
          response.status === 401
            ? 'Your GitHub sign-in is no longer valid. Sign in again to continue.'
            : response.status === 403 || response.status === 429
              ? rateLimited
                ? 'GitHub’s rate limit was reached. Try again in a few minutes.'
                : 'GitHub did not allow access. Check the account and organization permissions.'
              : response.status === 404
                ? 'This issue or repository is no longer available to your GitHub account.'
                : 'Couldn’t reach GitHub. Try again.';
        throw new GithubError(response.status, message, rateLimited);
      }
      return (await response.json()) as unknown;
    } catch (error) {
      if (error instanceof GithubError) throw error;
      if (signal?.aborted) throw error;
      throw new GithubNetworkError(
        'Couldn’t reach GitHub. Check your connection and try again.',
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  private async list(path: string, signal?: AbortSignal): Promise<unknown[]> {
    const all: unknown[] = [];
    for (let page = 1; ; page++) {
      const value = await this.get(
        `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`,
        signal,
      );
      if (!Array.isArray(value))
        throw new Error('GitHub sent an unreadable list.');
      all.push(...value);
      if (value.length < 100) return all;
    }
  }
  /** Discover only maps their authors have explicitly made public. */
  async publicMaps(
    repo: string,
    login: string,
    signal?: AbortSignal,
  ): Promise<MapSummary[]> {
    if (!validRef({ repo, number: 1 }))
      throw new GithubError(422, 'Look in a repository: owner/repo');
    const values = await this.list(
      `/repos/${repo}/issues?labels=wayfinder%3Amap&state=all`,
      signal,
    );
    return values
      .map(issue)
      .filter(
        (item) =>
          !item.pull_request &&
          item.labels.includes('wayfinder:map') &&
          !!item.user?.login &&
          item.user.login.toLowerCase() !== login.toLowerCase() &&
          mapVisibility(item.body) === 'public',
      )
      .map((item) => summary(item, repo));
  }

  async sharedMap(
    ref: MapRef,
    signal?: AbortSignal,
  ): Promise<MapSummary | null> {
    if (!validRef(ref)) return null;
    const raw = issue(
      await this.get(`/repos/${ref.repo}/issues/${ref.number}`, signal),
    );
    if (raw.pull_request || !raw.labels.includes('wayfinder:map')) return null;
    return summary(raw, ref.repo);
  }
  async assertMapAccess(
    ref: MapRef,
    viewer: MapViewer,
    signal?: AbortSignal,
  ): Promise<void> {
    const map = await this.sharedMap(ref, signal);
    if (!map || !mayViewMap(map, viewer))
      throw new GithubError(
        404,
        'This issue or repository is no longer available to your GitHub account.',
      );
  }
  async maps(
    login: string,
    followed: readonly MapRef[] = [],
    signal?: AbortSignal,
  ): Promise<{
    maps: MapSummary[];
    warnings: string[];
    unavailable: UnavailableFollow[];
    hidden: MapSummary[];
  }> {
    const found = new Map<string, MapSummary>();
    for (let page = 1; ; page++) {
      const raw = object(
        await this.get(
          `/search/issues?q=${encodeURIComponent(`is:issue label:"wayfinder:map" author:${login}`)}&sort=updated&order=desc&per_page=100&page=${page}`,
          signal,
        ),
      );
      if (raw.incomplete_results === true || Number(raw.total_count) > 1000)
        throw new Error(
          'GitHub returned an incomplete map search. Pull to refresh and try again.',
        );
      if (!Array.isArray(raw.items))
        throw new Error('GitHub sent an unreadable map list.');
      for (const value of raw.items) {
        const item = issue(value);
        const repo = repoOf(item.html_url);
        if (
          repo &&
          !item.pull_request &&
          item.labels.includes('wayfinder:map') &&
          isMapShown(
            {
              number: item.number,
              author: item.user?.login ?? null,
              visibility: mapVisibility(item.body),
            },
            { login, follows: [] },
          )
        ) {
          const map = summary(item, repo);
          found.set(mapKey(map), map);
        }
      }
      if (raw.items.length < 100 || found.size >= Number(raw.total_count))
        break;
    }
    const warnings: string[] = [];
    const unavailable: UnavailableFollow[] = [];
    const hidden: MapSummary[] = [];
    await pool(
      [
        ...new Map(
          followed.filter(validRef).map((ref) => [mapKey(ref), ref]),
        ).values(),
      ],
      async (ref) => {
        if (found.has(mapKey(ref))) return;
        try {
          const raw = issue(
            await this.get(`/repos/${ref.repo}/issues/${ref.number}`, signal),
          );
          if (
            raw.labels.includes('wayfinder:map') &&
            !raw.pull_request &&
            isMapShown(
              {
                number: raw.number,
                author: raw.user?.login ?? null,
                visibility: mapVisibility(raw.body),
              },
              { login, follows: [ref.number] },
            )
          )
            found.set(mapKey(ref), summary(raw, ref.repo));
          else if (
            raw.labels.includes('wayfinder:map') &&
            !raw.pull_request &&
            mapVisibility(raw.body) !== 'public' &&
            raw.user?.login?.toLowerCase() !== login.toLowerCase()
          )
            hidden.push(summary(raw, ref.repo));
          else {
            unavailable.push({ ...ref, reason: !raw.labels.includes('wayfinder:map') || raw.pull_request ? 'label' : 'issue' });
            warnings.push(
              `Followed map ${ref.repo}#${ref.number} is unavailable.`,
            );
          }
        } catch (error) {
          if (
            !(error instanceof GithubError) ||
            ![403, 404, 410].includes(error.status) ||
            error.rateLimited
          )
            throw error;
          unavailable.push(ref);
          warnings.push(
            `Followed map ${ref.repo}#${ref.number} is unavailable.`,
          );
        }
      },
    );
    return {
      maps: [...found.values()].sort(
        (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number,
      ),
      warnings,
      unavailable,
      hidden,
    };
  }
  private async blockers(
    repo: string,
    raw: Issue,
    warnings: string[],
    signal?: AbortSignal,
  ): Promise<Blocker[]> {
    // A `Blocked by` line still asks, so an unavailable endpoint can fall back to it.
    if (raw.unblocked && parseBlockedByLine(raw.body).length === 0) return [];
    try {
      const native = (
        await this.list(
          `/repos/${repo}/issues/${raw.number}/dependencies/blocked_by`,
          signal,
        )
      )
        .map(issue)
        .map((b): Blocker => ({
          number: b.number,
          open: b.state === 'open',
          ...(repoOf(b.html_url)?.toLowerCase() === repo.toLowerCase()
            ? { issue: b }
            : {}),
        }));
      return native;
    } catch (error) {
      if (
        !(error instanceof GithubError) ||
        ![404, 410].includes(error.status)
      )
        throw error;
      warnings.push(
        `Dependencies for #${raw.number} use its Blocked by line because GitHub’s dependency endpoint is unavailable.`,
      );
    }
    return pool(parseBlockedByLine(raw.body), async (number) => {
      try {
        const found = issue(
          await this.get(`/repos/${repo}/issues/${number}`, signal),
        );
        return { number, open: found.state === 'open', issue: found };
      } catch (failure) {
        if (failure instanceof GithubError && failure.status === 404)
          return { number, open: true };
        throw failure;
      }
    });
  }
  async map(
    ref: MapRef,
    signal?: AbortSignal,
    viewer?: MapViewer,
  ): Promise<MapDetail> {
    const raw = issue(
      await this.get(`/repos/${ref.repo}/issues/${ref.number}`, signal),
    );
    if (!raw.labels.includes('wayfinder:map'))
      throw new Error('This issue is not a Wayfinder map.');
    if (viewer && !mayViewMap(summary(raw, ref.repo), viewer))
      throw new GithubError(
        404,
        'This issue or repository is no longer available to your GitHub account.',
      );
    const warnings: string[] = [];
    const bodyIssues = async (numbers: number[]): Promise<Issue[]> =>
      (
        await pool(numbers, async (number) => {
          try {
            const linked = issue(
              await this.get(`/repos/${ref.repo}/issues/${number}`, signal),
            );
            if (linked.parent_issue_url) {
              try {
                if (new URL(linked.parent_issue_url).pathname.toLowerCase() !== `/repos/${ref.repo}/issues/${ref.number}`.toLowerCase()) return null;
              } catch {
                return null;
              }
            }
            return linked;
          } catch (error) {
            if (
              !(error instanceof GithubError) ||
              ![404, 410].includes(error.status)
            )
              throw error;
            warnings.push(
              `Linked ticket #${number}${OMITTED}`,
            );
            return null;
          }
        })
      ).filter((child): child is Issue => child !== null);
    let children: Issue[];
    let usedFallback = false;
    try {
      children = (
        await this.list(
          `/repos/${ref.repo}/issues/${ref.number}/sub_issues`,
          signal,
        )
      ).map(issue);
    } catch (error) {
      if (
        !(error instanceof GithubError) ||
        ![404, 410, 422].includes(error.status)
      )
        throw error;
      warnings.push(
        BODY_ONLY,
      );
      usedFallback = true;
      children = await bodyIssues(
        parseChildNumbers(raw.body, ref.repo).filter(
          (number) => number !== raw.number,
        ),
      );
      if (children.length === 0 && raw.sub_issues_summary.total > 0)
        throw new Error(
          'Couldn’t load this map’s tickets from GitHub. Pull to refresh and try again.',
        );
    }
    const attached = new Set(children.map((child) => child.number));
    const unattached = (
      usedFallback ? [] : parseChildNumbers(raw.body, ref.repo)
    ).filter((number) => number !== raw.number && !attached.has(number));
    if (unattached.length) {
      const linked = await bodyIssues(unattached);
      if (linked.length) warnings.push(
        `Also showing tickets linked in the map body: ${linked.map(({ number }) => `#${number}`).join(', ')}.`,
      );
      children.push(...linked);
    }
    const tickets = await pool(
      children.filter((child) => !child.pull_request),
      async (child) =>
        ticket(
          child,
          ref.repo,
          await this.blockers(ref.repo, child, warnings, signal),
        ),
    );
    return {
      ...summary(raw, ref.repo),
      completed: tickets.filter((t) => !t.open).length,
      total: tickets.length,
      sections: parseMapBody(raw.body),
      tickets,
      layers: Object.fromEntries(assignLayers(tickets)),
      critical: criticalPath(tickets),
      warnings,
    };
  }
  async ticket(ref: MapRef, signal?: AbortSignal): Promise<TicketDetail> {
    const raw = issue(
      await this.get(`/repos/${ref.repo}/issues/${ref.number}`, signal),
    );
    const warnings: string[] = [];
    const dependencies = await this.blockers(ref.repo, raw, warnings, signal);
    const needs = await pool(dependencies, async (dep) => {
      try {
        const linked =
          dep.issue ??
          issue(
            await this.get(`/repos/${ref.repo}/issues/${dep.number}`, signal),
          );
        return ticket(
          linked,
          ref.repo,
          await this.blockers(ref.repo, linked, warnings, signal),
        );
      } catch (error) {
        if (!(error instanceof GithubError) || error.status !== 404)
          throw error;
        return {
          number: dep.number,
          title: 'Issue unavailable',
          body: '',
          url: `https://github.com/${ref.repo}/issues/${dep.number}`,
          open: true,
          assignee: null,
          blockedBy: [],
          openBlockers: [],
          state: 'blocked',
          labels: [],
          type: null,
          updatedAt: null,
        } satisfies Ticket;
      }
    });
    let unblocks: Ticket[] = [];
    try {
      unblocks = await pool(
        (
          await this.list(
            `/repos/${ref.repo}/issues/${ref.number}/dependencies/blocking`,
            signal,
          )
        ).map(issue),
        async (linked) =>
          ticket(
            linked,
            ref.repo,
            await this.blockers(ref.repo, linked, warnings, signal),
          ),
      );
    } catch (error) {
      if (
        !(error instanceof GithubError) ||
        ![404, 410].includes(error.status)
      )
        throw error;
      warnings.push('GitHub could not list tickets this issue unblocks.');
    }
    const comments = (
      await this.list(
        `/repos/${ref.repo}/issues/${ref.number}/comments`,
        signal,
      )
    ).map((value): Comment => {
      const c = object(value);
      return {
        id: Number(c.id),
        author: c.user == null ? 'unknown' : string(object(c.user).login),
        body: string(c.body),
        createdAt: string(c.created_at),
        url: string(c.html_url),
      };
    });
    return {
      ticket: ticket(raw, ref.repo, dependencies),
      needs,
      unblocks,
      comments,
      warnings,
    };
  }
}
