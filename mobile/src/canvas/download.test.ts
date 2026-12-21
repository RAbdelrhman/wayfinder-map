import { describe, expect, it, vi } from 'vitest';
import { downloadCanvasRequest } from './source';
import { CANVAS_LIMITS, downloadCanvas } from './download';
import type { CanvasStorage } from './download';
import { allowedCanvasNavigation, canvasHost } from './host';
import { embeddedCanvas } from './embed';

function fixture(extra: Record<string, string> = {}) {
  const sources: Record<string, string> = {
    'prototypes/366-replies/index.html': '<script src="config.js"></script>',
    'prototypes/366-replies/config.js': `const W={width:390,height:844};window.CANVAS={ticket:366,title:'Replies',question:'Choose a reply',pages:[{id:'r1',title:'Reply bar',items:[{id:'A',name:'Compose',src:'variants/phone.html?state=compose',...W,note:{idea:'Write',pros:['One step'],cons:['Small']}}]},{id:'r2',title:'Reply page',items:[{id:'B',src:'variants/phone.html?state=confirm',...W}]}]};`,
    'prototypes/366-replies/variants/phone.html': '<!doctype html><html><head><link href="../../../src/ui/styles.css"></head><body><script src="phone.js"></script></body></html>',
    'prototypes/366-replies/variants/phone.js': 'window.loaded=true;',
    'src/ui/styles.css': 'body{color:red}', ...extra,
  };
  const stored = new Map<string, string | Uint8Array>();
  const storage: CanvasStorage = {
    has: path => stored.has(path),
    text: async path => { const value = stored.get(path); if (value === undefined) throw new Error('Missing'); return typeof value === 'string' ? value : new TextDecoder().decode(value); },
    base64: async path => { const value = stored.get(path); if (value === undefined) throw new Error('Missing'); return Buffer.from(value).toString('base64'); },
    write: (path, data) => { stored.set(path, data); }, uri: path => `file:///cache/canvas/${path}`,
  };
  const tree = Object.entries(sources).map(([path, value], index) => ({ path, sha: String(index).padStart(40, '0'), size: new TextEncoder().encode(value).length }));
  const source = { prototypeTree: async () => tree,
    prototypeBlob: async (_repo: string, sha: string) => Buffer.from(sources[tree.find(file => file.sha === sha)?.path ?? ''] ?? '').toString('base64') };
  return { source, storage, stored, tree };
}
const ref = { repo: 'owner/repo', mapNumber: 217, ticket: 366, branch: 'prototype/366-replies', sha: 'a'.repeat(40) };

