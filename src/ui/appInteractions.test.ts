import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ModelCatalog, ModelChoice } from '../models.js';
import { parseRepoPagePath } from '../repoRoutes.js';
import { STATE_STYLE } from './chrome.js';
import { rememberControlFocus } from './controlFocus.js';
import { effortSelectHtml, findModel, liveChoice, modelSelectHtml, readChoice } from './models.js';
import { escapeHtml } from './markdown.js';
import { setTrustedHtml, insertTrustedHtml } from './trustedHtml.js';
import { boxAround, fitZoom, largestWorkGroup, workCards, workOffScreen, workPointersHtml } from './workView.js';
import { prototypeFileUrl } from '../prototypes.js';
import { archivedMapCardHtml } from './archive.js';
import { mountCanvasViewer } from './canvasViewer.js';
import { prototypeTileHtml } from './prototypeTile.js';

const source = readFileSync(new URL('./app.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('app.ts', source, ts.ScriptTarget.Latest, true);

/** Execute the production functions and listener registrations without booting unrelated services. */
function bindings(context: Record<string, unknown>, names: string[], listeners: string[] = []): void {
  Object.assign(context, { setTrustedHtml, insertTrustedHtml });
  const snippets = parsed.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return names.includes(statement.name?.text ?? '');
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
    const call = statement.expression;
    if (!ts.isPropertyAccessExpression(call.expression)) return false;
    if (call.expression.name.text === 'observe') return listeners.includes(call.expression.expression.getText(parsed).startsWith('new ResizeObserver') ? 'ResizeObserver' : '');
    if (call.expression.name.text !== 'addEventListener') return false;
    const event = call.arguments[0];
    return event !== undefined && ts.isStringLiteral(event) && listeners.includes(`${call.expression.expression.getText(parsed)}:${event.text}`);
  }).map((statement) => statement.getText(parsed)).join('\n');
  runInNewContext(ts.transpileModule(snippets, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.None } }).outputText, context);
}

const catalog: ModelCatalog = { providers: [{
  instanceId: 'codex', name: 'Codex', ready: true,
  models: [
    { slug: 'default', name: 'Default', isDefault: true, effort: null },
    { slug: 'chosen', name: 'Chosen', isDefault: false, effort: { id: 'reasoning_effort', label: 'Effort', defaultValue: 'low', options: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] } },
  ],
}] };

