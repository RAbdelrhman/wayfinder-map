import { normalizeRepo } from './repoRoutes.js';
import { prototypeFileUrl, prototypeTicketNumber } from './prototypes.js';

export interface StandaloneCanvas {
  repo: string;
  branch: string;
  sha: string;
  board: string;
  title: string;
  pages: number;
  options: number;
  updatedAt: string | null;
  poster: string | null;
  issue: number | null;
  /** Only the availability flag crosses the local API. Never publish the thread identity. */
  threadLinked?: boolean;
}

export const GALLERY_PATH = '/prototypes';

export function galleryPath(repo?: string | null, canvas?: StandaloneCanvas): string {
  const params = new URLSearchParams();
  if (repo) params.set('repo', repo);
  if (canvas) params.set('canvas', standaloneUrl(canvas));
  return GALLERY_PATH + (params.size ? '?' + params.toString() : '');
}

export function standaloneUrl(canvas: StandaloneCanvas): string {
  return prototypeFileUrl(canvas.repo, canvas.branch, canvas.board, canvas.sha);
}

export function standaloneRepo(value: string): string | null {
  const repo = normalizeRepo(value);
  return repo !== null && repo.split('/').every(part => part !== '.' && part !== '..') ? repo : null;
}

/** A numbered branch can only be an issue canvas. Losing access to its issue never makes it a T3-only canvas. */
export function canvasBranch(branch: string): { slug: string; issue: number | null } | null {
  const slug = /^prototype\/([a-zA-Z0-9][\w.-]{0,159})$/.exec(branch)?.[1];
  if (!slug || slug.includes('..') || slug.endsWith('.') || slug === 'canvas') return null;
  const issue = prototypeTicketNumber(branch);
  if (issue !== null && (!Number.isSafeInteger(issue) || issue <= 0)) return null;
  return { slug, issue };
}