describe('canvas source selection', () => {
  it('counts rejected configs against the byte budget before saving more candidates', async () => {
    const wrong = 'window.CANVAS={ticket:999};';
    const f = fixture({
      'prototypes/366-replies/config.js': wrong,
      'prototypes/366-second/index.html': '',
      'prototypes/366-second/config.js': wrong,
    });
    const previous = CANVAS_LIMITS.bytes;
    try {
      CANVAS_LIMITS.bytes = wrong.length;
      await expect(downloadCanvas(f.source, f.storage, ref, new AbortController().signal)).rejects.toThrow('too large');
      expect([...f.stored.keys()]).toEqual(['prototypes/366-replies/config.js']);
    } finally {
      CANVAS_LIMITS.bytes = previous;
    }
  });
  const signal = new AbortController().signal;
  const request = { repo: ref.repo, mapNumber: ref.mapNumber, ticket: ref.ticket };
  const branch = { branch: ref.branch, sha: ref.sha };
  const empty = { branch: 'prototype/366-old', sha: 'b'.repeat(40) };
  function discovery(extra: Record<string, string> = {}) {
    const f = fixture(extra);
    const api = {
      ...f.source,
      prototypeRefs: vi.fn(async () => [empty, branch]),
      prototypeHead: vi.fn(async () => ({ branch: 'trunk', sha: ref.sha })),
      prototypeTree: vi.fn(async (_repo: string, sha: string) => sha === empty.sha ? [] : f.tree),
    };
    return { api, files: () => f.storage };
  }
  it('tries the next ticket branch, then the actual default branch for retained boards', async () => {
    const { api, files } = discovery();
    expect(await downloadCanvasRequest(api, files, request, signal)).toMatchObject(branch);
    expect(api.prototypeHead).not.toHaveBeenCalled();
    api.prototypeRefs.mockResolvedValue([empty]);
    expect(await downloadCanvasRequest(api, files, request, signal)).toMatchObject({ branch: 'trunk', sha: ref.sha });
    expect(api.prototypeHead).toHaveBeenCalledWith(ref.repo, undefined, signal);
  });
  it('never redirects a pin or retries GitHub failures as absent boards', async () => {
    const { api, files } = discovery();
    expect(await downloadCanvasRequest(api, files, { ...request, revision: ref.sha.toUpperCase() }, signal))
      .toMatchObject({ sha: ref.sha, branch: 'prototype/366' });
    await expect(downloadCanvasRequest(api, files, { ...request, revision: 'invalid' }, signal)).rejects.toThrow('Invalid prototype revision');
    await expect(downloadCanvasRequest(api, files, { ...request, revision: empty.sha }, signal)).rejects.toThrow('No canvas');
    expect(api.prototypeRefs).not.toHaveBeenCalled();
    const failure = Object.assign(new Error('Unauthorized'), { status: 401 });
    api.prototypeTree.mockRejectedValueOnce(failure);
    await expect(downloadCanvasRequest(api, files, request, signal)).rejects.toBe(failure);
    expect(api.prototypeHead).not.toHaveBeenCalled();
  });
  it('skips wrong config identities and never redirects a named board', async () => {
    const board = 'prototypes/366-replies/index.html';
    const { api, files } = discovery({
      'prototypes/366-replies/config.js': 'window.CANVAS={ticket:999};',
      'prototypes/366-next/index.html': '',
      'prototypes/366-next/config.js': 'window.CANVAS={ticket:366,pages:[{items:[{id:"A",src:"view.html"}]}]};',
      'prototypes/366-next/view.html': 'view',
    });
    expect((await downloadCanvasRequest(api, files, request, signal)).board).toBe('prototypes/366-next/index.html');
    await expect(downloadCanvasRequest(api, files, { ...request, board }, signal)).rejects.toThrow('No canvas');
  });
  it('distinguishes unsupported config syntax from an absent board', async () => {
    const { api, files } = discovery({ 'prototypes/366-replies/config.js': 'window.CANVAS=unknown();' });
    await expect(downloadCanvasRequest(api, files, request, signal)).rejects.toThrow('configuration could not be read');
    expect(api.prototypeHead).not.toHaveBeenCalled();
  });
  it('opens issue-free standalone pins only for the named branch folder and a ticket-free config', async () => {
    const standalone = { repo: ref.repo, branch: 'prototype/sample', board: 'prototypes/sample/index.html', revision: ref.sha };
    const data = {
      [standalone.board]: '<html></html>',
      'prototypes/sample/config.js': 'window.CANVAS={pages:[{items:[{id:"A",src:"view.html"}]}]};',
      'prototypes/sample/view.html': 'view',
    };
    const { api, files } = discovery(data);
    const result = await downloadCanvasRequest(api, files, standalone, signal);
    expect(result.board).toBe(standalone.board);
    expect(result.ticket).toBeUndefined();
    expect(api.prototypeHead).not.toHaveBeenCalled();
    expect(api.prototypeRefs).not.toHaveBeenCalled();
    for (const change of [{ branch: 'prototype/366-sample', board: 'prototypes/366-sample/index.html' },
      { branch: 'prototype/other' }, { repo: '../repo' }, { board: 'prototypes/../index.html' }, { revision: 'HEAD' }])
      await expect(downloadCanvasRequest(api, files, { ...standalone, ...change }, signal)).rejects.toThrow('Invalid');
    const foreign = discovery({ ...data, 'prototypes/sample/config.js': 'window.CANVAS={ticket:366};' });
    await expect(downloadCanvasRequest(foreign.api, foreign.files, standalone, signal)).rejects.toThrow('No canvas');
  });
  it('binds verified unparented issues to their exact branch, folder and declared ticket', async () => {
    const { api, files } = discovery();
    const standalone = { repo: ref.repo, branch: ref.branch, board: 'prototypes/366-replies/index.html', issue: 366 };
    api.prototypeHead.mockResolvedValue(branch);
    expect(await downloadCanvasRequest(api, files, standalone, signal)).toMatchObject(branch);
    expect(api.prototypeHead).toHaveBeenCalledWith(ref.repo, ref.branch, signal);
    expect(api.prototypeRefs).not.toHaveBeenCalled();
    await expect(downloadCanvasRequest(api, files, { ...standalone, issue: 367 }, signal)).rejects.toThrow('Invalid');
    await expect(downloadCanvasRequest(api, files, { ...standalone, issue: null }, signal)).rejects.toThrow('Invalid');
  });
});

