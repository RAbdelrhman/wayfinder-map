import { describe, expect, it, vi } from 'vitest';
import { canvasBranch, galleryPath, standaloneRepo, standaloneUrl } from './standalone.js';
import type { StandaloneCanvas } from './standalone.js';
import { discoverStandalone } from './standaloneDiscovery.js';
import { feedbackTarget, StandaloneCache } from './standaloneService.js';
import { findCanvases, galleryCard, galleryNavigation, readGallery } from './ui/standaloneGallery.js';

const sha = 'a'.repeat(40);
const repo = 'octo/one';
const canvas: StandaloneCanvas = {
  repo, branch: 'prototype/sample', sha, title: 'Design & layout', issue: null, board: 'prototypes/sample/index.html',
  updatedAt: '2026-08-20T10:00:00Z', poster: null, pages: 1, options: 2,
};
const entry = (name: string) => ({ name, type: 'blob' });

describe('standalone discovery', () => {
  it('distinguishes unnumbered prototypes, numbered tickets and malformed names', () => {
    expect(canvasBranch('prototype/sample')).toEqual({ slug: 'sample', issue: null });
    expect(canvasBranch('prototype/123-sample')).toEqual({ slug: '123-sample', issue: 123 });
    for (const branch of ['main', 'prototype/canvas', 'prototype/0-fake', 'prototype/../bad', 'prototype/dir/sub', 'prototype/9999999999999999999999999-big', 'prototype/bad"thing']) {
      expect(canvasBranch(branch)).toBeNull();
    }
    expect(standaloneRepo('../bad')).toBeNull();
    expect(standaloneRepo('octo/..')).toBeNull();
  });

  it('includes only independent boards. A parent, legacy list, unknown issue, pull request or inherited board cannot leak into the gallery', async () => {
    const branches = ['sample', '10-map', '11-body', '12-standalone', '13-unknown', '14-pr', '15-partial', 'inherited', 'external', 'canvas', 'bad/name'];
    const run = vi.fn(async (args: string[]) => {
      if (args[1]?.includes('matching-refs')) return JSON.stringify(branches.map(name => ({ ref: 'refs/heads/prototype/' + name, object: { sha } })));
      const query = args.join(' ');
      if (query.includes('issueOrPullRequest')) return JSON.stringify({ data: { repository: {
        i10: { number: 10, title: 'Hidden', parent: { number: 1 } },
        i11: { number: 11, title: 'Legacy', parent: null },
        i12: { number: 12, title: 'New', parent: null }, i13: null, i14: {}, i15: { number: 15, title: 'Missing parent field' },
      } } });
      const entries = query.includes(':prototypes/inherited') ? [entry('config.js')] : [entry('index.html'), entry('config.js')];
      return JSON.stringify({ data: { repository: { commit: { committedDate: canvas.updatedAt }, folder: { entries }, assets: { entries: [entry('poster.webp')] } } } });
    });
    const readFile = vi.fn(async (_repo: string, _sha: string, file: string) => Buffer.from(
      file.endsWith('config.js') ? `window.CANVAS={ title: 'Draft', pages: [{sections:[{items:[{id:'A'}, {kind:'note'}]}]}, {items: [{id:'B'}]}] };` :
        file.includes('/external/') ? '<script src="/app.js"></script>' : '<main></main>'));
    const mapNumbers = vi.fn(async () => new Set([11]));
    const list = await discoverStandalone(repo, 'map', { run, readFile, mapNumbers });
    expect(mapNumbers).toHaveBeenCalledWith(repo, 'map');
    expect(list.map(c => c.issue)).toEqual([null, 12]);
    expect(list[0]).toMatchObject({ branch: 'prototype/sample', title: 'Draft', pages: 2, options: 2, poster: 'prototypes/sample/assets/poster.webp' });
    expect(readFile).toHaveBeenCalledWith(repo, sha, 'prototypes/12-standalone/index.html');
    expect(readFile).toHaveBeenCalledTimes(6);
  });

  it('rejects incomplete ownership evidence and never opens another map after a failure', async () => {
    const run = async (args: string[]) => args[1] === 'graphql' ? '{"errors":[{}]}' : JSON.stringify([{ ref: 'refs/heads/prototype/6', object: { sha } }]);
    await expect(discoverStandalone(repo, 'map', { run })).rejects.toThrow('details');
  });

  it('coalesces reads, refreshes on demand, and clears failures and account state', async () => {
    const load = vi.fn(async () => [canvas]);
    const cache = new StandaloneCache(load);
    await Promise.all([cache.read(repo, false), cache.read(repo, false)]);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.read(repo, true);
    expect(load).toHaveBeenCalledTimes(2);
    cache.clear();
    load.mockRejectedValueOnce(new Error('offline'));
    await expect(cache.read(repo, false)).rejects.toThrow('offline');
    expect(await cache.read(repo, false)).toEqual([canvas]);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('requires one local target for this account’s exact repository, branch and revision', () => {
    const record = { repo: 'Octo/ONE', branch: canvas.branch, sha, threadId: 'one', environmentId: 'local' };
    expect(feedbackTarget(canvas, [record])).toEqual({ threadId: 'one', environmentId: 'local' });
    for (const wrong of [{ repo: 'octo/two' }, { branch: 'prototype/other' }, { sha: 'b'.repeat(40) }, { threadId: '' }, { environmentId: null }]) {
      expect(feedbackTarget(canvas, [{ ...record, ...wrong }])).toBeNull();
    }
    expect(feedbackTarget(canvas, [record, record])).toBeNull();
    expect(feedbackTarget({ ...canvas, issue: 42 }, [record])).toBeNull();
  });
});

describe('standalone gallery', () => {
  it('discovers registered repositories with no maps, deduplicates sources, and reports partial failures', async () => {
    const get = vi.fn(async (url: string) => {
      if (url === '/api/standalone') return { repositories: [repo.toUpperCase(), 'octo/two', '../bad', 'octo/offline'] };
      if (url.includes('offline')) throw new Error('offline');
      return { prototypes: [url.includes('two') ? { ...canvas, repo: 'octo/two', issue: 42, updatedAt: '2026-11-23' } : canvas] };
    });
    const state = await readGallery([repo], get as <T>(url: string) => Promise<T>, true);
    expect(get).toHaveBeenCalledTimes(4);
    expect(get).toHaveBeenCalledWith('/api/repos/octo/two/standalone?refresh=1');
    expect(state.failures).toEqual(['octo/offline']);
    expect(state.items[0]?.repo).toBe('octo/two');
    expect(findCanvases(state.items, repo, '#42')).toEqual([]);
    expect(findCanvases(state.items, null, '42')).toHaveLength(1);
    expect(findCanvases(state.items, null, 'DESIGN')).toHaveLength(2);
    expect(findCanvases(state.items, null, 'o/two')).toHaveLength(1);
  });

  it('routes both navigation modes to the same escaped board and only labels a real issue', () => {
    const malicious = { ...canvas, title: '"><img src=x onerror="oops">' };
    const navigation = galleryNavigation({ items: [malicious], loading: false, failures: [] }, true, repo, new Set([repo]), true);
    for (const html of [navigation.tree, navigation.rail, galleryCard(malicious)]) {
      expect(html).toContain('/prototypes?repo=octo%2Fone');
      expect(html).not.toContain('<img src=x');
      expect(html).toContain('&lt;img');
    }
    expect(galleryCard(canvas)).not.toContain('data-canvas-ticket');
    expect(galleryCard({ ...canvas, issue: 44 })).toContain('data-canvas-ticket="44"');
    expect(new URL(galleryPath(repo, canvas), 'http://localhost').searchParams.get('canvas')).toBe(standaloneUrl(canvas));
  });
});