describe('automatic map syncing', () => {
  function fixture() {
    const map = { number: 205 };
    const snapshot = { maps: [map], fetchedAt: '2026-10-07T12:00:00Z' };
    const context: Record<string, unknown> = {
      loadInFlight: null, loadMode: null, loadMapNumber: null, lastCheckedAt: null, backgroundSyncFailed: false, snapshot,
      console: { warn: vi.fn() },
      pageRoute: { repo: 'owner/repo', mapNumber: 205 }, view: 'map', selected: 210,
      window: { location: { pathname: '/repos/owner/repo/maps/205' } }, URLSearchParams,
      Date: { now: () => 123_456, parse: Date.parse },
      scopedApiPath: () => '/api/repos/owner/repo/snapshot',
      routeData: () => ({ peek: () => null }), parseRepoPagePath: () => ({ mapNumber: 205 }),
      readRouteJson: vi.fn(async () => snapshot), applySnapshot: vi.fn(),
      currentMap: () => map, ticketAt: () => ({ type: 'prototype' }), prototypesFor: vi.fn(),
      autoMaps: { refresh: vi.fn(async () => undefined) },
      planningHandOffId: null, workspaceAsked: true, initialRouteTicketPending: false,
      syncedButton: () => ({}), setSyncedBusy: vi.fn(), toast: vi.fn(),
      setSyncedLabel: vi.fn(), syncedLabel: (age: number) => String(age),
    };
    bindings(context, ['load', 'renderSynced']);
    return context;
  }

  it('checks the open prototype automatically and records the successful check time', async () => {
    const context = fixture();
    expect(await (context['load'] as (mode: string) => Promise<boolean>)('background')).toBe(true);
    expect(context['readRouteJson']).toHaveBeenCalledWith('/api/repos/owner/repo/snapshot?check=1&map=205', true);
    expect(context['prototypesFor']).toHaveBeenCalledWith({ number: 205 }, false, true);
    expect(context['lastCheckedAt']).toBe(123_456);
    (context['renderSynced'] as () => void)();
    expect(context['setSyncedLabel']).toHaveBeenCalledWith({}, '0');
  });

  it('retains the last successful sync time on failure and leaves ordinary ticket views alone', async () => {
    const context = fixture();
    context['ticketAt'] = () => ({ type: 'task' });
    await (context['load'] as (mode: string) => Promise<boolean>)('background');
    expect(context['prototypesFor']).not.toHaveBeenCalled();
    context['readRouteJson'] = vi.fn(async () => { throw new Error('offline'); });
    expect(await (context['load'] as (mode: string) => Promise<boolean>)('background')).toBe(false);
    expect(context['lastCheckedAt']).toBe(123_456);
    expect(context['toast']).not.toHaveBeenCalled();
    expect((context['console'] as { warn: unknown }).warn).toHaveBeenCalledOnce();
  });

  it('logs one diagnostic per outage and allows a new diagnostic after recovery', async () => {
    const context = fixture();
    const load = context['load'] as (mode: string) => Promise<boolean>;
    const read = context['readRouteJson'];
    context['readRouteJson'] = vi.fn(async () => { throw new Error('offline'); });
    await load('background');
    await load('background');
    const warn = (context['console'] as { warn: unknown }).warn;
    expect(warn).toHaveBeenCalledOnce();
    context['readRouteJson'] = read;
    await load('background');
    expect(context['backgroundSyncFailed']).toBe(false);
    context['readRouteJson'] = vi.fn(async () => { throw new Error('offline again'); });
    await load('background');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(context['toast']).not.toHaveBeenCalled();
  });

  it('checks the newly opened map after a read for the previous map finishes', async () => {
    const context = fixture();
    let finish!: () => void;
    context['loadMode'] = 'background';
    context['loadMapNumber'] = 205;
    context['loadInFlight'] = new Promise<boolean>((resolve) => { finish = () => resolve(true); }).then(() => {
      context['loadInFlight'] = null;
      context['loadMode'] = null;
      return true;
    });
    context['parseRepoPagePath'] = () => ({ mapNumber: 217 });
    const switched = (context['load'] as (mode: string) => Promise<boolean>)('background');
    expect(context['readRouteJson']).not.toHaveBeenCalled();
    finish();
    await switched;
    expect(context['readRouteJson']).toHaveBeenCalledWith('/api/repos/owner/repo/snapshot?check=1&map=217', true);
  });

  it('does not repaint the destination or advance its freshness with the previous map response', async () => {
    const context = fixture();
    const load = context['load'] as (mode: string) => Promise<boolean>;
    let finishOld!: (value: unknown) => void;
    let finishNew!: (value: unknown) => void;
    const read = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishNew = resolve; }));
    context['readRouteJson'] = read;
    const previous = load('background');
    context['parseRepoPagePath'] = () => ({ mapNumber: 217 });
    const destination = load('background');
    finishOld({ repo: 'owner/repo', maps: [{ number: 205 }], fetchedAt: 'old' });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(context['applySnapshot']).not.toHaveBeenCalled();
    expect(context['lastCheckedAt']).toBeNull();
    expect(context['prototypesFor']).not.toHaveBeenCalled();
    const next = { repo: 'owner/repo', maps: [{ number: 217 }], fetchedAt: 'new' };
    finishNew(next);
    await Promise.all([previous, destination]);
    expect(context['applySnapshot']).toHaveBeenCalledExactlyOnceWith(next, false);
    expect(context['lastCheckedAt']).toBe(123_456);
  });

  it('propagates a queued destination failure to the original automatic refresh', async () => {
    const context = fixture();
    const load = context['load'] as (mode: string) => Promise<boolean>;
    let finishOld!: (value: unknown) => void;
    let failNew!: (error: Error) => void;
    const read = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { failNew = reject; }));
    context['readRouteJson'] = read;
    const previous = load('background');
    context['parseRepoPagePath'] = () => ({ mapNumber: 217 });
    const destination = load('background');
    finishOld({ maps: [{ number: 205 }] });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    failNew(new Error('destination offline'));
    expect(await previous).toBe(false);
    expect(await destination).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(context['lastCheckedAt']).toBeNull();
  });

  it('refreshes a cached prototype without overlap and retains it when the check fails', async () => {
    const map = { number: 205 };
    const old = [{ title: 'Original' }];
    let resolve!: (value: unknown) => void;
    const readRouteJson = vi.fn(() => new Promise((next) => { resolve = next; }));
    const context: Record<string, unknown> = {
      prototypeLoads: new Map([[205, { status: 'ready', list: old }]]), prototypeRequests: new Set(),
      scopedApiPath: () => '/api/repos/owner/repo/prototypes', repoName: () => 'owner/repo',
      routeData: () => ({ peek: () => null }), readRouteJson,
      currentMap: () => map, view: 'map', navigation: { setPrototypeCount: vi.fn() },
      renderTicketPrototype: vi.fn(), renderPrototypes: vi.fn(), toast: vi.fn(),
      changedPrototypeNotifications: vi.fn(() => []), publishNotification: vi.fn(),
    };
    bindings(context, ['prototypesFor']);
    const refresh = context['prototypesFor'] as (map: unknown, force: boolean, background: boolean) => unknown;
    refresh(map, false, true);
    refresh(map, false, true);
    expect(readRouteJson).toHaveBeenCalledTimes(1);
    expect(readRouteJson).toHaveBeenCalledWith('/api/repos/owner/repo/prototypes?map=205', true);
    const next = [{ title: 'Updated' }];
    resolve(next);
    const loads = context['prototypeLoads'] as Map<number, { status: string; list: unknown }>;
    await vi.waitFor(() => expect(loads.get(205)?.list).toBe(next));
    expect(loads.get(205)?.status).toBe('ready');
    context['readRouteJson'] = vi.fn(async () => { throw new Error('offline'); });
    refresh(map, false, true);
    await vi.waitFor(() => expect((context['prototypeRequests'] as Set<number>).size).toBe(0));
    expect(loads.get(205)?.status).toBe('ready');
    expect(loads.get(205)?.list).toBe(next);
    expect(context['toast']).not.toHaveBeenCalled();
  });

  it('keeps the mounted map and prototype preview when a check changes only the read time', () => {
    const before = { repo: 'owner/repo', maps: [{ number: 205 }], fetchedAt: '2026-10-07T12:00:00Z' };
    const context: Record<string, unknown> = {
      snapshot: before, notifyNewStalls: vi.fn(), mapEventInbox: { reconcileSnapshot: vi.fn() },
      renderSynced: vi.fn(), flushPendingMapEvents: vi.fn(), render: vi.fn(),
    };
    bindings(context, ['applySnapshot']);
    const after = { ...before, fetchedAt: '2026-10-07T12:01:00Z' };
    (context['applySnapshot'] as (snapshot: unknown, initial: boolean) => void)(after, false);
    expect(context['snapshot']).toBe(after);
    expect(context['render']).not.toHaveBeenCalled();
    expect(context['renderSynced']).toHaveBeenCalledOnce();
    expect(context['flushPendingMapEvents']).toHaveBeenCalledOnce();
  });
});

