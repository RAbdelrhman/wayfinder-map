import { canvasData } from '../../../src/canvasData';
import { parseChildNumbers } from '../../../src/mapBody';
import { isSelfContained } from '../../../src/prototypes';
import { canvasBranch, standaloneRepo } from '../../../src/standalone';
import type { MobileGithub } from '../maps/github';

type Source = Pick<MobileGithub, 'githubRead' | 'githubList' | 'unparentedIssue' | 'prototypeBlob'>;
export type Tile = {
  repo: string; branch: string; board: string; title: string; issue: number | null;
  updatedAt: string; sha: string;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

async function mapIssues(api: Pick<Source, 'githubList'>, repo: string, signal?: AbortSignal) {
  const maps = await api.githubList(`/repos/${repo}/issues?labels=wayfinder%3Amap&state=all`, signal);
  const numbers = new Set<number>();
  for (const raw of maps) {
    const map = record(raw);
    if (map.pull_request) continue;
    if (typeof map.number !== 'number' || (map.body !== null && typeof map.body !== 'string'))
      throw new Error('Incomplete map data.');
    numbers.add(map.number);
    for (const n of parseChildNumbers(map.body ?? '', repo)) numbers.add(n);
  }
  return numbers;
}

export async function checkStandaloneIssue(api: Pick<Source, 'githubList' | 'unparentedIssue'>,
  repo: string, number: number, signal?: AbortSignal, excluded?: Set<number>) {
  if (standaloneRepo(repo) !== repo || !Number.isSafeInteger(number) || number <= 0) return null;
  if ((excluded ?? await mapIssues(api, repo, signal)).has(number)) return null;
  return api.unparentedIssue(repo, number, signal);
}

export async function readTile(api: Pick<Source, 'githubRead' | 'prototypeBlob'>, repo: string,
  branch: string, sha: string, issueTitle: string | null, signal?: AbortSignal): Promise<Tile | null> {
  const parsed = canvasBranch(branch);
  if (!parsed || branch.endsWith('.lock') || standaloneRepo(repo) !== repo || !/^[a-f\d]{40}$/i.test(sha)
    || (parsed.issue !== null && issueTitle === null)) return null;
  const dir = 'prototypes/' + parsed.slug;
  const base = '/repos/' + repo;
  const files = await api.githubRead(`${base}/contents/${dir}?ref=${sha}`, signal);
  if (!Array.isArray(files)) return null;
  const blob = (name: string, limit: number) => {
    const file = files.map(record).find(entry => entry.path === dir + '/' + name && entry.type === 'file');
    return file && typeof file.size === 'number' && file.size > 0 && file.size <= limit &&
      typeof file.sha === 'string' && /^[a-f\d]{40}$/i.test(file.sha) ? file.sha : null;
  };
  const index = blob('index.html', 5 * 1024 * 1024);
  const config = blob('config.js', 1_000_000);
  if (!index || !config) return null;
  async function read(id: string) {
    const binary = atob(await api.prototypeBlob(repo, id, signal));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  }
  const meta = canvasData(await read(config));
  if (!meta || (meta.ticket ?? null) !== parsed.issue || !isSelfContained(await read(index))) return null;
  const commit = record(await api.githubRead(`${base}/git/commits/${sha}`, signal));
  const date = record(commit.committer).date;
  const title = typeof meta.title === 'string' ? meta.title.trim().slice(0, 500) : '';
  return { repo, branch, sha, board: dir + '/index.html', issue: parsed.issue,
    title: title || issueTitle || parsed.slug.replace(/[-_]+/g, ' '),
    updatedAt: typeof date === 'string' && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : '' };
}

export async function discoverGallery(api: Source, signal: AbortSignal, progress?: (items: Tile[]) => void) {
  const repos = new Map<string, string>();
  for (const raw of await api.githubList('/user/repos?sort=pushed', signal)) {
    const name = record(raw).full_name;
    if (typeof name === 'string' && standaloneRepo(name) === name) repos.set(name.toLowerCase(), name);
  }
  const items: Tile[] = [];
  const failures = new Set<string>();
  const pending = repos.values();
  async function worker() {
    for (const repo of pending) {
      if (signal.aborted) return;
      try {
        const refs = await api.githubRead(`/repos/${repo}/git/matching-refs/heads/prototype/`, signal);
        if (!Array.isArray(refs)) throw new Error('Incomplete branch data.');
        let excluded: Promise<Set<number>> | undefined;
        for (const raw of refs) {
          if (signal.aborted) return;
          const { ref, object } = record(raw);
          const sha = record(object).sha;
          if (typeof ref !== 'string' || !ref.startsWith('refs/heads/') || typeof sha !== 'string') continue;
          const branch = ref.slice('refs/heads/'.length);
          const parsed = canvasBranch(branch);
          if (!parsed) continue;
          try {
            const title = parsed.issue === null ? null : await checkStandaloneIssue(api, repo, parsed.issue, signal,
              await (excluded ??= mapIssues(api, repo, signal)));
            const tile = await readTile(api, repo, branch, sha, title, signal);
            if (tile) {
              items.push(tile);
              progress?.([...items].sort(byDate));
            }
          } catch { failures.add(repo); }
        }
      } catch { failures.add(repo); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, repos.size) }, worker));
  items.sort(byDate);
  return { items, failures: [...failures] };
}

function byDate(a: Tile, b: Tile) {
  return b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title) || a.repo.localeCompare(b.repo);
}

export function galleryGroups(items: Tile[], query: string, grouped: boolean) {
  const q = query.trim().toLowerCase();
  const result = new Map<string, Tile[]>();
  for (const item of items) {
    if (![item.title, item.repo, item.issue ? '#' + item.issue : ''].some(field => field.toLowerCase().includes(q))) continue;
    const key = grouped ? item.repo : '';
    const list = result.get(key) ?? [];
    list.push(item);
    result.set(key, list);
  }
  return [...result.entries()].sort(([a], [b]) => a.localeCompare(b));
}
