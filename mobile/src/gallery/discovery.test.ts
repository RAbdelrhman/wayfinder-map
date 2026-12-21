import { describe, expect, it } from 'vitest';
import { discoverGallery, galleryGroups } from './discovery';
import { resolveStandalone, standaloneDestination } from '../links/standalone';
import { redirectSystemPath } from '../app/+native-intent';
import { objectHttpsLink } from '../../../src/httpsLinks';
import { parseObjectWebPath } from '../../../src/objectLinks';

const sha = 'a'.repeat(40);
const revision = 'b'.repeat(40);
const node = { __typename: 'Issue', id: 'node', number: 42, body: '', author: null, parent: null,
  labels: { nodes: [{ name: 'wayfinder:prototype' }], pageInfo: { hasNextPage: false } }, repository: { nameWithOwner: 'o/app' } };
const link = { kind: 'prototype', id: 'node', canvas: 'prototypes/42-test/index.html', revision, page: 'detail', item: 'save' } as const;

function source() {
  return {
    githubList: async (path: string): Promise<unknown[]> => path.startsWith('/user/repos') ?
      ['o/app', 'o/empty', '../bad', 'o/failed'].map(full_name => ({ full_name })) :
      [{ number: 99, body: '- [x] #11' }],
    prototypeHead: async () => ({ branch: 'prototype/42-test', sha }),
    unparentedIssue: async (_repo: string, number: number) => number === 7 ? null : 'Standalone',
    githubRead: async (path: string): Promise<unknown> => {
      if (path.includes('failed') || path.includes('bad')) throw new Error('Unavailable');
      if (path.includes('/matching-refs/')) return (path.includes('/empty/') ? ['clean'] :
        ['42-test', '7-native', '99-map', '11-legacy', 'wrong', 'elsewhere', '../unsafe'])
        .map(name => ({ ref: 'refs/heads/prototype/' + name, object: { sha } }));
      if (path.includes('/git/commits/')) return { committer: { date: path.includes('/empty/') ? '2026-01-02' : '2026-01-01' } };
      const dir = path.split('/contents/')[1]?.split('?')[0];
      return ['config.js', 'index.html'].map(name => ({
        path: (dir === 'prototypes/elsewhere' ? 'prototypes/other' : dir) + '/' + name,
        type: 'file', size: 20, sha: name === 'index.html' ? sha : revision,
      }));
    },
    prototypeBlob: async (repo: string, blob: string) => btoa(blob === sha ? '<html></html>' :
      repo === 'o/empty' ? 'window.CANVAS={title:"Unlisted"};' : 'window.CANVAS={ticket:42,title:"Details"};'),
  };
}

describe('standalone mobile prototypes', () => {
  it('finds repositories without maps, isolates failures and excludes inherited boards, map issues and mismatched config', async () => {
    const { items, failures } = await discoverGallery(source(), new AbortController().signal);
    expect(failures).toEqual(['o/failed']);
    expect(items.map(item => item.title)).toEqual(['Unlisted', 'Details']);
    expect(galleryGroups(items, '', true).map(([key]) => key)).toEqual(['o/app', 'o/empty']);
    for (const q of [' #42 ', 'dETail', 'o/app']) expect(galleryGroups(items, q, false)).toEqual([['', [items[1]]]]);
    expect(standaloneDestination(items[0]!).params).toEqual({ repo: 'o/empty', branch: 'prototype/clean', board: 'prototypes/clean/index.html' });
  });
  it.each([true, false])('resolves trusted HTTPS issue links without map params (cold=%s)', async initial => {
    const parsed = parseObjectWebPath(redirectSystemPath({ path: objectHttpsLink(link), initial }));
    if (parsed?.kind !== 'prototype') throw new Error('Wrong route');
    expect(await resolveStandalone(source(), parsed, node, new AbortController().signal)).toEqual({
      pathname: '/canvas', params: { repo: 'o/app', branch: 'prototype/42-test', board: link.canvas, rev: revision, page: 'detail', item: 'save' },
    });
  });
  it('fails closed on ambiguous ownership, body lists and mismatched historical revisions', async () => {
    const signal = new AbortController().signal;
    for (const parent of [undefined, { number: 7 }]) expect(await resolveStandalone(source(), link, { ...node, parent }, signal)).toBeNull();
    expect(await resolveStandalone(source(), { ...link, canvas: 'prototypes/41-test/index.html' }, node, signal)).toBeNull();
    expect(await resolveStandalone({ ...source(), githubList: async () => [{ number: 1, body: '- [ ] #42' }] }, link, node, signal)).toBeNull();
    const api = source();
    expect(await resolveStandalone({ ...api, githubRead: async path => path.endsWith('?ref=' + revision) ? [] : api.githubRead(path) }, link, node, signal)).toBeNull();
  });
});