describe('map switching without reloading the page', () => {
  function fixture() {
    const maps = [
      { number: 205, ticketsLoaded: true, tickets: [{ number: 210 }] },
      { number: 217, ticketsLoaded: true, tickets: [{ number: 225 }] },
    ];
    const location = { href: 'http://localhost/repos/owner/repo/maps/205', origin: 'http://localhost', pathname: '/repos/owner/repo/maps/205', search: '', replace: vi.fn() };
    const context: Record<string, unknown> = {
      URL, URLSearchParams, parseRepoPagePath, repoPath: () => '/repos/owner/repo', window: { location },
      snapshot: { repo: 'owner/repo', maps }, activeMap: 0,
      canvasViewer: { isOpen: () => false },
      history: { pushState: vi.fn((_state, _title, href: string) => {
        const url = new URL(href, location.href);
        Object.assign(location, { href: url.href, pathname: url.pathname, search: url.search });
      }) },
      currentMap: () => maps[context['activeMap'] as number],
      planningHandOffId: null, planningHandOff: null, filter: 'claimed', query: 'old search', hovered: 210,
      els: { search: { value: 'old search' } }, paintZoom: vi.fn(), homedMap: 205, placedMap: 205, selected: 210,
      canvasPlaces: new Map<number, unknown>([[205, 'fit'], [217, 'fit']]),
      allTickets: (map: { tickets: unknown[] }) => map.tickets, rememberMapOpen: vi.fn(),
      viewFromQuery: (value: string) => value ?? 'map', hideCard: vi.fn(),
      navigation: { setSnapshot: vi.fn(), setActiveView: vi.fn() }, render: vi.fn(),
      load: vi.fn(async () => true), loadPlanningHandoff: vi.fn(),
    };
    bindings(context, ['navigateMap', 'applyMapRoute', 'placeAgain']);
    return { context, maps, location, navigate: context['navigateMap'] as (href: string) => boolean };
  }

  it('paints the cached destination immediately, keeps the shell and checks in the background', () => {
    const { context, navigate } = fixture();
    expect(navigate('/repos/owner/repo/maps/217?view=table&ticket=225')).toBe(true);
    expect(context['activeMap']).toBe(1);
    expect(context['selected']).toBe(225);
    expect(context['view']).toBe('table');
    expect(context['filter']).toBeNull();
    expect(context['query']).toBe('');
    expect(context['render']).toHaveBeenCalledOnce();
    expect(context['load']).toHaveBeenCalledWith('background');
  });

  it('keeps where a map was left, unless the link names a ticket', () => {
    const { context, navigate } = fixture();
    const places = context['canvasPlaces'] as Map<number, unknown>;
    navigate('/repos/owner/repo/maps/217');
    expect(places.has(217)).toBe(true);
    expect(context['placedMap']).toBeNull();
    context['homedMap'] = 217;
    navigate('/repos/owner/repo/maps/217?ticket=225');
    expect(places.has(217)).toBe(false);
    expect(context['homedMap']).toBeNull();
  });

  it('reads unloaded ticket details and restores the previous map on browser Back', () => {
    const { context, maps, location, navigate } = fixture();
    maps[1]!.ticketsLoaded = false;
    maps[1]!.tickets = [];
    navigate('/repos/owner/repo/maps/217?ticket=225');
    expect(context['initialRouteTicketPending']).toBe(true);
    expect(context['routedTicketNumber']).toBe(225);
    expect(context['load']).toHaveBeenCalledExactlyOnceWith('initial');
    Object.assign(location, { pathname: '/repos/owner/repo/maps/205', search: '?ticket=210' });
    (context['applyMapRoute'] as () => void)();
    expect(context['activeMap']).toBe(0);
    expect(context['selected']).toBe(210);
    expect(context['load']).toHaveBeenLastCalledWith('background');
    expect(context['load']).toHaveBeenCalledTimes(2);
  });

  it('reconciles a removed historical map with the repository route', () => {
    const { context, maps, location } = fixture();
    maps.splice(0, 1);
    Object.assign(location, { pathname: '/repos/owner/repo/maps/205' });
    (context['applyMapRoute'] as () => void)();
    expect(location.replace).toHaveBeenCalledExactlyOnceWith('/repos/owner/repo');
    expect(context['render']).not.toHaveBeenCalled();
    expect(context['load']).not.toHaveBeenCalled();
  });

  it.each(['/repos/another/repo/maps/205', '/repos/owner/repo', '/repos/owner/repo/maps/999', 'https://other.test/repos/owner/repo/maps/205'])(
    'keeps ordinary navigation for %s', (href) => {
      const { context, navigate } = fixture();
      expect(navigate(href)).toBe(false);
      expect(context['render']).not.toHaveBeenCalled();
      expect(context['load']).not.toHaveBeenCalled();
    },
  );
});

