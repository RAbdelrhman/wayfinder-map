import { canvasData } from './canvasData.js';
import type { ObjectLink } from './objectLinks.js';
import type { ObjectDestination } from './objectLookup.js';
import { isSelfContained, prototypeFileUrl } from './prototypes.js';
import { GALLERY_PATH, standaloneUrl } from './standalone.js';
import type { StandaloneCanvas } from './standalone.js';

type PrototypeLink = Extract<ObjectLink, { kind: 'prototype' }>;
type ReadFile = (repo: string, revision: string, path: string) => Promise<Buffer>;

export interface PinnedCanvasRoute {
  url: string;
  title: string;
  github: string;
  file: null;
  ticket: number;
  page?: string;
  variant?: string;
}

async function pinnedMetadata(link: PrototypeLink, repo: string, ticket: number, readFile: ReadFile) {
  if (!link.revision) return null;
  const revision = link.revision.toLowerCase();
  const [board, config] = await Promise.all([
    readFile(repo, revision, link.canvas),
    readFile(repo, revision, link.canvas.replace(/[^/]+$/, 'config.js')),
  ]);
  const metadata = canvasData(config.toString('utf8'));
  return isSelfContained(board.toString('utf8')) && metadata?.['ticket'] === ticket ? metadata : null;
}

/** Open through the real gallery tile so feedback keeps its standalone destination.
 * A pin changes only the displayed revision, never which ticket or board owns it. */
export async function standaloneCanvasPath(
  link: PrototypeLink, issue: { repo: string; number: number }, gallery: StandaloneCanvas[], readFile: ReadFile,
): Promise<string | null> {
  const matches = gallery.filter(c => c.repo === issue.repo && c.issue === issue.number && c.board === link.canvas);
  const [board] = matches;
  if (!board || matches.length !== 1) return null;
  const params = new URLSearchParams({ repo: board.repo, canvas: standaloneUrl(board) });
  if (link.revision) {
    if (!await pinnedMetadata(link, issue.repo, issue.number, readFile)) return null;
    params.set('canvasRev', link.revision.toLowerCase());
  }
  if (link.page) params.set('canvasPage', link.page);
  if (link.item) params.set('canvasItem', link.item);
  return `${GALLERY_PATH}?${params}`;
}

/** Resolve immutable files independently of today's branches, tiles or board paths. */
export async function pinnedCanvasRoute(
  link: PrototypeLink,
  destination: Extract<ObjectDestination, { kind: 'ticket' | 'prototype' }>,
  readFile: ReadFile,
): Promise<PinnedCanvasRoute | null> {
  if (!link.revision || destination.kind !== 'prototype') return null;
  const revision = link.revision.toLowerCase();
  const metadata = await pinnedMetadata(link, destination.repo, destination.ticketNumber, readFile);
  if (!metadata) return null;
  // The route's ticket namespace does not require a surviving Git branch; SHA selects every file.
  return {
    url: prototypeFileUrl(destination.repo, `prototype/${destination.ticketNumber}`, link.canvas, revision),
    title: `#${destination.ticketNumber} ${typeof metadata['title'] === 'string' ? metadata['title'] : 'Canvas'}`,
    github: `https://github.com/${destination.repo}/tree/${revision}/${link.canvas.split('/').map(encodeURIComponent).join('/')}`,
    file: null,
    ticket: destination.ticketNumber,
    ...(link.page ? { page: link.page } : {}),
    ...(link.item ? { variant: link.item } : {}),
  };
}
