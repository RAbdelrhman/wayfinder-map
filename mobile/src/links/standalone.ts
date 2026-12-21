import type { ObjectLink } from '../../../src/objectLinks';
import { standalonePrototypeIssue } from '../../../src/objectLookup';
import { canvasBranch } from '../../../src/standalone';
import { checkStandaloneIssue, readTile, type Tile } from '../gallery/discovery';
import type { MobileGithub } from '../maps/github';

type PrototypeLink = Extract<ObjectLink, { kind: 'prototype' }>;

export function standaloneDestination({ repo, branch, board }: Tile, link?: PrototypeLink) {
  const params: Record<string, string> = { repo, branch, board };
  if (link?.revision) params.rev = link.revision.toLowerCase();
  if (link?.page) params.page = link.page;
  if (link?.item) params.item = link.item;
  return { pathname: '/canvas' as const, params };
}

/** Resolve a GitHub issue link only against its own live standalone branch.
 * A historical revision also has to declare the same issue. */
export async function resolveStandalone(api: Pick<MobileGithub, 'githubList' | 'githubRead' | 'unparentedIssue' | 'prototypeHead' | 'prototypeBlob'>,
  link: PrototypeLink, node: unknown, signal: AbortSignal) {
  const issue = standalonePrototypeIssue(node, { mapLabel: 'wayfinder:map', typePrefix: 'wayfinder:' });
  if (!issue) return null;
  const branch = 'prototype/' + link.canvas.split('/')[1];
  const parsed = canvasBranch(branch);
  if (!parsed || parsed.issue !== issue.number || branch.endsWith('.lock') ||
    link.canvas !== `prototypes/${parsed.slug}/index.html`) return null;
  const title = await checkStandaloneIssue(api, issue.repo, issue.number, signal);
  if (title === null) return null;
  const head = await api.prototypeHead(issue.repo, branch, signal);
  const tile = await readTile(api, issue.repo, branch, head.sha, title, signal);
  if (!tile) return null;
  if (link.revision && !await readTile(api, issue.repo, branch, link.revision, title, signal)) return null;
  return standaloneDestination(tile, link);
}