describe('placing a newly opened map', () => {
  function fixture(over: Record<string, unknown> = {}) {
    const context: Record<string, unknown> = {
      currentMap: () => ({ number: 217 }), homedMap: 217, placedMap: null, selected: null,
      els: { canvasWrap: { hidden: false } }, canvasPlaces: new Map(), drawn: { cards: [{ number: 225 }], work: [] },
      boxAround: (cards: unknown) => cards,
      showWork: vi.fn(), showWholeMap: vi.fn(), centreCanvas: vi.fn(), centreBox: vi.fn(), settleCanvas: vi.fn(),
      ...over,
    };
    bindings(context, ['placeCanvas']);
    (context['placeCanvas'] as () => void)();
    return context;
  }

  it('opens on the work', () => {
    expect(fixture()['showWork']).toHaveBeenCalledOnce();
  });

  it('opens on a linked ticket instead', () => {
    const context = fixture({ selected: 225 });
    expect(context['centreBox']).toHaveBeenCalledWith([{ number: 225 }], 1);
    expect(context['showWork']).not.toHaveBeenCalled();
  });

  it('goes back to where the map was left', () => {
    const context = fixture({ canvasPlaces: new Map([[217, { zoom: 0.8, x: 10, y: 20 }]]) });
    expect(context['centreCanvas']).toHaveBeenCalledWith(10, 20, 0.8);
    expect(context['showWork']).not.toHaveBeenCalled();
    expect(fixture({ canvasPlaces: new Map([[217, 'fit']]) })['showWholeMap']).toHaveBeenCalledOnce();
  });

  it('waits when the table took over, and leaves another map alone', () => {
    const table = fixture({ els: { canvasWrap: { hidden: true } } });
    expect(table['homedMap']).toBeNull();
    expect(table['showWork']).not.toHaveBeenCalled();
    expect(fixture({ homedMap: 205 })['showWork']).not.toHaveBeenCalled();
  });
});

class SelectFixture {
  constructor(public id: string, public value: string) {}
}

afterEach(() => vi.unstubAllGlobals());

describe('ticket model choices across actual inspector redraws', () => {
  function fixture() {
    let listener: ((event: { target: SelectFixture }) => void) | undefined;
    const controls = new Map<string, SelectFixture>();
    const inspector = { innerHTML: '', querySelector: () => null, addEventListener: (_event: string, callback: typeof listener) => { listener = callback; } };
    const context: Record<string, unknown> = {
      selected: 11, inspectorTab: 'ticket', ticketModelChoices: new Map<string, ModelChoice | null>(),
      repoName: () => 'owner/repo', currentMap: () => ({}), ticketAt: (_map: unknown, number: number) => ({ number }),
      currentCatalog: () => ({ status: 'ready', catalog }), tierDefaults: () => ({ mid: { instanceId: 'codex', model: 'default' } }),
      liveChoice, modelSelectHtml, effortSelectHtml, findModel, readChoice,
      HTMLSelectElement: SelectFixture, document: { getElementById: (id: string) => controls.get(id) ?? null },
      els: { inspector }, rememberControlFocus: () => () => undefined,
      tabAttrs: () => '', tabPanelAttrs: () => '', fitPrototypeThumbs: () => undefined,
      ticketHtml: () => (context['ticketPickerHtml'] as (tier: string) => string)('mid'),
      briefHtml: () => '', refreshEffort: () => undefined,
    };
    bindings(context, ['ticketChoiceKey', 'ticketPickerHtml', 'pickedModel', 'renderInspector'], ['els.inspector:change']);
    const change = (id: string, value: string): void => {
      const control = new SelectFixture(id, value);
      controls.set(id, control);
      listener?.({ target: control });
    };
    const redraw = (): string => {
      (context['renderInspector'] as () => void)();
      return inspector.innerHTML;
    };
    return { context, change, redraw };
  }

  it('keeps an explicitly chosen model and effort through repeated redraws, isolated to its ticket', () => {
    const app = fixture();
    app.change('ticket-model', 'codex::chosen');
    app.change('ticket-effort', 'high');
    for (let count = 0; count < 2; count += 1) {
      const html = app.redraw();
      expect(html).toContain('value="codex::chosen" selected');
      expect(html).toContain('value="high" selected');
    }
    app.context['selected'] = 12;
    expect(app.redraw()).toContain('value="codex::default" selected');
    app.context['selected'] = 11;
    expect(app.redraw()).toContain('value="codex::chosen" selected');
  });

  it('keeps an explicit T3 Code default instead of replacing it with the tier model', () => {
    const app = fixture();
    app.change('ticket-model', '');
    expect(app.redraw()).toContain('<option value="" selected>T3 Code default</option>');
  });
});

