import { setTrustedHtml } from './trustedHtml.js';
import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  CanvasRouting,
  canvasEntryRoute,
  isCanvasClick,
  canvasFrameHtml,
  canvasOptionForFile,
  canvasOptionForAddress,
  canvasOptionForAddressOrFile,
  canvasToolbarHtml,
  floatGeometry,
  readCanvasMessage,
  readCanvasRoute,
  readPinnedCanvasResponse,
  revealScroll,
  stripEdges,
} from './canvasViewer.js';
import { canvasEntryAttrs } from './canvasEntry.js';
import type { Prototype } from '../types.js';
import { PROTOTYPE_HOST_VERSION } from '../prototypes.js';

const origin = 'http://127.0.0.1:4479';
const route = {
  url: '/proto/octo/repo/prototype%2F207/prototypes/canvas/index.html',
  title: '#207 Canvas',
  github: 'https://github.com/octo/repo/tree/prototype/207',
  file: null,
};

describe('canvas routing', () => {
  it('accepts a verified pinned board without a current tile, only in its owning map', () => {
    const revision = 'a'.repeat(40);
    const link = { kind: 'prototype', id: 'node', canvas: 'prototypes/old/index.html', revision } as const;
    const canvas = { ...route, ticket: 207, url: `/proto/octo/repo/prototype%2F207/${revision}/${PROTOTYPE_HOST_VERSION}/${link.canvas}` };
    const response = { repo: 'octo/repo', mapNumber: 205, ticketNumber: 207, canvas };
    const href = origin + '/repos/octo/repo/maps/205?ticket=207';
    expect(readPinnedCanvasResponse(response, href, link)).toMatchObject({ url: canvas.url });
    expect(readPinnedCanvasResponse(response, origin + '/repos/octo/repo/maps/999?ticket=207', link)).toBeNull();
    expect(readPinnedCanvasResponse(response, href.replace('ticket=207', 'ticket=208'), link)).toBeNull();
    for (const url of [canvas.url.replace(revision, 'b'.repeat(40)), canvas.url.replace('old/index', 'other/index'), 'https://attacker.test' + canvas.url]) {
      expect(readPinnedCanvasResponse({ ...response, canvas: { ...canvas, url } }, href, link)).toBeNull();
    }
  });
  it('leaves modified and non-primary canvas clicks to the browser', () => {
    const click = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(isCanvasClick(click)).toBe(true);
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const) expect(isCanvasClick({ ...click, [key]: true })).toBe(false);
    expect(isCanvasClick({ ...click, button: 1 })).toBe(false);
  });
  it('continues closing when Back traverses a child document without a parent popstate', () => {
    vi.useFakeTimers();
    try {
      const history = { pushState: vi.fn(), back: vi.fn() };
      const changed = vi.fn();
      const routing = new CanvasRouting(history, changed);
      routing.open(route, origin + '/maps/205', null);
      routing.close();
      routing.close();
      expect(history.back).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(300);
      expect(history.back).toHaveBeenCalledTimes(2);
      routing.pop({ wfCanvas: route }, origin);
      vi.advanceTimersByTime(300);
      expect(history.back).toHaveBeenCalledTimes(3);
      routing.pop(null, origin);
      expect(changed).toHaveBeenLastCalledWith(null);
      vi.advanceTimersByTime(1000);
      expect(history.back).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it('adds exactly one entry and consumes Back/Forward without redrawing the map', () => {
    const history = { pushState: vi.fn(), back: vi.fn() },
      changed = vi.fn();
    const routing = new CanvasRouting(history, changed);
    routing.open(route, origin + '/repos/octo/repo/maps/205?ticket=207&view=map', { map: 205 });
    expect(history.pushState).toHaveBeenCalledTimes(1);
    expect(history.pushState.mock.calls[0]?.[0]).toEqual({ map: 205, wfCanvas: route });
    const href = String(history.pushState.mock.calls[0]?.[2]);
    expect(new URL(href, origin).searchParams.get('ticket')).toBe('207');
    expect(new URL(href, origin).searchParams.get('canvas')).toBe(route.url);
    routing.open(route, origin, null);
    expect(history.pushState).toHaveBeenCalledTimes(1);
    routing.close();
    routing.close();
    expect(history.back).toHaveBeenCalledOnce();
    expect(routing.pop(null, origin)).toBe(true);
    expect(changed).toHaveBeenLastCalledWith(null);
    expect(routing.pop(null, origin)).toBe(false);
    expect(routing.pop({ wfCanvas: route }, origin)).toBe(true);
    expect(changed).toHaveBeenLastCalledWith(route);
  });
  it('rejects external, traversal, malformed and non-prototype viewer routes', () => {
    for (const url of [
      'https://attacker.test/proto/octo/repo/prototype%2F207/a.html',
      '/api/shutdown',
      '/proto/octo/repo/main/a.html',
      '/proto/octo/repo/prototype%2F207/%2e%2e/api',
    ]) {
      expect(readCanvasRoute({ ...route, url }, origin)).toBeNull();
    }
    expect(readCanvasRoute({ ...route, github: 'javascript:alert(1)' }, origin)).toBeNull();
  });
  it('opens a decided variant screenshot in the viewer, not as a page the window cannot leave', () => {
    const url = '/proto-shot/octo/repo/207-B.jpg';
    expect(readCanvasRoute({ ...route, url }, origin)?.url).toBe(url);
    for (const bad of ['/proto-shot/octo/repo/207-B.html', '/proto-shot/octo/repo/a/207-B.jpg']) expect(readCanvasRoute({ ...route, url: bad }, origin)).toBeNull();
  });
  it('keeps focus out of a bare picture, so Escape still reaches the viewer', () => {
    expect(canvasFrameHtml({ ...route, url: '/proto-shot/octo/repo/207-B.jpg' })).toContain('class="vw-frame is-picture" tabindex="-1"');
    expect(canvasFrameHtml({ ...route, url: '/proto/octo/repo/prototype%2F207/shots/b.PNG?v=1' })).toContain('is-picture');
    expect(canvasFrameHtml(route)).toContain('class="vw-frame"');
    expect(canvasFrameHtml(route)).not.toContain('tabindex');
  });
  it('styles a picture frame so it never takes a click', async () => {
    const { readFile } = await import('node:fs/promises');
    const css = await readFile(`${process.cwd()}/src/ui/styles.css`, 'utf8');
    expect(/\.vw-frame\.is-picture \{[^}]*pointer-events: none/.exec(css)).not.toBeNull();
  });
});

describe('approved ACF4 shell', () => {
  it('renders hostile canvas metadata as text without executable HTML', async () => {
    const browser = new Window();
    try {
      const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
      setTrustedHtml(browser.document.body, canvasToolbarHtml({ ...route, title: hostile }, 'full', [{ id: hostile, title: hostile, options: [{ id: hostile, name: hostile, file: null }] }], hostile, hostile, 'dom', true));
      expect(browser.document.querySelector('script, img, [onerror], [onclick]')).toBeNull();
      expect(browser.document.querySelector('.vw-title-t')?.textContent).toBe(hostile);
      expect(browser.document.querySelector('[data-go]:not([data-go=""])')?.getAttribute('data-go')).toBe(hostile);
    } finally {
      await browser.happyDOM.abort();
    }
  });
  it('creates the viewer iframe with only the existing opaque-origin sandbox capability', () => {
    const html = canvasFrameHtml({ ...route, title: 'Untrusted <title>' });
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain(`allow="focus-without-user-activation 'none'"`);
    expect(html).not.toMatch(/allow-same-origin|allow-popups|allow-top-navigation/);
    expect(html).toContain('Untrusted &lt;title&gt;');
    expect(html).toContain(`src="${route.url}"`);
  });
  it('opens the exact query variant and falls back to its path for older config metadata', () => {
    const pages = [
      {
        id: 'round-4',
        title: 'Round 4',
        options: [
          { id: 'AC', name: 'Auto', file: '/proto/o/r/prototype%2F163/start-ac.html?phase=confirm&auto=1' },
          { id: 'B', name: 'Final', file: '/proto/o/r/prototype%2F163/start-final.html?phase=confirm' },
          { id: 'B-running', name: 'Running', file: '/proto/o/r/prototype%2F163/start-final.html?phase=running' },
        ],
      },
    ];
    expect(canvasOptionForFile(pages, '/proto/o/r/prototype%2F163/start-ac.html')).toEqual({ page: 'round-4', option: 'AC' });
    expect(canvasOptionForFile(pages, '/proto/o/r/prototype%2F163/start-final.html?phase=running')).toEqual({
      page: 'round-4',
      option: 'B-running',
    });
    expect(canvasOptionForFile(pages, '/proto/other.html')).toBeNull();
  });
  it('uses the page as well as the option ID when IDs repeat', () => {
    const pages = [
      { id: 'light', title: 'Light', options: [{ id: 'D', name: 'D', file: '/same.html' }] },
      { id: 'dark', title: 'Dark', options: [{ id: 'D', name: 'D', file: '/same.html' }] },
    ];
    expect(canvasOptionForAddress(pages, 'dark', 'D')).toEqual({ page: 'dark', option: 'D' });
    expect(canvasOptionForAddress(pages, 'missing', 'D')).toBeNull();
    expect(canvasOptionForAddressOrFile(pages, 'missing', 'D', '/same.html')).toBeNull();
    expect(canvasOptionForAddressOrFile(pages.slice(1), 'missing', 'D', '/same.html')).toEqual({ page: 'dark', option: 'D' });
    expect(canvasOptionForAddressOrFile(pages, 'dark', 'D', '/same.html')).toEqual({ page: 'dark', option: 'D' });
  });
  it('keeps the same size control and only offers GitHub at full window and pane', () => {
    const pages = [
      {
        id: 'directions',
        title: 'Directions',
        options: [
          { id: 'A', name: 'Overlay', file: null },
          { id: 'B', name: 'Pane', file: null },
        ],
      },
    ];
    for (const size of ['full', 'pane', 'float'] as const) {
      const html = canvasToolbarHtml(route, size, pages, 'directions', 'B', 'dom', false);
      expect(html.match(/aria-label="Canvas size"/g)).toHaveLength(1);
      expect(html).toContain('Previous option');
      expect(html).toContain('Next option');
      expect(html).toContain('data-go=""');
      expect(html).toContain('data-go="B"');
      expect(html.includes('Open the branch on GitHub')).toBe(size !== 'float');
    }
  });
  it('wraps the option tabs in a strip whose scroll buttons stay out of the tab order', () => {
    const options = Array.from({ length: 18 }, (_, index) => ({ id: `O${String(index)}`, name: `Option ${String(index)}`, file: null }));
    const browser = new Window();
    setTrustedHtml(browser.document.body, canvasToolbarHtml(route, 'full', [{ id: 'many', title: 'Many', options }], 'many', 'O9', 'dom', false));
    const strip = browser.document.querySelector('.vw-strip')!;
    const tabs = strip.querySelector('.vw-options')!;
    expect([...strip.children].map((el) => el.getAttribute('data-scroll') ?? el.className)).toEqual(['-1', 'segmented vw-options', '1']);
    expect(tabs.querySelectorAll('[data-go]')).toHaveLength(19);
    for (const button of strip.querySelectorAll('[data-scroll]')) {
      expect(button.getAttribute('tabindex')).toBe('-1');
      expect(button.getAttribute('aria-hidden')).toBe('true');
    }
    // The size switch and close button follow the strip rather than sitting inside it.
    expect(strip.querySelector('[data-size], [data-close]')).toBeNull();
    expect(browser.document.querySelectorAll('[data-size]')).toHaveLength(3);
  });
  it('reports which ends of the option strip hide options', () => {
    expect(stripEdges(0, 400, 400)).toEqual({ start: false, end: false });
    expect(stripEdges(0, 400, 900)).toEqual({ start: false, end: true });
    expect(stripEdges(250, 400, 900)).toEqual({ start: true, end: true });
    expect(stripEdges(500, 400, 900)).toEqual({ start: true, end: false });
    // Subpixel widths do not leave a fade on a strip that fits.
    expect(stripEdges(0.5, 400, 400.6)).toEqual({ start: false, end: false });
  });
  it('scrolls the open option fully into view, clear of the fade, and no further', () => {
    // Already visible: stays put.
    expect(revealScroll(100, 400, 200, 60, 36)).toBe(100);
    // Past the right edge: just far enough that it ends a fade-width inside.
    expect(revealScroll(0, 400, 700, 60, 36)).toBe(396);
    // Before the left edge: starts a fade-width inside, never below zero.
    expect(revealScroll(500, 400, 300, 60, 36)).toBe(264);
    expect(revealScroll(500, 400, 10, 60, 36)).toBe(0);
  });
  it.each(['nw', 'ne', 'sw', 'se'])('resizes %s while retaining the opposite corner', (corner) => {
    const start = { left: 400, top: 300, width: 560, height: 380 };
    const next = floatGeometry(start, corner, 20, 30, 1320, 860);
    if (corner.includes('w')) expect(next.left + next.width).toBe(start.left + start.width);
    else expect(next.left).toBe(start.left);
    if (corner.includes('n')) expect(next.top + next.height).toBe(start.top + start.height);
    else expect(next.top).toBe(start.top);
    expect(next.width).not.toBe(start.width);
    expect(next.height).not.toBe(start.height);
    const small = floatGeometry(start, corner, corner.includes('w') ? 2000 : -2000, corner.includes('n') ? 2000 : -2000, 1320, 860);
    expect(small.width).toBe(360);
    expect(small.height).toBe(240);
  });
  it('moves and clamps floating geometry to the visible viewport', () => {
    expect(floatGeometry({ left: 400, top: 300, width: 560, height: 380 }, null, 2000, 2000, 1320, 860)).toEqual({
      left: 760,
      top: 480,
      width: 560,
      height: 380,
    });
  });
  it('routes tile, board and ticket-panel entry metadata to the immutable board', () => {
    const prototype: Prototype = {
      branch: 'prototype/207',
      sha: 'a'.repeat(40),
      ticketNumber: 207,
      mapNumber: 205,
      url: route.github,
      preview: 'prototypes/canvas/index.html',
      updatedAt: null,
      files: [],
      openable: [],
      verdict: null,
    };
    const attrs = canvasEntryAttrs('octo/repo', prototype, '<Canvas>', '/proto/option.html');
    expect(attrs).toContain('data-canvas-url="/proto/octo/repo/prototype%2F207/' + prototype.sha);
    expect(attrs).toContain('&lt;Canvas&gt;');
    expect(attrs).toContain('data-canvas-file="/proto/option.html"');
    expect(attrs).not.toContain('target="_blank"');
  });
});

describe('untrusted canvas messages', () => {
  it('accepts only the viewer protocol and validates nested page/options', () => {
    expect(readCanvasMessage({ wf: 1, type: 'state', page: 'directions', option: 'B', presenting: true })).not.toBeNull();
    expect(
      readCanvasMessage({
        wf: 1,
        type: 'ready',
        source: 'dom',
        pages: [{ id: 'p', title: 'P', options: [{ id: 'A', name: 'A', file: null }] }],
      }),
    ).not.toBeNull();
    for (const value of [
      null,
      [],
      { wf: 1, type: 'fetch', url: '/api/shutdown' },
      { wf: 1, type: 'ready', source: 'dom', pages: [{ id: 'p', options: [] }] },
      { wf: 1, type: 'state', page: {}, option: null, presenting: true },
      { wf: 2, type: 'key', key: 'Escape' },
    ])
      expect(readCanvasMessage(value)).toBeNull();
  });
});

describe('pin and note messages and routes (#213)', () => {
  it('checks every hit and layout field the prototype sends', () => {
    const rect = { left: 1, top: 2, width: 3, height: 4 };
    const hit = { wf: 1, type: 'hit', requestId: 3, x: 0.2, y: 0.4, name: 'Continue card', selector: '#go', color: '#2f6fd0', rect };
    expect(readCanvasMessage(hit)).toEqual(hit);
    expect(readCanvasMessage({ wf: 1, type: 'hit', requestId: 3, miss: true })).toEqual({ wf: 1, type: 'hit', requestId: 3, miss: true });
    expect(readCanvasMessage({ ...hit, palette: [['#ffffff', 'Page'], ['red', 'Bad'], ['#000000', 9]] })).toMatchObject({ palette: [['#ffffff', 'Page']] });
    expect(readCanvasMessage({ wf: 1, type: 'layout', marks: [{ id: 1, rect }, { id: 2, rect: null }], viewport: rect })).not.toBeNull();
    expect(readCanvasMessage({ wf: 1, type: 'targets', items: [{ name: 'Card', selector: '#card', rect }] })).not.toBeNull();
    expect(readCanvasMessage({ wf: 1, type: 'targets', items: [{ name: 'Card', rect }] })).toBeNull();
    expect(readCanvasMessage({ wf: 1, type: 'key', key: 'E' })).toEqual({ wf: 1, type: 'key', key: 'E' });
    expect(readCanvasMessage({ wf: 1, type: 'key', key: 'Ctrl+Alt+X' })).toEqual({ wf: 1, type: 'key', key: 'Ctrl+Alt+X' });
    expect(readCanvasMessage({ wf: 1, type: 'key', key: 'Meta+X' })).toBeNull();
    expect(readCanvasMessage({ wf: 1, type: 'key', key: 'ctrl+x' })).toBeNull();
    expect(readCanvasMessage({ wf: 1, type: 'targets', items: [{ name: 'Card', selector: '#card', rect: { left: 1 } }] })).toBeNull();
    for (const value of [
      { ...hit, color: 'red; background:url(x)' },
      { ...hit, x: Number.NaN },
      { ...hit, name: 'x'.repeat(201) },
      { ...hit, rect: { left: 1 } },
      { ...hit, requestId: '3' },
      { wf: 1, type: 'layout', marks: [{ id: 1, rect: { left: 'x' } }], viewport: rect },
      { wf: 1, type: 'layout', marks: Array.from({ length: 501 }, (_, id) => ({ id, rect: null })), viewport: rect },
    ])
      expect(readCanvasMessage(value)).toBeNull();
  });
  it('keeps the containers around a hit, and drops a malformed chain but not the hit', () => {
    const rect = { left: 1, top: 2, width: 3, height: 4 };
    const hit = { wf: 1, type: 'hit', requestId: 3, x: 0.2, y: 0.4, name: 'Alpha map', selector: '#title', color: '#2f6fd0', rect };
    const chain = [
      { name: 'Alpha map 3 tickets', selector: '#row', rect: { left: 0, top: 0, width: 10, height: 10 } },
      { name: 'Recent maps', selector: '#rows', rect: { left: 0, top: 0, width: 20, height: 40 } },
    ];
    expect(readCanvasMessage({ ...hit, chain })).toEqual({ ...hit, chain });
    // Only the three fields travel on.
    expect(readCanvasMessage({ ...hit, chain: [{ ...chain[0], extra: '<b>' }] })).toEqual({ ...hit, chain: [chain[0]] });
    for (const bad of [
      [{ ...chain[0], rect: { left: 1 } }],
      [{ ...chain[0], name: 'x'.repeat(201) }],
      [{ ...chain[0], selector: 'x'.repeat(2001) }],
      [{ ...chain[0], selector: '' }],
      [{ ...chain[0], name: null }],
      [null],
      Array.from({ length: 13 }, () => chain[0]),
      'chain',
    ])
      expect(readCanvasMessage({ ...hit, chain: bad })).toEqual(hit);
  });
  it('carries the ticket, pick ticket and variants from the entry to the viewer route', () => {
    const prototype: Prototype = {
      branch: 'prototype/207',
      sha: 'a'.repeat(40),
      ticketNumber: 207,
      mapNumber: 205,
      url: route.github,
      preview: 'prototypes/canvas/index.html',
      updatedAt: null,
      files: [],
      openable: [],
      verdict: null,
    };
    const browser = new Window();
    const link = browser.document.createElement('a');
    const attrs = canvasEntryAttrs('octo/repo', prototype, 'Canvas', null, null, { pick: 208, page: 'round-2', variant: 'B', variants: [{ id: 'B', name: '<Split>' }] });
    for (const [, name, value] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) link.setAttribute(name!, value!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'));
    const read = readCanvasRoute(canvasEntryRoute(link.dataset as unknown as DOMStringMap, link.dataset['canvasUrl']), origin);
    expect(read).toMatchObject({ ticket: 207, pick: 208, page: 'round-2', variant: 'B', variants: [{ id: 'B', name: '<Split>' }] });
    expect(readCanvasRoute({ ...route, ticket: -1, pick: 1.5, variants: 'x' }, origin)).toEqual(readCanvasRoute(route, origin));
  });
});