describe('native canvas downloads', () => {
  it('accepts a directly linked archived board by its config identity, and rejects another ticket’s config', async () => {
    const board = 'prototypes/archived-board/index.html';
    const files = { [board]: '<html></html>', 'prototypes/archived-board/config.js': 'window.CANVAS={ticket:366,pages:[{id:"old",items:[{id:"A",src:"view.html"}]}]};', 'prototypes/archived-board/view.html': '<html></html>' };
    const valid = fixture(files);
    expect((await downloadCanvas(valid.source, valid.storage, { ...ref, board }, new AbortController().signal)).board).toBe(board);
    const foreign = fixture({ ...files, 'prototypes/archived-board/config.js': files['prototypes/archived-board/config.js'].replace('ticket:366', 'ticket:999') });
    await expect(downloadCanvas(foreign.source, foreign.storage, { ...ref, board }, new AbortController().signal)).rejects.toThrow('No canvas');
  });
  it('pins files to a revision, expands real config expressions, preserves variant queries and includes shared assets', async () => {
    const f = fixture();
    const canvas = await downloadCanvas(f.source, f.storage, ref, new AbortController().signal);
    expect(canvas.title).toBe('Replies');
    expect(canvas.pages.map(page => page.id)).toEqual(['r1', 'r2']);
    expect(canvas.pages[0]?.items[0]).toMatchObject({ width: 390, height: 844, src: 'variants/phone.html?state=compose' });
    expect(canvas.notes.A).toContain('One step');
    expect(f.stored.has('src/ui/styles.css')).toBe(true);
    expect(f.stored.has('prototypes/366-replies/variants/phone.js')).toBe(true);
    expect(await f.storage.text('assets.json')).toContain("connect-src 'none'");
    const host = canvasHost(embeddedCanvas(JSON.parse(await f.storage.text('assets.json')), canvas.board, canvas.pages[1]?.items[0]?.src ?? '', 'dark'), 390, 844, 'dark');
    expect(host).toContain('state=confirm&amp;theme=dark');
    expect(host).toContain('sandbox="allow-scripts"');
    expect(host).not.toContain('allow-same-origin');
  });
  it('saves the photos a script names only by folder, so runtime-built paths resolve offline', async () => {
    const f = fixture({
      'prototypes/366-replies/variants/phone.js': `document.body.innerHTML = ['a','b'].map(n => '<img src="../photos/' + n + '.jpg">').join('');`,
      'prototypes/366-replies/photos/a.jpg': 'A', 'prototypes/366-replies/photos/b.jpg': 'B', 'prototypes/366-replies/photos/notes.md': 'skip',
      // The script sits beside the page here; a folder next to the script file alone must not be saved.
      'prototypes/366-replies/variants/photos/x.jpg': 'X',
    });
    const canvas = await downloadCanvas(f.source, f.storage, ref, new AbortController().signal);
    expect(f.stored.has('prototypes/366-replies/photos/a.jpg')).toBe(true);
    expect(f.stored.has('prototypes/366-replies/photos/b.jpg')).toBe(true);
    expect(f.stored.has('prototypes/366-replies/variants/photos/x.jpg')).toBe(false);
    const frame = embeddedCanvas(JSON.parse(await f.storage.text('assets.json')), canvas.board, canvas.pages[0]?.items[0]?.src ?? '', 'light');
    expect(Object.keys(frame.bundle.index)).toEqual(expect.arrayContaining(['prototypes/366-replies/photos/a.jpg', 'prototypes/366-replies/photos/b.jpg']));
  });
  it('saves each page’s photo folder when pages in different folders share one script', async () => {
    const f = fixture({
      // b/deep/view.html is found only after shared.js has been saved for a/view.html.
      'prototypes/366-replies/config.js': `window.CANVAS={ticket:366,pages:[{id:'r',items:[{id:'A',src:'a/view.html'}]}]};`,
      'prototypes/366-replies/a/view.html': '<script src="../shared.js"></script><a href="../next.html">Next</a>',
      'prototypes/366-replies/next.html': '<a href="b/deep/view.html">B</a>',
      'prototypes/366-replies/b/deep/view.html': '<script src="../../shared.js"></script>',
      'prototypes/366-replies/shared.js': "const PH = 'photos/';",
      'prototypes/366-replies/a/photos/1.jpg': '1', 'prototypes/366-replies/b/deep/photos/2.jpg': '2',
    });
    await downloadCanvas(f.source, f.storage, ref, new AbortController().signal);
    expect(f.stored.has('prototypes/366-replies/a/photos/1.jpg')).toBe(true);
    expect(f.stored.has('prototypes/366-replies/b/deep/photos/2.jpg')).toBe(true);
  });
  it('rejects an unrelated board and incomplete or oversized downloads', async () => {
    const f = fixture();
    await expect(downloadCanvas(f.source, f.storage, { ...ref, board: 'prototypes/999-foreign/index.html' }, new AbortController().signal)).rejects.toThrow('No canvas');
    f.tree[0]!.size = 6 * 1024 * 1024;
    await expect(downloadCanvas(f.source, f.storage, ref, new AbortController().signal)).rejects.toThrow('too large');
    const broken = fixture();
    broken.source.prototypeBlob = async () => '';
    await expect(downloadCanvas(broken.source, broken.storage, ref, new AbortController().signal)).rejects.toThrow('incomplete');
  });
  it('denies external navigation and app-private files outside the package', () => {
    for (const url of ['https://evil.test', 'intent://foo', 'file:///cache/auth/token', 'file:///cache/canvas/%2e%2e/auth/token'])
      expect(allowedCanvasNavigation(url)).toBe(false);
    expect(allowedCanvasNavigation('file:///cache/canvas/variants/phone.html?state=1')).toBe(false);
    expect(allowedCanvasNavigation('data:text/html;charset=utf-8,%3Chtml%3E?state=1')).toBe(true);
  });
});