class ElementFixture {
  isConnected = true;
  tagName = 'BUTTON';
  scrollTop = 37;
  focusOptions: FocusOptions | undefined;
  children: ElementFixture[] = [];
  ownerDocument: { activeElement: ElementFixture | null };
  attributes = new Map<string, string>();
  constructor(document: { activeElement: ElementFixture | null }, attributes: Record<string, string> = {}) {
    this.ownerDocument = document;
    this.attributes = new Map(Object.entries(attributes));
  }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  getAttributeNames(): string[] { return [...this.attributes.keys()]; }
  contains(element: ElementFixture): boolean { return this.children.includes(element); }
  querySelectorAll(): ElementFixture[] { return this.children; }
  querySelector(): null { return null; }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  focus(options?: FocusOptions): void { this.ownerDocument.activeElement = this; this.focusOptions = options; }
  set innerHTML(_html: string) {
    const active = this.ownerDocument.activeElement;
    for (const element of this.children) element.isConnected = false;
    this.children = this.children.map((element) => new ElementFixture(this.ownerDocument, Object.fromEntries(element.attributes)));
    if (active !== null && !active.isConnected) this.ownerDocument.activeElement = null;
  }
}

describe('focus through the production redraw paths', () => {
  it('restores the same card during the periodic full graph redraw', () => {
    vi.stubGlobal('HTMLElement', ElementFixture);
    const document = { activeElement: null as ElementFixture | null };
    const nodes = new ElementFixture(document);
    const original = new ElementFixture(document, { 'data-number': '11' });
    nodes.children = [original];
    original.focus();
    const context: Record<string, unknown> = {
      currentMap: () => ({ number: 1, tickets: [{ number: 11 }], outside: [], criticalPath: { remaining: 0 } }),
      els: { nodes, edges: new ElementFixture(document), canvas: { style: {} }, canvasWrap: { hidden: false }, tableWrap: { hidden: true }, protoWrap: { hidden: true } },
      hideCard: () => undefined, graphTickets: () => [], DEFAULT_LAYOUT: {},
      layoutTickets: () => ({ width: 200, height: 100, nodes: [{ number: 11 }], edges: [] }),
      nodeHtml: () => '<button data-number="11"></button>', homedMap: 1, canvasMode: null, syncHighlights: () => undefined, workCards: () => [], renderCanvasControls: () => undefined,
      rememberControlFocus,
    };
    bindings(context, ['renderGraph']);
    (context['renderGraph'] as () => void)();
    expect(document.activeElement).toBe(nodes.children[0]);
    expect(document.activeElement).not.toBe(original);
    expect(document.activeElement?.focusOptions).toEqual({ preventScroll: true });
  });

  it.each([{ id: 'ticket-model' }, { 'data-section': 'destination' }, { id: 'start-thread' }])('restores inspector control %j', (attributes) => {
    vi.stubGlobal('HTMLElement', ElementFixture);
    const document = { activeElement: null as ElementFixture | null };
    const inspector = new ElementFixture(document);
    const original = new ElementFixture(document, attributes);
    inspector.children = [original];
    original.focus();
    const context: Record<string, unknown> = {
      currentMap: () => ({}), ticketAt: () => ({ number: 11 }), selected: 11, inspectorTab: 'ticket',
      els: { inspector }, tabAttrs: () => '', tabPanelAttrs: () => '', ticketHtml: () => '', briefHtml: () => '', fitPrototypeThumbs: () => undefined,
      rememberControlFocus,
    };
    bindings(context, ['renderInspector']);
    (context['renderInspector'] as () => void)();
    expect(document.activeElement).toBe(inspector.children[0]);
    expect(document.activeElement?.focusOptions).toEqual({ preventScroll: true });
  });
});

