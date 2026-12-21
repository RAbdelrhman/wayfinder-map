import type { MobileGithub } from '../maps/github';
import { validCanvasPath } from '../../../src/objectLinks';
import { standaloneRepo } from '../../../src/standalone';
import { CanvasNotFound, downloadCanvas } from './download';
import type { CanvasStorage } from './download';
import { branchForTicket, validStandaloneCanvas } from './package';
import type { CanvasPackage, StandaloneCanvasRequest } from './package';

export type { StandaloneCanvasRequest } from './package';
export type TicketCanvasRequest = { repo: string; ticket: number; mapNumber: number; board?: string; revision?: string; branch?: never };
export type CanvasRequest = TicketCanvasRequest | StandaloneCanvasRequest;
type CanvasApi = Pick<MobileGithub, 'prototypeRefs' | 'prototypeHead' | 'prototypeTree' | 'prototypeBlob'>;

/** Caller verifies map membership or standalone issue eligibility. Only an absent
 * board permits trying the next source. Auth, network and package errors escape. */
export async function downloadCanvasRequest(api: CanvasApi, files: (sha: string) => CanvasStorage,
  request: CanvasRequest, signal: AbortSignal, progress?: (files: number, bytes: number) => void): Promise<CanvasPackage> {
  const { repo, revision, board } = request;
  if (revision !== undefined && !/^[a-f\d]{40}$/i.test(revision)) throw new Error('Invalid prototype revision.');
  if (standaloneRepo(repo) !== repo || (board !== undefined && !validCanvasPath(board))) throw new Error('Invalid canvas location.');
  const cache = files('latest');
  const source = {
    prototypeTree: api.prototypeTree.bind(api),
    async prototypeBlob(repository: string, blob: string, abort?: AbortSignal) {
      const path = `blobs/${blob}.txt`;
      if (cache.has(path)) return cache.text(path);
      const contents = await api.prototypeBlob(repository, blob, abort);
      cache.write(path, contents);
      return contents;
    },
  };
  if (request.ticket === undefined) {
    if (request.mapNumber !== undefined || !validStandaloneCanvas(request)) throw new Error('Invalid standalone canvas.');
    const sha = revision?.toLowerCase() ?? (await api.prototypeHead(repo, request.branch, signal)).sha;
    return downloadCanvas(source, files(sha), { repo, board: request.board, branch: request.branch, issue: request.issue ?? null, sha }, signal, progress);
  }
  const { ticket, mapNumber } = request;
  if (request.branch !== undefined || !Number.isSafeInteger(ticket) || ticket < 1 || !Number.isSafeInteger(mapNumber) || mapNumber < 1)
    throw new Error('Invalid prototype ticket.');
  const load = (ref: { branch: string; sha: string }) => downloadCanvas(source, files(ref.sha),
    { repo, ticket, mapNumber, ...ref, ...(board !== undefined ? { board } : {}) }, signal, progress);
  if (revision) return load({ branch: `prototype/${ticket}`, sha: revision.toLowerCase() });
  const refs = await api.prototypeRefs(repo, ticket, signal);
  const tried = new Set<string>();
  for (const ref of refs) {
    if (!branchForTicket(ref.branch, ticket) || tried.has(ref.sha)) continue;
    tried.add(ref.sha);
    try { return await load(ref); }
    catch (error) { if (!(error instanceof CanvasNotFound)) throw error; }
  }
  const retained = await api.prototypeHead(repo, undefined, signal);
  if (tried.has(retained.sha)) throw new CanvasNotFound();
  return load(retained);
}

/** Offline data may satisfy a fixed destination only when its identity matches. */
export function matchesCanvasRequest(saved: { sha: string; board: string }, requested: { revision?: string; board?: string }): boolean {
  return (!requested.revision || saved.sha.toLowerCase() === requested.revision.toLowerCase())
    && (!requested.board || saved.board === requested.board);
}
