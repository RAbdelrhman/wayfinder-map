import { canvasData } from './canvasData.js';
import { fetchBranchFile, gh, mapIssueNumbers } from './github.js';
import { canvasPosterFile, isSelfContained } from './prototypes.js';
import { canvasBranch, standaloneRepo } from './standalone.js';
import type { StandaloneCanvas } from './standalone.js';

interface Candidate {
  branch: string;
  slug: string;
  sha: string;
  issue: number | null;
}
interface IssueInfo { number?: number; title?: string; parent?: { number: number } | null }
interface Ref { ref: string; object?: { sha?: string } }
interface Tree { entries?: { name: string; type: string }[] }
interface BoardInfo { commit?: { committedDate?: string }; folder?: Tree | null; assets?: Tree | null }
type Run = (args: string[]) => Promise<string>;

async function repository<T>(repo: string, fields: string, run: Run): Promise<T> {
  const [owner, name] = repo.split('/');
  const query = `query($owner:String!,$name:String!){ repository(owner:$owner,name:$name){ ${fields} } }`;
  const result = JSON.parse(await run(['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`])) as
    { data?: { repository?: T }; errors?: unknown[] };
  if (!result.data?.repository || result.errors?.length) throw new Error('Could not check standalone prototype details.');
  return result.data.repository;
}

/** A missing map snapshot is never evidence that a numbered branch is standalone. */
async function unparented(repo: string, ids: number[], run: Run): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  for (let start = 0; start < ids.length; start += 60) {
    const batch = ids.slice(start, start + 60);
    const fields = batch.map(n => `i${n}:issueOrPullRequest(number:${n}){...on Issue{number title parent{number}}}`);
    const values = await repository<Record<string, IssueInfo | null>>(repo, fields.join(' '), run);
    for (const n of batch) {
      const item = values[`i${n}`];
      if (item?.number === n && item.parent === null && typeof item.title === 'string') result.set(n, item.title);
    }
  }
  return result;
}

const text = (value: unknown): string => typeof value === 'string' ? value.trim().slice(0, 500) : '';

async function readBoard(repo: string, candidate: Candidate, issueTitle: string | undefined, run: Run, readFile: typeof fetchBranchFile): Promise<StandaloneCanvas | null> {
  const { branch, slug, sha, issue } = candidate;
  // A branch owns its named folder. Never offer a canvas merely inherited from the default branch.
  const dir = `prototypes/${slug}`;
  const info = await repository<BoardInfo>(repo, `
    commit:object(expression:"${sha}"){...on Commit{committedDate}}
    folder:object(expression:"${sha}:${dir}"){...on Tree{entries{name type}}}
    assets:object(expression:"${sha}:${dir}/assets"){...on Tree{entries{name type}}}`, run);
  const has = (file: string): boolean => !!info.folder?.entries?.some(entry => entry.name === file && entry.type === 'blob');
  if (!has('index.html') || !has('config.js')) return null;
  const board = dir + '/index.html';
  const [html, config] = await Promise.all([readFile(repo, sha, board), readFile(repo, sha, dir + '/config.js')]);
  if (!isSelfContained(html.toString('utf8'))) return null;
  const meta = canvasData(config.toString('utf8'));
  // A board that declares another ticket never becomes an issue-free prototype by renaming its branch.
  if (meta?.ticket != null && (issue === null || String(meta.ticket) !== String(issue))) return null;
  const files = (info.assets?.entries ?? []).filter(entry => entry.type === 'blob').map(entry => `${dir}/assets/${entry.name}`);
  const title = text(meta?.title) || issueTitle || slug.replace(/^\d+-/, '').replace(/[-_]+/g, ' ');
  const { pages, options } = canvasSize(meta);
  return { repo, branch, sha, board, title, pages, options, issue,
    updatedAt: info.commit?.committedDate ?? null, poster: canvasPosterFile(files, board) };
}

function canvasSize(data: unknown): { pages: number; options: number } {
  const objects = (list: unknown): Record<string, unknown>[] =>
    Array.isArray(list) ? list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : [];
  const [root] = objects([data]);
  if (!root) return { pages: 0, options: 0 };
  const pages = Array.isArray(root.pages) ? objects(root.pages) : [root];
  let options = 0;
  for (const page of pages) {
    const items = [...objects(page.items ?? page.variants), ...objects(page.sections).flatMap(section => objects(section.items))];
    for (const item of items) if (item.kind !== 'note') options += Array.isArray(item.styles) ? item.styles.length : 1;
  }
  return { pages: pages.length, options };
}

export interface StandaloneDiscovery {
  run?: Run;
  readFile?: typeof fetchBranchFile;
  mapNumbers?: typeof mapIssueNumbers;
}

export async function discoverStandalone(
  repo: string, label: string, { run = gh, readFile = fetchBranchFile, mapNumbers = mapIssueNumbers }: StandaloneDiscovery = {},
): Promise<StandaloneCanvas[]> {
  if (standaloneRepo(repo) !== repo) throw new Error('Invalid prototype repository.');
  const refs = JSON.parse(await run(['api', `repos/${repo}/git/matching-refs/heads/prototype/`])) as Ref[];
  const branches: Candidate[] = [];
  for (const ref of refs) {
    const branch = ref.ref.replace(/^refs\/heads\//, '');
    const parsed = canvasBranch(branch);
    const sha = ref.object?.sha;
    if (parsed && sha && /^[a-f0-9]{40}$/.test(sha)) branches.push({ branch, sha, ...parsed });
  }
  const issues = await unparented(repo, [...new Set(branches.flatMap(b => b.issue === null ? [] : [b.issue]))], run);
  if (issues.size) for (const number of await mapNumbers(repo, label)) issues.delete(number);
  const work = branches.filter(b => b.issue === null || issues.has(b.issue));
  const found: StandaloneCanvas[] = [];
  for (let i = 0; i < work.length; i += 3) {
    const boards = await Promise.all(work.slice(i, i + 3).map(b => readBoard(repo, b, b.issue === null ? undefined : issues.get(b.issue), run, readFile)));
    for (const board of boards) if (board) found.push(board);
  }
  return found;
}