describe('table ticket keyboard entry', () => {
  it.each([true, false])('keeps table ticket focus only while its map exists (%s)', (mapExists) => {
    vi.stubGlobal('HTMLElement', ElementFixture);
    const document = { activeElement: null as ElementFixture | null };
    class TableFixture extends ElementFixture {
      override set innerHTML(html: string) {
        for (const child of this.children) child.isConnected = false;
        if (document.activeElement?.isConnected === false) document.activeElement = null;
        this.children = [...html.matchAll(/<button[^>]*data-table-ticket="(\d+)"[^>]*>/g)]
          .map((match) => new ElementFixture(document, { 'data-table-ticket': match[1] ?? '' }));
      }
    }
    const tableWrap = new TableFixture(document);
    const original = new ElementFixture(document, { 'data-table-ticket': '11' });
    tableWrap.children = [original];
    original.focus();
    const context: Record<string, unknown> = {
      els: { tableWrap, canvasWrap: { hidden: false }, protoWrap: { hidden: true } },
      currentMap: () => mapExists ? {} : null,
      allTickets: () => [{ number: 11, title: 'Keyboard ticket', state: 'frontier', type: 'task', assignee: null, blockedBy: [] }],
      STATE_STYLE, pullRequestOf: () => undefined, stallOf: () => undefined, onCriticalPath: () => false,
      typeStyle: () => ({ label: 'Task', icon: '' }), icon: () => '', escapeHtml,
      hideCard: () => undefined, syncHighlights: () => undefined, rememberControlFocus,
    };
    bindings(context, ['renderTable']);
    (context['renderTable'] as () => void)();
    if (mapExists) {
      expect(document.activeElement).toBe(tableWrap.children[0]);
      expect(document.activeElement).not.toBe(original);
      expect(document.activeElement?.focusOptions).toEqual({ preventScroll: true });
    } else {
      expect(tableWrap.children).toEqual([]);
      expect(document.activeElement).toBeNull();
    }
  });

  it('renders a native ticket button and selects it through the production table listener', () => {
    let listener: ((event: { target: { closest(selector: string): unknown } }) => void) | undefined;
    let selected: number | null = null;
    const tableWrap = { innerHTML: '', hidden: true, addEventListener: (_event: string, callback: typeof listener) => { listener = callback; } };
    const ticket = { number: 11, title: 'Keyboard ticket', state: 'frontier', type: 'task', assignee: null, blockedBy: [] };
    const context: Record<string, unknown> = {
      els: { tableWrap, canvasWrap: { hidden: false }, protoWrap: { hidden: true } },
      currentMap: () => ({}), allTickets: () => [ticket], STATE_STYLE, pullRequestOf: () => ({ url: 'https://github.com/owner/repo/pull/2' }),
      pullRequestText: () => 'PR #2', stallOf: () => undefined, onCriticalPath: () => false,
      typeStyle: () => ({ label: 'Task', icon: '' }), icon: () => '', escapeHtml, hideCard: () => undefined, syncHighlights: () => undefined,
      select: (number: number) => { selected = number; }, rememberControlFocus: () => () => undefined,
    };
    bindings(context, ['renderTable'], ['els.tableWrap:click']);
    (context['renderTable'] as () => void)();
    expect(tableWrap.innerHTML).toMatch(/<button[^>]*type="button"[^>]*data-table-ticket="11"/);
    expect(tableWrap.innerHTML).toContain('href="https://github.com/owner/repo/pull/2"');
    listener?.({ target: { closest: (selector) => selector === 'a' ? null : { dataset: { number: '11', tableTicket: '11' } } } });
    expect(selected).toBe(11);
    selected = null;
    listener?.({ target: { closest: (selector) => selector === 'a' ? {} : { dataset: { number: '11' } } } });
    expect(selected).toBeNull();
  });
});

describe('a canvas destination on an archived map (d)', () => {
  const SHA = 'c'.repeat(40);
  const BOARD = 'prototypes/canvas/index.html';
  const canvasUrl = prototypeFileUrl('octo/one', 'prototype/11-old', BOARD, SHA);
  const ticket = { number: 11, title: 'Old canvas', type: 'prototype', state: 'done' };
  const archived = { number: 205, title: 'Map 205', open: true, settled: { reason: 'manual', since: '2026-12-01T00:00:00.000Z' }, ticketsLoaded: true, tickets: [ticket] };
  const prototype = { branch: 'prototype/11-old', sha: SHA, ticketNumber: 11, mapNumber: 205, url: 'https://github.com/octo/one/tree/prototype/11-old', updatedAt: null, files: [BOARD], openable: [BOARD], canvases: [BOARD], preview: BOARD, verdict: null };
  let browser: Window | null = null;

  afterEach(async () => {
    vi.unstubAllGlobals();
    await browser?.happyDOM.close();
    browser = null;
  });

  it('selects the linked ticket, shows its tile beside the archive card, and opens the requested canvas', async () => {
    const location = { pathname: '/repos/octo/one/maps/205' };
    const context: Record<string, unknown> = {
      snapshot: null, activeMap: 0, view: 'map', selected: null, inspectorTab: 'brief',
      initialRouteTicketPending: true, routedTicketNumber: 11, window: { location },
      parseRepoPagePath, repoPath: () => '/repos/octo/one', navigation: null,
      notifyNewStalls: vi.fn(), mapEventInbox: { reconcileSnapshot: vi.fn() }, renderSynced: vi.fn(), flushPendingMapEvents: vi.fn(),
      rememberMapOpen: vi.fn(), render: vi.fn(), currentMap: () => archived, placeAgain: vi.fn(),
      prototypeLoads: new Map([[205, { status: 'ready', list: [prototype] }]]), repoName: () => 'octo/one',
      prototypeTileHtml, prototypeBranch: () => 'prototype/11-old', escapeHtml,
    };
    bindings(context, ['applySnapshot', 'ticketAt', 'ticketPrototypeHtml']);
    (context['applySnapshot'] as (snapshot: unknown, initial: boolean) => void)({ repo: 'octo/one', maps: [archived], warnings: [], fetchedAt: '' }, true);
    expect(context['selected']).toBe(11);
    expect(context['inspectorTab']).toBe('ticket');

    browser = new Window({ url: `http://127.0.0.1:4479/repos/octo/one/maps/205?${new URLSearchParams({ ticket: '11', canvas: canvasUrl })}`, settings: { disableIframePageLoading: true } });
    for (const name of ['document', 'history', 'location', 'navigator', 'localStorage', 'sessionStorage', 'matchMedia', 'innerWidth', 'innerHeight', 'CSS', 'Node', 'Element', 'HTMLElement', 'HTMLIFrameElement', 'HTMLImageElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLSelectElement', 'HTMLAnchorElement', 'SVGElement', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame'] as const) {
      vi.stubGlobal(name, browser[name]);
    }
    vi.stubGlobal('window', browser);
    const app = document.createElement('div');
    app.id = 'app';
    app.classList.add('has-archive-card');
    setTrustedHtml(app, `<aside class="archive-card">${archivedMapCardHtml(archived as never, { busy: false, error: null, restored: false, autoMap: false, backHref: '/repos/octo/one/archived', backLabel: 'Archived maps', activeHref: '/repos/octo/one' })}</aside><div id="ticket-proto"></div>`);
    document.body.append(app);
    const viewer = mountCanvasViewer(app);
    expect(viewer.isOpen()).toBe(false);
    // The ticket's prototype section lands once its prototypes are read, as `renderTicketPrototype` puts it in.
    setTrustedHtml(app.querySelector<HTMLElement>('#ticket-proto')!, (context['ticketPrototypeHtml'] as (map: unknown, ticket: unknown) => string)(archived, ticket));
    await Promise.resolve();
    expect(app.querySelector(`[data-canvas-url="${canvasUrl}"]`)).not.toBeNull();
    expect(viewer.isOpen()).toBe(true);
    expect(app.querySelector('#map-archive-head')?.textContent).toContain('Archived');
  });
});

describe('the prompt preview', () => {
  function fixture() {
    const window = new Window();
    const inspector = window.document.createElement('div');
    window.document.body.append(inspector);
    const replies: Array<(body: unknown, ok?: boolean) => void> = [];
    const fetch = vi.fn((_url: string, _init: { body: string }) => new Promise((settle) => {
      replies.push((body, ok = true) => settle({ ok, json: async () => body }));
    }));
    const context: Record<string, unknown> = {
      els: { inspector }, document: window.document, HTMLDetailsElement: window.HTMLDetailsElement, escapeHtml, fetch,
      selected: 11, promptOpenFor: null, promptPreview: null, promptRequest: 0,
      repoName: () => 'Owner/repo', currentMap: () => ({ number: 5 }), ticketHandOff: () => undefined, isLiveHandOff: () => true,
      selectedTicket: () => ({ number: context['selected'] }), launchSlotHtml: () => '',
      scopedApiPath: (repo: string, action: string) => `/api/repos/${repo}/${action}`,
    };
    bindings(context, ['promptKey', 'promptSectionHtml', 'showPrompt', 'loadPromptPreview', 'refreshLaunch'], ['els.inspector:toggle']);
    const draw = (): void => {
      setTrustedHtml(inspector as unknown as HTMLElement, `<div id="launch-slot"></div>${(context['promptSectionHtml'] as (ticket: number) => string)(context['selected'] as number)}`);
    };
    const section = () => inspector.querySelector('details')!;
    const toggle = (open: boolean): void => {
      // happy-dom fires `toggle` itself, as a browser does.
      section().open = open;
    };
    const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    draw();
    return { context, fetch, replies, draw, section, toggle, settle, text: () => inspector.querySelector('#prompt-preview')?.textContent };
  }

  it('asks for a preview only once opened, and shows it through redraws', async () => {
    const app = fixture();
    expect(app.fetch).not.toHaveBeenCalled();
    app.toggle(true);
    expect(app.fetch.mock.calls[0]?.[0]).toBe('/api/repos/Owner/repo/hand-off');
    expect(JSON.parse(app.fetch.mock.calls[0]?.[1].body ?? '')).toEqual({ map: 5, ticket: 11, preview: true, copyOnly: true });
    app.replies[0]?.({ prompt: 'Do <b>this</b>' });
    await app.settle();
    expect(app.text()).toBe('Do <b>this</b>');
    app.draw();
    expect(app.section().open).toBe(true);
    expect(app.text()).toBe('Do <b>this</b>');
  });

  it('reloads when the clone changes and ignores the older answer', async () => {
    const app = fixture();
    app.toggle(true);
    const asked = app.fetch.mock.calls.length;
    (app.context['refreshLaunch'] as () => void)();
    expect(app.fetch).toHaveBeenCalledTimes(asked + 1);
    app.replies.at(-1)?.({ prompt: 'new' });
    await app.settle();
    for (const reply of app.replies.slice(0, -1)) reply({ prompt: 'old' });
    await app.settle();
    expect(app.text()).toBe('new');
  });

  it('never shows one ticket\'s prompt on another, and says when a prompt cannot load', async () => {
    const app = fixture();
    app.toggle(true);
    app.context['selected'] = 12;
    app.draw();
    for (const reply of app.replies) reply({ prompt: 'for 11' });
    await app.settle();
    expect(app.section().open).toBe(false);
    expect(app.text()).toBe('…');

    const before = app.replies.length;
    app.toggle(true);
    for (const reply of app.replies.slice(before)) reply({ error: 'No such ticket.' }, false);
    await app.settle();
    expect(app.text()).toBe('Could not load the prompt. No such ticket.');
  });
});

describe('the canvas view through a resize and a refresh', () => {
  /** A map 2000 by 1000 with next tickets at its left and right ends, in a 600 by 400 view. */
  function fixture() {
    const window = new Window();
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    const { document } = window;
    setTrustedHtml(document.body, '<div id="pointers"></div><button id="zoom-reset"></button><button id="zoom-fit"></button><div id="nodes"></div><div id="edges"></div>');
    const wrap = {
      clientWidth: 600, clientHeight: 400, scrollLeft: 0, scrollTop: 0, hidden: false,
      scrollTo(x: number, y: number) { wrap.scrollLeft = x; wrap.scrollTop = y; },
    };
    const card = (number: number, x: number) => ({ number, x, y: 100, width: 200, height: 80 });
    const layout = { width: 2000, height: 1000, nodes: [card(11, 0), card(12, 1800)], edges: [] };
    const tickets = [11, 12].map((number) => ({ number, title: `Ticket ${String(number)}`, state: 'frontier', type: 'task', open: true, assignee: null, blockedBy: [], openBlockers: [] }));
    let resized = (): void => undefined;
    const placed = vi.fn();
    const context: Record<string, unknown> = {
      document, zoom: 1, canvasMode: null, placedMap: 1, homedMap: 1, placedAt: { left: 0, top: 0 }, canvasPlaces: new Map(), workPointersDrawn: '', CONTROLS_HEIGHT: 60,
      drawn: { cards: layout.nodes, work: workCards(tickets as never, layout.nodes as never) },
      els: {
        canvasWrap: wrap, canvasStage: {}, canvas: { style: { width: '2000px', height: '1000px' } }, tableWrap: {}, protoWrap: {},
        workPointers: document.querySelector('#pointers'), zoomReset: document.querySelector('#zoom-reset'), fit: document.querySelector('#zoom-fit'),
        nodes: document.querySelector('#nodes'), edges: document.querySelector('#edges'),
      },
      getComputedStyle: () => ({ paddingLeft: '500px', paddingTop: '300px' }),
      currentMap: () => ({ number: 1, tickets, criticalPath: { remaining: 0 } }),
      graphTickets: () => tickets, layoutTickets: () => layout, DEFAULT_LAYOUT: {}, nodeHtml: () => '', hideCard: () => undefined, syncHighlights: () => undefined,
      requestAnimationFrame: placed,
      ResizeObserver: class { constructor(callback: () => void) { resized = callback; } observe(): void { /* The test calls the callback itself. */ } },
      boxAround, fitZoom, largestWorkGroup, workCards, workOffScreen, workPointersHtml, rememberControlFocus,
    };
    bindings(context, ['stageOrigin', 'paintZoom', 'visibleCanvas', 'centreCanvas', 'centreBox', 'canvasSpace', 'settleCanvas', 'showWholeMap', 'canvasMoved', 'renderCanvasControls', 'renderGraph'], ['ResizeObserver']);
    const call = (name: string): void => (context[name] as () => void)();
    return { context, document, wrap, layout, placed, call, resize: (width: number) => { wrap.clientWidth = width; resized(); }, fit: () => document.querySelector('#zoom-fit')?.getAttribute('aria-pressed') };
  }

  it('keeps Fit on and fitted after a resize, and off when it was off', () => {
    const app = fixture();
    app.call('showWholeMap');
    const zoomed = app.context['zoom'] as number;
    app.resize(400);
    expect(app.fit()).toBe('true');
    expect(app.context['zoom']).toBeLessThan(zoomed);

    app.wrap.scrollLeft += 50;
    app.call('canvasMoved');
    expect(app.fit()).toBe('false');
    const moved = { zoom: app.context['zoom'], left: app.wrap.scrollLeft };
    app.resize(600);
    expect(app.fit()).toBe('false');
    expect({ zoom: app.context['zoom'], left: app.wrap.scrollLeft }).toEqual(moved);
  });

  it('does not move the view on a live refresh, even when the map grew', () => {
    const app = fixture();
    app.wrap.scrollTo(730, 210);
    const before = { zoom: app.context['zoom'], left: app.wrap.scrollLeft, top: app.wrap.scrollTop };
    app.call('renderGraph');
    app.layout.width = 2400;
    app.call('renderGraph');
    expect({ zoom: app.context['zoom'], left: app.wrap.scrollLeft, top: app.wrap.scrollTop }).toEqual(before);
    expect(app.placed).not.toHaveBeenCalled();
  });

  it('moves keyboard focus to the 100% button when a refresh removes the focused pointer', () => {
    const app = fixture();
    app.wrap.scrollTo(500, 300);
    app.call('renderCanvasControls');
    const pointer = app.document.querySelector<never>('[data-work-side="right"]') as unknown as HTMLElement;
    pointer.focus();
    app.context['drawn'] = { cards: [], work: [] };
    app.call('renderCanvasControls');
    expect(app.document.querySelector('[data-work-side]')).toBeNull();
    expect(app.document.activeElement?.id).toBe('zoom-reset');
  });
});
