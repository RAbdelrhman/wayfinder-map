import { setTrustedHtml, insertTrustedHtml } from './trustedHtml.js';
import { readRouteJson, routeData } from './routeData.js';
import { DEFAULT_LAYOUT, graphTickets, layoutTickets } from '../layout.js';
import type { PositionedNode } from '../layout.js';
import type { HandOffStatusDto } from '../handOffTracking.js';
import { isLiveHandOff } from '../handOffLiveness.js';
import { prototypeBranch } from '../prompt.js';
import { TICKET_TYPES } from '../types.js';
import type { MapSections, MapSnapshot, Prototype, Stall, Ticket, TicketPullRequest, TicketState, TicketType, WayfinderMap } from '../types.js';
import type { MapEvent } from '../mapWatch.js';
import { DEFAULT_NOTIFICATION_SETTINGS, readNotificationSettings } from '../notificationTypes.js';
import type { NotificationSettings } from '../notificationTypes.js';
import {
  TIERS,
  TIER_HINT,
  TIER_LABEL,
  currentCatalog,
  effortSelectHtml,
  findModel,
  liveChoice,
  loadCatalog,
  modelSelectHtml,
  readChoice,
  saveTicketTier,
  ticketTier,
  tierDefaults,
} from './models.js';
import type { ModelChoice, Tier } from './models.js';
import { AutoRefresh } from './autoRefresh.js';
import { fitPrototypeThumbs, prototypeTileHtml } from './prototypeTile.js';
import { lineage, matchesFilter, matchesQuery, onLineage, syncedLabel } from './focus.js';
import { setSyncedBusy, setSyncedLabel } from './syncedButton.js';
import type { Lineage, TicketFilter } from './focus.js';
import { escapeHtml, listItemCount, renderMarkdown } from './markdown.js';
import * as icons from './icons.js';
import { icon } from './icons.js';
import { archivedMapsPath, parseRepoPagePath, repoPath, scopedApiPath } from '../repoRoutes.js';
import { archivedMapCardHtml } from './archive.js';
import { STATE_ORDER, STATE_STYLE, allTickets, bindAccountMark, bindUpdater, countStates, paintIcons, progressRing } from './chrome.js';
import { mountNavigation, viewFromQuery } from './navigation.js';
import { NOTIFICATION_SETTINGS_EVENT } from './settings.js';
import { mountMapEventInbox } from './mapEventInbox.js';
import { bindPan } from './pan.js';
import { nextTabIndex, tabAttrs, tabPanelAttrs } from './tabs.js';
import { rememberControlFocus } from './controlFocus.js';
import type { NavigationController, NavigationView } from './navigation.js';
import { CONTROLS_HEIGHT, boxAround, fitZoom, largestWorkGroup, workCards, workOffScreen, workPointersHtml } from './workView.js';
import type { CanvasBox, WorkCard, WorkSide } from './workView.js';
import { prototypeBoardErrorHtml, prototypeBoardHtml, prototypeBoardLoadingHtml, revealPrototypeSource, selectPrototypeHero, selectPrototypePage, togglePrototypeMore, togglePrototypeRound } from './prototypeBoard.js';
import { mountCanvasViewer } from './canvasViewer.js';
import { recordMapOpened } from './homeRecency.js';
import {
  SIGNAL_KEY_ROWS,
  criticalEdges,
  edgeKey,
  pullRequestLinesHtml,
  pullRequestMetaHtml,
  pullRequestText,
  stallWords,
} from './signals.js';
import type { StallWords } from './signals.js';
import {
  cardShowsHandOff,
  focusedMapTicketNumber,
  handOffCardHtml,
  handOffPill,
  handOffPresentation,
  handOffVisualSignature,
  mountHandOffs,
  restoreMapTicketFocus,
} from './handOffs.js';
import { batchCardChip, handOffCap, mountStartNext } from './startNext.js';
import type { AutoMapView } from '../autoMapService.js';
import { AutoMapClient, autoCardMetaHtml, autoCardNote, mountAutoMapDialog, waitCardNote } from './autoMap.js';
import { syncServerSettings } from './settingsSync.js';
import {
  desktopNotificationFor,
  changedPrototypeNotifications,
  handOffTransitionNotifications,
  mapEventNotification,
  mountNotificationInbox,
  statusNotification,
} from './notifications.js';
import type { NewInboxNotification } from './notifications.js';

/* ---------- type channel: one icon each, drawn from what the work feels like ---------- */

interface TypeStyle {
  label: string;
  blurb: string;
  icon: string;
}

const TYPE_STYLE: Record<TicketType, TypeStyle> = {
  research: { label: 'research', blurb: 'Find something out from docs or code', icon: icons.LENS },
  prototype: { label: 'prototype', blurb: 'Build a throwaway to try an idea; needs you', icon: icons.BEAKER },
  grilling: { label: 'grilling', blurb: 'Talk a decision through; needs you', icon: icons.GRILL },
  task: { label: 'task', blurb: 'A known job, ready to build', icon: icons.LIST },
};

const UNTYPED: TypeStyle = { label: 'untyped', blurb: 'No wayfinder:<type> label on the issue', icon: icons.BLANK };

function typeStyle(type: TicketType | null): TypeStyle {
  return type === null ? UNTYPED : TYPE_STYLE[type];
}

/** The square type badge that rides at the head of a node, the hover card and the ticket panel. */
function typeGlyph(type: TicketType | null): string {
  const style = typeStyle(type);
  return `<span class="glyph" title="${escapeHtml(style.label)}">${icon(style.icon)}</span>`;
}

function stateChip(state: TicketState): string {
  const style = STATE_STYLE[state];
  return `<span class="chip" style="--accent: var(${style.variable})">${icon(style.icon)}${escapeHtml(style.label)}</span>`;
}

/* ---------- map brief sections, in the order the brief tabs show them ---------- */

const SECTIONS: ReadonlyArray<readonly [keyof MapSections, string]> = [
  ['destination', 'Destination'],
  ['fog', 'Not yet specified'],
  ['decisions', 'Decided'],
  ['notes', 'Notes'],
  ['outOfScope', 'Out of scope'],
];

/* ---------- element handles ---------- */

function need<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`Missing #${id}`);
  return element as T;
}

const els = {
  app: need('app'),
  search: need<HTMLInputElement>('search'),
  warnings: need('warnings'),
  planningHandoff: need('planning-handoff'),
  archiveCard: need('map-archive-card'),
  filters: need('filters'),
  canvasWrap: need('canvas-wrap'),
  canvas: need('canvas'),
  edges: need<HTMLElement>('edges') as unknown as SVGSVGElement,
  nodes: need('nodes'),
  tableWrap: need('tablewrap'),
  protoWrap: need('protowrap'),
  keyButton: need('key'),
  keyMenu: need('keymenu'),
  zoomReset: need('zoom-reset'),
  canvasStage: need('canvas-stage'),
  fit: need('zoom-fit'),
  workPointers: need('work-pointers'),
  inspector: need('inspector'),
  hovercard: need('hovercard'),
  toast: need('toast'),
};

paintIcons();

/* ---------- app state ---------- */

let snapshot: MapSnapshot | null = null;
let activeMap = 0;
const pageRoute = parseRepoPagePath(window.location.pathname);
if (pageRoute === null || pageRoute.mapNumber === null) window.location.replace('/');
let planningHandOffId = new URLSearchParams(window.location.search).get('planning');
const handOffRoute = new URLSearchParams(window.location.search);
const routedTicketText = handOffRoute.get('ticket');
let routedTicketNumber = routedTicketText !== null && /^\d+$/.test(routedTicketText) ? Number(routedTicketText) : null;
let initialRouteTicketPending = routedTicketNumber !== null;
let planningHandOff: HandOffStatusDto | null = null;
let selected: number | null = null;
/** Overrides for this page's hand-offs, retained when snapshots redraw the inspector. */
const ticketModelChoices = new Map<string, ModelChoice | null>();
let hovered: number | null = null;
let filter: TicketFilter | null = null;
let view: NavigationView = viewFromQuery(new URLSearchParams(window.location.search).get('view'));
let zoom = 1;
/** The map the canvas was last homed for, so a background refresh keeps the view where it is. */
let homedMap: number | null = null;
/** The map the canvas is showing. Null from a map switch until the next map is placed. */
let placedMap: number | null = null;
/** What the canvas was last put on, until the user moves it. */
let canvasMode: 'work' | 'fit' | null = null;
/** The scroll position `canvasMode` was reached at; any other means the user moved. */
let placedAt = { left: 0, top: 0 };
/** Where the user left each map on this page: its zoom and the canvas point at the centre, or Fit. */
const canvasPlaces = new Map<number, 'fit' | { zoom: number; x: number; y: number }>();
/** The drawn map's cards, and the running and next ones among them. */
let drawn: { cards: PositionedNode[]; work: WorkCard[] } = { cards: [], work: [] };
let inspectorTab: 'brief' | 'ticket' = 'brief';
let briefSection: keyof MapSections = 'destination';

let query = '';
let navigation: NavigationController | null = null;
const canvasViewer = mountCanvasViewer(els.app, () => {
  const saved = { selected, inspectorTab, zoom, view, filter, query };
  return () => {
    zoom = saved.zoom;
    els.canvas.style.zoom = String(zoom);
    els.zoomReset.textContent = `${String(Math.round(zoom * 100))}%`;
    const viewChanged = view !== saved.view;
    const highlightsChanged = filter !== saved.filter || query !== saved.query;
    view = saved.view;
    filter = saved.filter;
    query = saved.query;
    els.search.value = query;
    if (viewChanged) {
      selected = saved.selected;
      inspectorTab = saved.inspectorTab;
      navigation?.setActiveView(view);
      render();
    } else if (selected !== saved.selected || inspectorTab !== saved.inspectorTab || highlightsChanged) {
      selected = saved.selected;
      inspectorTab = saved.inspectorTab;
      renderFilters();
      syncHighlights();
      renderInspector();
    }
  };
}, { isDestinationReady: () => snapshot !== null && !initialRouteTicketPending, onDestinationError: message => toast(message, 9000), onNotice: message => toast(message, 6000) });
const handOffSurface = mountHandOffs();
const notificationInbox = mountNotificationInbox();
let notificationSettings: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };
const pendingMapEvents: MapEvent[] = [];
let previousHandOffRecords: readonly HandOffStatusDto[] | null = null;
const mapEventInbox = mountMapEventInbox((event) => {
  if (snapshot === null) pendingMapEvents.push(event);
  else void receiveMapEvent(event);
}, notificationInbox);
let handOffRecords: readonly HandOffStatusDto[] = [];
let handOffVisualKey = '';
let notificationSettingsChanged = false;

const notificationSettingsReady = fetch('/api/notification-settings')
  .then((response) => response.json())
  .then((value: unknown) => {
    if (!notificationSettingsChanged) notificationSettings = readNotificationSettings(value);
  })
  .catch(() => undefined);

document.addEventListener(NOTIFICATION_SETTINGS_EVENT, (event) => {
  notificationSettingsChanged = true;
  notificationSettings = (event as CustomEvent<NotificationSettings>).detail;
});

async function publishNotification(notification: NewInboxNotification): Promise<boolean> {
  await notificationSettingsReady;
  if (!notificationSettings[notification.kind]) return false;
  const added = await notificationInbox.push(notification);
  if (!added) return false;
  const saved = notificationInbox.list().find((item) => item.id === notification.id);
  if (saved !== undefined) {
    void fetch('/api/desktop/notification', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(desktopNotificationFor(saved)),
    }).catch(() => undefined);
  }
  return true;
}

function currentMap(): WayfinderMap | null {
  return snapshot?.maps[activeMap] ?? null;
}

function ticketHandOff(map: WayfinderMap | null, ticketNumber: number): HandOffStatusDto | undefined {
  if (map === null || snapshot === null) return undefined;
  // /api/hand-offs already keeps one record per ticket, the one that is actually running.
  return handOffRecords.find((handOff) => handOff.repo.toLowerCase() === snapshot?.repo.toLowerCase() && handOff.mapNumber === map.number && handOff.ticketNumber === ticketNumber);
}

function notifyHandOffTransitions(previous: readonly HandOffStatusDto[], next: readonly HandOffStatusDto[]): void {
  const map = currentMap();
  if (map === null || snapshot === null) return;
  const ticketNumbers = new Set(map.tickets.map((ticket) => ticket.number));
  const scoped = (items: readonly HandOffStatusDto[]): HandOffStatusDto[] => items
    .filter((handOff) =>
      handOff.repo.toLocaleLowerCase() === snapshot?.repo.toLocaleLowerCase() &&
      handOff.mapNumber === map.number &&
      handOff.ticketNumber !== null &&
      ticketNumbers.has(handOff.ticketNumber),
    )
    .map((handOff) => ({ ...handOff, mapTitle: map.title }));
  for (const notification of handOffTransitionNotifications(scoped(previous), scoped(next))) {
    void publishNotification(notification);
  }
}

function activeTicketHandOffs(map: WayfinderMap | null): HandOffStatusDto[] {
  if (map === null || snapshot === null) return [];
  return handOffRecords.filter((handOff) =>
    handOff.repo.toLowerCase() === snapshot?.repo.toLowerCase() &&
    handOff.mapNumber === map.number &&
    handOff.ticketNumber !== null &&
    handOff.threadId !== null &&
    !handOffPresentation(handOff).terminal,
  );
}

function inT3TicketNumbers(map: WayfinderMap | null): ReadonlySet<number> {
  if (map === null) return new Set();
  const known = new Set(allTickets(map).map((ticket) => ticket.number));
  return new Set(activeTicketHandOffs(map).flatMap((handOff) => handOff.ticketNumber !== null && known.has(handOff.ticketNumber) ? [handOff.ticketNumber] : []));
}

handOffSurface.subscribe((records) => {
  const previous = previousHandOffRecords;
  previousHandOffRecords = records;
  notifyHandOffTransitions(previous ?? [], records);
  handOffRecords = records;
  notificationInbox.reconcileHandOffs(records);
  const key = handOffVisualSignature(records);
  if (key === handOffVisualKey) return;
  handOffVisualKey = key;
  if (filter === 'in-t3' && activeTicketHandOffs(currentMap()).length === 0) filter = null;
  repaintCards();
  startNext.render();
});

/** Redraw the cards, filters and panel after hand-offs or a Start next batch changed, keeping keyboard focus on its card. */
function repaintCards(): void {
  if (snapshot === null) return;
  renderFilters();
  if (view === 'map') {
    const focusedNode = document.activeElement instanceof HTMLElement
      ? document.activeElement.closest<HTMLElement>('.node')
      : null;
    const focusedTicket = focusedMapTicketNumber(focusedNode, focusedNode !== null && els.nodes.contains(focusedNode));
    renderGraph();
    restoreMapTicketFocus(focusedTicket, (number) =>
      els.nodes.querySelector<HTMLElement>(`.node[data-number="${String(number)}"]`),
    );
  }
  if (selected !== null) renderInspector();
  syncHighlights();
  navigation?.setStartNext(startNext.menuLabel());
  syncAutoMap();
}

function rememberMapOpen(repo: string, mapNumber: number): void {
  try {
    recordMapOpened(repo, mapNumber, Date.now(), localStorage);
    const map = snapshot?.maps.find((candidate) => candidate.number === mapNumber);
    if (map !== undefined && map.open && map.settled === null) mapEventInbox.openMap(repo, mapNumber);
  } catch {
    // Recency is optional and must not block opening a map.
  }
}

async function receiveMapEvent(event: MapEvent): Promise<void> {
  if (event.type === 'ticket-closed') return;
  // A map with its auto map on has the server start the ticket, so there is nothing to announce here unless that fails.
  // The server puts a failed start in the inbox itself.
  if (event.type === 'ticket-next') {
    await autoMaps.refresh();
    if (autoMaps.covers(event)) return;
  }
  await announceMapEvent(event);
}

/** Put a map event in the inbox, and pulse a ticket that became next on the open map. */
async function announceMapEvent(event: MapEvent): Promise<void> {
  const eventSnapshot = snapshot;
  const map = eventSnapshot?.repo.toLocaleLowerCase() === event.repo.toLocaleLowerCase()
    ? eventSnapshot.maps.find((candidate) => candidate.number === event.mapNumber)
    : undefined;
  const mapTitle = map?.title ?? 'Map #' + String(event.mapNumber);
  const notification = mapEventNotification(event, mapTitle);
  if (notification === null || !(await publishNotification(notification))) return;
  if (notification.kind !== 'unblocked') return;
  const route = parseRepoPagePath(window.location.pathname);
  if (map === undefined || route?.mapNumber !== event.mapNumber || route.repo.toLocaleLowerCase() !== event.repo.toLocaleLowerCase()) return;
  const ticket = ticketAt(map, event.ticket.number);
  if (ticket === undefined) return;
  const node = els.nodes.querySelector<HTMLElement>('.node[data-number="' + String(ticket.number) + '"]');
  if (node !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.classList.add('is-newly-unblocked');
    window.setTimeout(() => node.classList.remove('is-newly-unblocked'), 750);
  }
}

function flushPendingMapEvents(): void {
  const pending = pendingMapEvents.splice(0);
  for (const event of pending) void receiveMapEvent(event);
}

function notifyNewStalls(previous: MapSnapshot, next: MapSnapshot): void {
  for (const map of next.maps) {
    const oldMap = previous.maps.find((candidate) => candidate.number === map.number);
    if (oldMap === undefined) continue;
    const before = new Set(oldMap.stalled.map((stall) => String(stall.ticket) + ':' + stall.kind + ':' + stall.since));
    for (const stall of map.stalled) {
      if (before.has(String(stall.ticket) + ':' + stall.kind + ':' + stall.since)) continue;
      const ticket = allTickets(map).find((candidate) => candidate.number === stall.ticket);
      if (ticket === undefined) continue;
      void publishNotification(statusNotification(
        'stalled',
        'stall:' + next.repo.toLocaleLowerCase() + '#' + String(map.number) + '#' + String(stall.ticket) + ':' + stall.kind + ':' + stall.since,
        next.repo,
        map.number,
        map.title,
        ticket.number,
        ticket.title,
        stall.since,
      ));
    }
  }
}
function syncedButton(): HTMLButtonElement {
  return need<HTMLButtonElement>('synced');
}

navigation = mountNavigation({
  shell: els.app,
  sidebar: need('sidebar-shell'),
  topbar: need('nav-topbar'),
  topbarRoot: need('topbar'),
  page: 'map',
  repo: pageRoute?.repo ?? null,
  mapNumber: pageRoute?.mapNumber ?? null,
  view,
  // Hand-offs start from the ticket panel only (#98), so the topbar just opens the ticket there.
  onOpenTicket(ticketNumber) {
    select(ticketNumber);
  },
  onViewChange(nextView) {
    setView(nextView);
  },
  onNavigate: navigateMap,
  onStartNext() {
    startNext.open();
  },
  onAutoMapToggle() {
    autoMapDialog.toggle();
  },
  onAfterLimitsToggle() {
    const map = currentMap();
    if (snapshot === null || map === null) return;
    autoMaps.setResumeAfterLimits(snapshot.repo, map.number, !autoMaps.setting(snapshot.repo, map.number).resumeAfterLimits);
    showAutoMap();
  },
  onAutoMapSettings() {
    autoMapDialog.open();
  },
});
function renderPlanningHandoff(): void {
  const map = currentMap();
  const handOff = planningHandOff;
  const matchesMap =
    planningHandOffId !== null &&
    map !== null &&
    handOff !== null &&
    handOff.id === planningHandOffId &&
    handOff.repo.toLowerCase() === snapshot?.repo.toLowerCase() &&
    handOff.mapNumber === null &&
    handOff.ticketNumber === null &&
    handOff.title?.trim().replace(/\s+/g, ' ').toLowerCase() === map.title.trim().replace(/\s+/g, ' ').toLowerCase();
  els.planningHandoff.hidden = !matchesMap;
  if (!matchesMap || handOff === null) {
    setTrustedHtml(els.planningHandoff, '');
    return;
  }
  setTrustedHtml(els.planningHandoff, handOffCardHtml(handOff, true, false));
  paintIcons(els.planningHandoff);
}

async function loadPlanningHandoff(): Promise<void> {
  if (planningHandOffId === null) return;
  try {
    const response = await fetch('/api/hand-offs');
    if (!response.ok) return;
    const body = (await response.json()) as { handOffs?: HandOffStatusDto[] };
    planningHandOff = body.handOffs?.find((item) => item.id === planningHandOffId) ?? null;
    renderPlanningHandoff();
  } catch {
    // Keep the map usable when hand-off tracking is temporarily unavailable.
  }
}

/** The auto map (#164): its settings live in the server, which starts each ticket that becomes next, even with no page open (#182). */
const autoMaps = new AutoMapClient({
  request: async (path, body) => {
    const response = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return response.ok ? ((await response.json()) as AutoMapView) : null;
  },
  notices: (notices) => {
    // The server already showed the OS notification, so these only go in the inbox.
    for (const notice of notices) notificationInbox.push(notice);
  },
  turnedOff: (stops) => {
    for (const stop of stops) {
      void startNext.refresh();
      toast(`Auto map turned off on #${String(stop.mapNumber)}: ${stop.stop?.message ?? 'usage limit reached'}${stop.stop?.resetsAt == null ? '' : ` Resets ${stop.stop.resetsAt}.`} Turn it back on from the map name.`, 15000);
    }
  },
  resumed: (maps) => {
    const shown = currentMap()?.number;
    const here = snapshot !== null && maps.some((map) => map.repo.toLowerCase() === snapshot?.repo.toLowerCase() && map.mapNumber === shown);
    // Read the batch first, so the message names what really continued.
    void startNext.refresh().then(() => {
      const words = here ? startNext.resumedWords() : '';
      toast(`Auto map resumed on ${maps.map((map) => `#${String(map.mapNumber)}`).join(', ')}.${words === '' ? '' : ` ${words}`}`, 12_000);
    });
  },
  running: (maps) => void notificationInbox.resolveAutoMapStops(maps),
  changed: () => {
    // A limit can stop a batch after its queue drained, when nothing polls the batches any more.
    void startNext.refresh();
    showAutoMap();
  },
});

/** Repaint everything that shows the auto map: the menu and mark, the cards and the topbar control. */
function showAutoMap(): void {
  syncAutoMap();
  repaintCards();
  startNext.render();
}

const autoMapDialog = mountAutoMapDialog({
  autoMaps,
  context: () => (snapshot === null || currentMap() === null ? null : { repo: snapshot.repo, mapNumber: currentMap()?.number ?? 0 }),
  cap: handOffCap,
  onChange: showAutoMap,
});

/** The map-name menu's Auto map switch and mark follow the map on screen. */
function syncAutoMap(): void {
  const map = currentMap();
  if (snapshot === null || map === null) {
    navigation?.setAutoMap(null);
    return;
  }
  const { enabled, setUp, tier, resumeAfterLimits } = autoMaps.setting(snapshot.repo, map.number);
  navigation?.setAutoMap({ enabled, setUp, tier, resumeAfterLimits, wait: autoMaps.wait(snapshot.repo, map.number) });
}

const startNext = mountStartNext({
  context: () => {
    const map = currentMap();
    return snapshot === null || map === null ? null : { repo: snapshot.repo, map };
  },
  handOffs: () => handOffRecords,
  onChange: () => {
    // The server turns an auto map off on a usage limit while a batch runs, so look again when the batches change.
    void autoMaps.refresh();
    repaintCards();
  },
  refreshHandOffs: () => handOffSurface.refresh(),
  toast,
  autoMap: {
    wait: () => {
      const map = currentMap();
      return snapshot === null || map === null ? null : autoMaps.wait(snapshot.repo, map.number);
    },
    resume: () => {
      const map = currentMap();
      if (snapshot !== null && map !== null) autoMaps.resume(snapshot.repo, map.number);
    },
    turnOff: () => {
      const map = currentMap();
      if (snapshot === null || map === null) return;
      autoMaps.disable(snapshot.repo, map.number);
      showAutoMap();
      toast(`Auto map turned off on #${String(map.number)}. Turn it back on from the map name.`);
    },
  },
});

let toastTimer: number | undefined;
let loadInFlight: Promise<boolean> | null = null;
let loadMode: 'initial' | 'manual' | 'background' | null = null;
let loadMapNumber: number | null = null;
let lastCheckedAt: number | null = null;
let backgroundSyncFailed = false;

function toast(message: string, ms = 4200): void {
  els.toast.textContent = message;
  els.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.hidden = true;
  }, ms);
}

/* ---------- data ---------- */

async function load(mode: 'initial' | 'manual' | 'background'): Promise<boolean> {
  const requestedMapNumber = parseRepoPagePath(window.location.pathname)?.mapNumber ?? null;
  if (loadInFlight !== null) {
    return loadMapNumber !== requestedMapNumber || mode === 'manual' && loadMode !== 'manual'
      ? loadInFlight.then(() => load(mode)) : loadInFlight;
  }
  loadMode = mode;
  loadMapNumber = requestedMapNumber;
  const query = mode === 'manual' ? '?refresh=1' : mode === 'background' ? '?check=1' : '';
  if (mode === 'manual') setSyncedBusy(syncedButton(), true);

  loadInFlight = (async () => {
    try {
      const endpoint = pageRoute === null ? '/api/snapshot' : scopedApiPath(pageRoute.repo, 'snapshot');
      const cached = mode === 'initial' ? routeData().peek<MapSnapshot>(endpoint) : null;
      const cachedMap = cached?.maps.find((map) => map.number === parseRepoPagePath(window.location.pathname)?.mapNumber);
      if (cached !== null && cachedMap?.ticketsLoaded === true) applySnapshot(cached, snapshot === null, true);
      // A settled map's tickets are read only once its page asks for them.
      const routedMapNumber = parseRepoPagePath(window.location.pathname)?.mapNumber ?? null;
      const params = new URLSearchParams(query.slice(1));
      if (cached !== null && mode === 'initial') params.set('check', '1');
      if (routedMapNumber !== null) params.set('map', String(routedMapNumber));
      const search = params.toString();
      const nextSnapshot = await readRouteJson<MapSnapshot>(`${endpoint}${search === '' ? '' : `?${search}`}`, true);
      // A queued destination read owns the view after a map switch.
      if ((parseRepoPagePath(window.location.pathname)?.mapNumber ?? null) !== requestedMapNumber) return true;
      // Initial display reads may restore a server snapshot without checking GitHub.
      if (mode !== 'initial') lastCheckedAt = Date.now();
      applySnapshot(nextSnapshot, mode === 'initial' && (snapshot === null || initialRouteTicketPending));
      if (mode === 'background') {
        const map = currentMap();
        if (map !== null && (view === 'prototypes' || ticketAt(map, selected)?.type === 'prototype')) prototypesFor(map, false, true);
      }
      // The page reloads on its own while open, which is when it hears of a notice the server left.
      if (mode === 'background') void autoMaps.refresh();
      if (planningHandOffId !== null) void loadPlanningHandoff();
      if (mode === 'initial' && selected !== null && view === 'map') {
        const node = els.nodes.querySelector<HTMLElement>(`.node[data-number="${String(selected)}"]`);
        // Placing the canvas centres a linked ticket; focus must not move a view the user has since moved.
        node?.focus({ preventScroll: true });
      }
      // The repository is only known once the snapshot lands, and the clone lookup is keyed to it.
      if (!workspaceAsked) void loadWorkspace().then(refreshLaunch);
      backgroundSyncFailed = false;
      return true;
    } catch (error) {
      if (mode !== 'background' || snapshot === null) {
        toast((error as Error).message || 'Could not read the maps.', 12000);
      } else if (!backgroundSyncFailed) {
        console.warn('Wayfinder automatic sync failed. Keeping the last successful map and retrying.', error);
        backgroundSyncFailed = true;
      }
      return false;
    } finally {
      loadInFlight = null;
      loadMode = null;
      loadMapNumber = null;
      setSyncedBusy(syncedButton(), false);
    }
  })();
  const succeeded = await loadInFlight;
  // Follow navigation only after releasing the old request, so the refresh
  // scheduler receives the destination's result and applies its retry backoff.
  if ((parseRepoPagePath(window.location.pathname)?.mapNumber ?? null) !== requestedMapNumber) return load(mode);
  return succeeded;
}

/** Paint cached reads immediately; only live reads reconcile alerts. */
function applySnapshot(nextSnapshot: MapSnapshot, initial: boolean, cached = false): void {
  const unchanged = !initial && snapshot !== null &&
    JSON.stringify({ ...snapshot, fetchedAt: undefined }) === JSON.stringify({ ...nextSnapshot, fetchedAt: undefined });
  if (!cached && snapshot !== null) notifyNewStalls(snapshot, nextSnapshot);
  snapshot = nextSnapshot;
  if (!cached) mapEventInbox.reconcileSnapshot(snapshot);
  if (unchanged) {
    renderSynced();
    if (!cached) flushPendingMapEvents();
    return;
  }
  const currentRoute = parseRepoPagePath(window.location.pathname);
  const routedMap = currentRoute?.mapNumber === null
    ? -1
    : snapshot.maps.findIndex((candidate) => candidate.number === currentRoute?.mapNumber);
  if (currentRoute?.mapNumber !== null && currentRoute?.mapNumber !== undefined && routedMap < 0) {
    if (!cached) window.location.replace(repoPath(snapshot.repo));
    return;
  }
  activeMap = routedMap >= 0 ? routedMap : Math.min(activeMap, Math.max(0, snapshot.maps.length - 1));
  navigation?.setSnapshot(snapshot, currentMap()?.number ?? null);
  navigation?.setActiveView(view);
  if (initial) {
    const openedMap = currentMap();
    if (openedMap !== null) rememberMapOpen(snapshot.repo, openedMap.number);
    if (initialRouteTicketPending) {
      const ticket = routedTicketNumber === null || openedMap === null ? undefined : ticketAt(openedMap, routedTicketNumber);
      if (!cached || ticket !== undefined) initialRouteTicketPending = false;
      // The cached map may already be on screen without the linked ticket.
      if (ticket !== undefined && openedMap !== null) placeAgain(openedMap.number);
      selected = ticket?.number ?? null;
    }
    inspectorTab = selected === null ? 'brief' : 'ticket';
  }
  render();
  if (!cached) flushPendingMapEvents();
}

/* ---------- small builders ---------- */

/** A ticket must belong to the current map to open in its panel. */
function ticketAt(map: WayfinderMap, number: number | null): Ticket | undefined {
  return map.tickets.find((ticket) => ticket.number === number);
}

/**
 * Linked ticket numbers, coloured by their state. Clicking one opens it in the panel; a number
 * the map has never read links out to GitHub instead.
 */
function ticketPills(map: WayfinderMap, numbers: readonly number[], withTitles = false): string {
  if (numbers.length === 0) return '<span class="none">—</span>';
  return numbers
    .map((number) => {
      const other = ticketAt(map, number);
      if (other === undefined) {
        const url = `https://github.com/${repoName()}/issues/${String(number)}`;
        return `<a class="pill is-outside" href="${escapeHtml(url)}" target="_blank" rel="noreferrer" style="--accent: var(--text-muted)" title="Fog: not on this map. Opens on GitHub."><span class="pill-text">#${String(number)}</span>${icon(icons.EXTERNAL)}</a>`;
      }
      const accent = STATE_STYLE[other.state].variable;
      const title = withTitles ? ` ${other.title}` : '';
      const label = `<span class="pill-text">${escapeHtml(`#${String(number)}${title}`)}</span>`;
      return `<button type="button" class="pill" style="--accent: var(${accent})" data-jump="${String(number)}" title="${escapeHtml(other.title)}">${label}</button>`;
    })
    .join('');
}

function dependents(map: WayfinderMap, number: number): number[] {
  return map.tickets.filter((ticket) => ticket.blockedBy.includes(number)).map((ticket) => ticket.number);
}

function pullRequestOf(map: WayfinderMap, number: number): TicketPullRequest | undefined {
  return map.pullRequests.find((pullRequest) => pullRequest.ticket === number);
}

function stallOf(map: WayfinderMap, number: number): Stall | undefined {
  return map.stalled.find((stall) => stall.ticket === number);
}

function stallCopy(map: WayfinderMap, ticket: Ticket, stall: Stall): StallWords {
  const handOff = ticketHandOff(map, ticket.number);
  return stallWords(stall, ticket.assignee, handOff !== undefined && handOff.threadId === null, Date.now());
}

function onCriticalPath(map: WayfinderMap, number: number): boolean {
  return map.criticalPath.remaining > 0 && map.criticalPath.tickets.includes(number);
}

/* ---------- archive ---------- */

/** The opened map's Restore: in flight, failed with a message, or done from this page. */
const archiveCard: { busy: boolean; error: string | null; restored: number | null } = { busy: false, error: null, restored: null };

/** An opened archived map stays archived and says so, with Restore and the way back to Archived maps. */
function renderArchiveCard(): void {
  const map = currentMap();
  const keep = document.activeElement instanceof HTMLElement && els.archiveCard.contains(document.activeElement)
    ? (document.activeElement.matches('[data-restore-map]') ? '[data-restore-map]' : document.activeElement.matches('[data-archive-retry]') ? '[data-archive-retry]' : null)
    : null;
  const html = map === null || snapshot === null
    ? ''
    : archivedMapCardHtml(map, {
        busy: archiveCard.busy,
        error: archiveCard.error,
        restored: archiveCard.restored === map.number,
        autoMap: autoMaps.setting(snapshot.repo, map.number).enabled,
        backHref: archivedMapsPath(snapshot.repo),
        backLabel: 'Archived maps',
        activeHref: repoPath(snapshot.repo),
      });
  els.archiveCard.hidden = html === '';
  els.app.classList.toggle('has-archive-card', html !== '');
  setTrustedHtml(els.archiveCard, html);
  paintIcons(els.archiveCard);
  if (keep !== null) els.archiveCard.querySelector<HTMLElement>(keep)?.focus();
}

async function restoreOpenedMap(): Promise<void> {
  const map = currentMap();
  if (snapshot === null || map === null || map.settled === null || archiveCard.busy) return;
  archiveCard.busy = true;
  archiveCard.error = null;
  renderArchiveCard();
  const repo = snapshot.repo;
  try {
    const response = await fetch(scopedApiPath(repo, 'settle'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ map: map.number, settled: false }) });
    const value = (await response.json()) as MapSnapshot | { error?: string };
    if (!response.ok) throw new Error(('error' in value ? value.error : undefined) ?? 'Request failed.');
    archiveCard.busy = false;
    archiveCard.restored = map.number;
    routeData().remember(scopedApiPath(repo, 'snapshot'), value);
    applySnapshot(value as MapSnapshot, false);
    // Restored and open, it is watched again, so its events come to the inbox.
    if (map.open) mapEventInbox.openMap(repo, map.number);
    els.archiveCard.querySelector<HTMLElement>('a')?.focus();
  } catch (error) {
    archiveCard.busy = false;
    archiveCard.error = error instanceof TypeError || !(error instanceof Error) || error.message === '' ? "Your archive choices couldn't be saved on this computer." : error.message;
    renderArchiveCard();
    els.archiveCard.querySelector<HTMLElement>('[data-archive-retry]')?.focus();
  }
}

els.archiveCard.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-restore-map], [data-archive-retry]') : null;
  if (target === null || target.getAttribute('aria-disabled') === 'true') return;
  void restoreOpenedMap();
});

/* ---------- render ---------- */

function render(): void {
  if (snapshot === null) return;
  const viewTitle = view === 'map' ? 'Map' : view === 'table' ? 'Table' : 'Prototypes';
  document.title = `${viewTitle} · ${snapshot.repo} · Wayfinder`;

  els.warnings.hidden = snapshot.warnings.length === 0;
  els.warnings.textContent = snapshot.warnings.join('  ·  ');

  const map = currentMap();
  if (selected !== null && (map === null || ticketAt(map, selected) === undefined)) selected = null;

  els.app.classList.toggle('is-prototypes', view === 'prototypes');
  renderSynced();
  renderPlanningHandoff();
  renderArchiveCard();
  renderFilters();
  renderKey();
  if (view === 'map') renderGraph();
  else if (view === 'table') renderTable();
  else renderPrototypes();
  renderInspector();
  navigation?.setStartNext(startNext.menuLabel());
  syncAutoMap();
  startNext.render();
}

function renderSynced(): void {
  if (snapshot === null) return;
  const fetched = lastCheckedAt ?? Date.parse(snapshot.fetchedAt);
  setSyncedLabel(syncedButton(), Number.isNaN(fetched) ? '' : syncedLabel(Date.now() - fetched));
}

function renderFilters(): void {
  const map = currentMap();
  if (map === null) {
    setTrustedHtml(els.filters, '');
    return;
  }
  const chip = (key: TicketFilter | null, label: string, path: string | null, count: number, variable: string | null): string =>
    `<button type="button" class="fchip${filter === key ? ' is-on' : ''}" data-filter="${key ?? ''}" aria-pressed="${String(filter === key)}"${
      variable === null ? '' : ` style="--accent: var(${variable})"`
    }${count === 0 && filter !== key ? ' disabled' : ''}>${path === null ? '' : icon(path)}${escapeHtml(label)} <b>${String(count)}</b></button>`;

  const counts = countStates(map);
  const states = STATE_ORDER.map((state) => chip(state, STATE_STYLE[state].long, STATE_STYLE[state].icon, counts[state], STATE_STYLE[state].variable));
  const types = TICKET_TYPES.map((type) =>
    chip(type, TYPE_STYLE[type].label, TYPE_STYLE[type].icon, allTickets(map).filter((ticket) => ticket.type === type).length, null),
  );
  const untyped = allTickets(map).filter((ticket) => ticket.type === null).length;
  if (untyped > 0) types.push(chip('untyped', UNTYPED.label, UNTYPED.icon, untyped, null));
  const inT3 = inT3TicketNumbers(map);
  const inT3Chip = inT3.size === 0 ? '' : chip('in-t3', 'In T3 Code', icons.PLAY, inT3.size, 'state-claimed');

  setTrustedHtml(els.filters, `${chip(null, 'All', null, allTickets(map).length, null)}${states.join('')}<span class="filter-sep" role="none"></span>${types.join('')}${inT3Chip === '' ? '' : `<span class="filter-sep" role="none"></span>${inT3Chip}`}`);
}

function renderKey(): void {
  const states = STATE_ORDER.map((state) => {
    const style = STATE_STYLE[state];
    return `<div class="keyrow"><span style="color: var(${style.variable}); display: flex">${icon(style.icon)}</span><b>${escapeHtml(style.long)}</b>${escapeHtml(style.blurb)}</div>`;
  }).join('');
  const types = TICKET_TYPES.map((type) => {
    const style = TYPE_STYLE[type];
    return `<div class="keyrow is-type">${icon(style.icon)}<b>${escapeHtml(style.label)}</b>${escapeHtml(style.blurb)}</div>`;
  }).join('');
  setTrustedHtml(els.keyMenu, `${states}<div class="menu-sep"></div>${SIGNAL_KEY_ROWS}<div class="menu-sep"></div>${types}`);
}

/** A card's chip while its ticket waits in a Start next batch or is being handed off. */
function batchChip(ticketNumber: number): string | null {
  const map = currentMap();
  return snapshot === null || map === null ? null : batchCardChip(startNext.batches(), snapshot.repo, map.number, ticketNumber);
}

/** A card for a ticket that belongs to this map. */
function nodeHtml(ticket: Ticket, position: PositionedNode): string {
  const style = STATE_STYLE[ticket.state];
  const map = currentMap();
  const handOff = ticketHandOff(map, ticket.number);
  const queued = batchChip(ticket.number);
  const showsHandOff = cardShowsHandOff(ticket.state, handOff, queued !== null);
  const stall = map === null ? undefined : stallOf(map, ticket.number);
  const stalled = map === null || stall === undefined ? null : stallCopy(map, ticket, stall);
  const pullRequest = map === null ? undefined : pullRequestOf(map, ticket.number);
  const critical = map !== null && onCriticalPath(map, ticket.number);
  const plainMeta =
    ticket.state === 'blocked'
      ? `blocked by ${ticket.openBlockers.map((n) => `#${String(n)}`).join(', ')}`
      : ticket.assignee !== null
        ? `@${ticket.assignee}`
        : (ticket.type ?? 'untyped');
  // #125: a stall says so; otherwise the PR, its checks and review take the line `@assignee` had.
  const wait = map === null || snapshot === null ? null : autoMaps.wait(snapshot.repo, map.number);
  const autoNote = map === null || snapshot === null ? null
    : wait !== null ? waitCardNote(ticket.state, ticket.number, wait, new Date())
      : autoCardNote(ticket.state, ticket.type, autoMaps.setting(snapshot.repo, map.number));
  const meta =
    stalled !== null
      ? `<span class="signal-meta">${icon(icons.CLOCK)}${escapeHtml(`Stalled · ${stalled.short}`)}</span>`
      : pullRequest !== undefined
        ? pullRequestMetaHtml(pullRequest)
        : autoNote !== null
          ? autoCardMetaHtml(autoNote, wait !== null)
          : escapeHtml(plainMeta);
  const signals = [
    critical ? 'on the critical path' : '',
    stalled === null ? '' : `stalled, ${stalled.short}`,
    pullRequest === undefined ? '' : pullRequestText(pullRequest),
  ].filter((part) => part !== '');

  return `<button type="button" class="node${ticket.state === 'done' ? ' is-done' : ''}${stalled === null ? '' : ' is-stalled'}"
    data-number="${String(ticket.number)}"
    style="--accent: var(${style.variable}); left:${String(position.x)}px; top:${String(position.y)}px; width:${String(position.width)}px; height:${String(position.height)}px"
    aria-label="${escapeHtml(`#${String(ticket.number)} ${ticket.title}, ${style.label}${handOff === undefined || (queued !== null && !showsHandOff) ? '' : `, hand-off ${handOffPresentation(handOff).label}`}${signals.map((part) => `, ${part}`).join('')}`)}">
    <span class="node-top">
      ${typeGlyph(ticket.type)}
      <span class="num">#${String(ticket.number)}</span>
      ${showsHandOff && handOff !== undefined ? handOffPill(handOff, true) : (queued ?? stateChip(ticket.state))}
    </span>
    <span class="title">${escapeHtml(ticket.title)}</span>
    <span class="meta">${meta}</span>
  </button>`;
}

function renderGraph(): void {
  const restoreFocus = rememberControlFocus(els.nodes);
  els.canvasWrap.hidden = false;
  els.tableWrap.hidden = true;
  els.protoWrap.hidden = true;
  hideCard();

  const map = currentMap();
  if (map === null || map.tickets.length === 0) {
    drawn = { cards: [], work: [] };
    renderCanvasControls();
    setTrustedHtml(els.nodes, '<p class="empty">This map has no tickets yet.</p>');
    setTrustedHtml(els.edges, '');
    return;
  }

  const layout = layoutTickets(graphTickets(map), DEFAULT_LAYOUT);
  const byNumber = new Map(map.tickets.map((ticket) => [ticket.number, ticket]));
  const positions = new Map(layout.nodes.map((node) => [node.number, node]));
  const critical = map.criticalPath.remaining > 0 ? criticalEdges(map.criticalPath) : new Set<string>();

  // The view stays put when a refresh resizes the map, so it no longer shows all of it: Fit is off again.
  if (canvasMode === 'fit' && (els.canvas.style.width !== `${String(layout.width)}px` || els.canvas.style.height !== `${String(layout.height)}px`)) canvasMode = null;
  els.canvas.style.width = `${String(layout.width)}px`;
  els.canvas.style.height = `${String(layout.height)}px`;

  setTrustedHtml(els.nodes, layout.nodes
    .map((position) => {
      const ticket = byNumber.get(position.number);
      return ticket ? nodeHtml(ticket, position) : '';
    })
    .join(''));

  if (homedMap !== map.number) {
    homedMap = map.number;
    requestAnimationFrame(placeCanvas);
  }
  drawn = { cards: layout.nodes, work: workCards(map.tickets, layout.nodes) };
  renderCanvasControls();

  els.edges.setAttribute('viewBox', `0 0 ${String(layout.width)} ${String(layout.height)}`);
  els.edges.setAttribute('width', String(layout.width));
  els.edges.setAttribute('height', String(layout.height));
  setTrustedHtml(els.edges, layout.edges
    .map((edge) => {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) return '';
      const target = byNumber.get(edge.to);
      const live = target === undefined ? byNumber.get(edge.from)?.open === true : target.openBlockers.includes(edge.from);
      const x1 = from.x + from.width;
      const y1 = from.y + from.height / 2;
      const x2 = to.x;
      const y2 = to.y + to.height / 2;
      const bend = Math.max(28, (x2 - x1) / 2);
      const classes = [live ? 'is-live' : '', critical.has(edgeKey(edge.from, edge.to)) ? 'is-critical' : ''].filter((name) => name !== '').join(' ');
      return `<path class="${classes}" data-from="${String(edge.from)}" data-to="${String(edge.to)}" d="M${String(x1)},${String(y1)} C${String(x1 + bend)},${String(y1)} ${String(x2 - bend)},${String(y2)} ${String(x2)},${String(y2)}" />`;
    })
    .join(''));

  syncHighlights();
  restoreFocus();
}

function renderTable(): void {
  const restoreFocus = rememberControlFocus(els.tableWrap);
  els.canvasWrap.hidden = true;
  els.tableWrap.hidden = false;
  els.protoWrap.hidden = true;
  hideCard();

  const map = currentMap();
  if (map === null) {
    setTrustedHtml(els.tableWrap, '');
    restoreFocus();
    return;
  }

  const rows = allTickets(map)
    .map((ticket) => {
      const style = STATE_STYLE[ticket.state];
      const pullRequest = pullRequestOf(map, ticket.number);
      const stall = stallOf(map, ticket.number);
      const notes = [
        onCriticalPath(map, ticket.number) ? 'On the critical path' : '',
        stall === undefined ? '' : `Stalled: ${stallCopy(map, ticket, stall).short}`,
      ].filter((note) => note !== '');
      return `<tr data-number="${String(ticket.number)}">
        <td class="num">#${String(ticket.number)}</td>
        <td><span class="typecell">${icon(typeStyle(ticket.type).icon)}${escapeHtml(typeStyle(ticket.type).label)}</span></td>
        <td><button type="button" class="table-ticket" data-table-ticket="${String(ticket.number)}" aria-label="Open ticket #${String(ticket.number)}: ${escapeHtml(ticket.title)}">${escapeHtml(ticket.title)}</button></td>
        <td><span class="cellchip" style="--accent: var(${style.variable})">${icon(style.icon)}${escapeHtml(style.label)}</span></td>
        <td>${ticket.assignee === null ? '—' : escapeHtml(`@${ticket.assignee}`)}</td>
        <td>${pullRequest === undefined ? '—' : `<a href="${escapeHtml(pullRequest.url)}" target="_blank" rel="noreferrer">${escapeHtml(pullRequestText(pullRequest))}</a>`}</td>
        <td>${notes.length === 0 ? '—' : escapeHtml(notes.join('. '))}</td>
        <td class="num">${ticket.blockedBy.length === 0 ? '—' : ticket.blockedBy.map((n) => `#${String(n)}`).join(', ')}</td>
      </tr>`;
    })
    .join('');

  setTrustedHtml(els.tableWrap, `<table>
    <thead><tr>
      <th class="num">Issue</th><th>Type</th><th>Title</th><th>State</th><th>Assignee</th><th>Pull request</th><th>Notes</th><th class="num">Blocked by</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`);

  syncHighlights();
  restoreFocus();
}

/* ---------- prototypes: fetched per map on demand, since each one costs GitHub calls ---------- */

type PrototypeLoad = { status: 'loading' } | { status: 'ready'; list: Prototype[] } | { status: 'failed'; error: string };

const prototypeLoads = new Map<number, PrototypeLoad>();
const prototypeRequests = new Set<number>();

function prototypesFor(map: WayfinderMap, force = false, background = false): PrototypeLoad {
  const existing = prototypeLoads.get(map.number);
  if (existing !== undefined && !force && (!background || prototypeRequests.has(map.number))) return existing;
  const endpoint = `${scopedApiPath(repoName(), 'prototypes')}?map=${String(map.number)}`;
  const previous = existing?.status === 'ready' ? existing.list : routeData().peek<Prototype[]>(endpoint);
  const loading: PrototypeLoad = previous === null ? { status: 'loading' } : { status: 'ready', list: previous };
  prototypeLoads.set(map.number, loading);
  prototypeRequests.add(map.number);
  void (async () => {
    let next: PrototypeLoad;
    try {
      const body: unknown = await readRouteJson<Prototype[]>(`${endpoint}${force ? '&refresh=1' : ''}`, true);
      if (!Array.isArray(body)) {
        next = { status: 'failed', error: 'The prototype response was invalid.' };
      } else {
        next = { status: 'ready', list: body as Prototype[] };
      }
    } catch (error) {
      next = previous === null ? { status: 'failed', error: (error as Error).message } : { status: 'ready', list: previous };
      if (previous !== null && force) toast((error as Error).message, 8000);
    }
    if (prototypeLoads.get(map.number) !== loading) return;
    prototypeRequests.delete(map.number);
    if ((force || background) && previous !== null && next.status === 'ready') {
      for (const notification of changedPrototypeNotifications(repoName(), map, previous, next.list)) void publishNotification(notification);
    }
    prototypeLoads.set(map.number, next);
    if (currentMap()?.number !== map.number) return;
    navigation?.setPrototypeCount(next.status === 'ready' ? next.list.length : null);
    if (background && next.status === 'ready' && JSON.stringify(previous) === JSON.stringify(next.list)) return;
    if (view === 'prototypes') renderPrototypes();
    renderTicketPrototype();
  })();
  return loading;
}

function renderPrototypes(): void {
  els.canvasWrap.hidden = true;
  els.tableWrap.hidden = true;
  els.protoWrap.hidden = false;
  hideCard();

  const map = currentMap();
  if (map === null) {
    setTrustedHtml(els.protoWrap, '');
    return;
  }

  const load = prototypesFor(map);
  if (load.status === 'loading') {
    navigation?.setPrototypeCount(null);
    setTrustedHtml(els.protoWrap, prototypeBoardLoadingHtml());
    return;
  }
  if (load.status === 'failed') {
    navigation?.setPrototypeCount(null);
    setTrustedHtml(els.protoWrap, prototypeBoardErrorHtml(load.error));
    paintIcons(els.protoWrap);
    return;
  }
  navigation?.setPrototypeCount(load.list.length);
  setTrustedHtml(els.protoWrap, prototypeBoardHtml(repoName(), map, load.list));
  paintIcons(els.protoWrap);
  fitPrototypeThumbs(els.protoWrap);
}

/** The ticket panel's prototype block, filled in place once the list arrives. */
function ticketPrototypeHtml(map: WayfinderMap, ticket: Ticket): string {
  const load = prototypeLoads.get(map.number);
  const mine = load?.status === 'ready' ? load.list.filter((prototype) => prototype.ticketNumber === ticket.number) : [];
  if (ticket.type !== 'prototype' && mine.length === 0) return '';
  const body =
    load === undefined || load.status === 'loading'
      ? '<p class="hint">Looking for its prototype…</p>'
      : load.status === 'failed'
        ? `<p class="hint">${escapeHtml(`Could not read the prototypes: ${load.error}`)}</p>`
        : mine.length === 0
          ? `<p class="hint">No prototype yet. It will be kept on <code>${escapeHtml(prototypeBranch(ticket))}</code>.</p>`
          : mine.map((prototype) => prototypeTileHtml(repoName(), prototype, { eyebrow: 'Prototype', title: ticket.title })).join('');
  return `<section class="ticket-proto">${mine.length === 0 ? '<span class="eyebrow">Prototype</span>' : ''}${body}</section>`;
}

function renderTicketPrototype(): void {
  const slot = document.getElementById('ticket-proto');
  const map = currentMap();
  const ticket = map === null ? undefined : ticketAt(map, selected);
  if (slot === null || map === null || ticket === undefined) return;
  setTrustedHtml(slot, ticketPrototypeHtml(map, ticket));
  fitPrototypeThumbs(slot);
}

/**
 * Selection, hover and filter only flip classes, so a hover never rebuilds the canvas
 * and the pan position survives. Hovering a ticket fades everything off its chain.
 */
function syncHighlights(): void {
  const map = currentMap();
  if (map === null) return;
  const byNumber = new Map(allTickets(map).map((ticket) => [ticket.number, ticket]));
  const inT3 = inT3TicketNumbers(map);
  const matches = (ticket: Ticket): boolean => matchesFilter(ticket, filter, inT3) && matchesQuery(ticket, query);
  const shown = (number: number): boolean => {
    const ticket = byNumber.get(number);
    return ticket !== undefined && matches(ticket);
  };
  const chain: Lineage | null = hovered === null ? null : lineage(graphTickets(map), hovered);
  const related = (number: number): boolean =>
    chain === null || number === hovered || chain.upstream.has(number) || chain.downstream.has(number);

  for (const node of els.nodes.querySelectorAll<HTMLElement>('.node')) {
    const number = Number(node.dataset['number']);
    node.classList.toggle('is-selected', number === selected);
    node.classList.toggle('is-dim', !related(number) || !shown(number));
  }

  for (const path of els.edges.querySelectorAll<SVGPathElement>('path')) {
    const edge = { from: Number(path.dataset['from']), to: Number(path.dataset['to']) };
    const onPath = chain !== null && hovered !== null && onLineage(edge, hovered, chain);
    path.classList.toggle('is-path', onPath);
    path.classList.toggle('is-dim', chain === null ? !(shown(edge.from) && shown(edge.to)) : !onPath);
  }

  for (const row of els.tableWrap.querySelectorAll<HTMLElement>('tr[data-number]')) {
    const number = Number(row.dataset['number']);
    row.hidden = !shown(number);
    row.classList.toggle('is-selected', number === selected);
  }
}

/* ---------- hover card ---------- */

let cardTimer: number | undefined;

function showCard(node: HTMLElement, ticket: Ticket, map: WayfinderMap): void {
  const style = STATE_STYLE[ticket.state];
  const excerpt = ticket.body.replace(/[#*`>_[\]]/g, '').replace(/\s+/g, ' ').trim();
  els.hovercard.style.setProperty('--accent', `var(${style.variable})`);
  setTrustedHtml(els.hovercard, `
    <div class="node-top">${typeGlyph(ticket.type)}<span class="num">#${String(ticket.number)}</span>${stateChip(ticket.state)}</div>
    <div class="htitle">${escapeHtml(ticket.title)}</div>
    ${excerpt.length === 0 ? '' : `<div class="hbody">${escapeHtml(excerpt.slice(0, 280))}</div>`}
    <dl class="relations">
      <dt>Needs</dt><dd>${ticketPills(map, ticket.blockedBy, true)}</dd>
      <dt>Unlocks</dt><dd>${ticketPills(map, dependents(map, ticket.number), true)}</dd>
    </dl>
    <div class="hint-row">Click to open${ticket.state === 'frontier' ? ' · ready to start' : ''}</div>`);

  const rect = node.getBoundingClientRect();
  const width = 320;
  let left = rect.right + 14;
  if (left + width > window.innerWidth - 12) left = rect.left - width - 14;
  els.hovercard.style.left = `${String(Math.max(12, left))}px`;
  els.hovercard.style.top = '0px';
  const top = Math.min(Math.max(12, rect.top - 4), window.innerHeight - els.hovercard.offsetHeight - 12);
  els.hovercard.style.top = `${String(top)}px`;
  els.hovercard.classList.add('is-on');
}

function hideCard(): void {
  window.clearTimeout(cardTimer);
  els.hovercard.classList.remove('is-on');
}

function setHovered(node: HTMLElement | null): void {
  const number = node === null ? null : Number(node.dataset['number']);
  if (number === hovered) return;
  hovered = number;
  syncHighlights();
  hideCard();
  const map = currentMap();
  const ticket = map === null ? undefined : ticketAt(map, number);
  if (node === null || map === null || ticket === undefined || els.canvasWrap.classList.contains('is-panning')) return;
  cardTimer = window.setTimeout(() => showCard(node, ticket, map), 220);
}

/* ---------- inspector: the map brief and the open ticket, one tab each ---------- */

function renderInspector(): void {
  const restoreFocus = rememberControlFocus(els.inspector);
  const map = currentMap();
  if (map === null) {
    setTrustedHtml(els.inspector, '');
    return;
  }

  const ticket = ticketAt(map, selected) ?? null;
  const tab = ticket === null ? 'brief' : inspectorTab;
  const previous = els.inspector.querySelector('.insp-panel');
  const scrollTop = previous?.getAttribute('data-tab') === `${tab}:${String(selected)}` ? previous.scrollTop : 0;

  setTrustedHtml(els.inspector, `
    <div class="insp-tabs">
      <div class="segmented" role="tablist" aria-label="Panel">
        <button type="button" ${tabAttrs('insp-tab-brief', 'insp-panel', tab === 'brief')} class="seg${tab === 'brief' ? ' is-on' : ''}" data-panel="brief">Brief</button>
        <button type="button" ${tabAttrs('insp-tab-ticket', 'insp-panel', tab === 'ticket')} class="seg${tab === 'ticket' ? ' is-on' : ''}" data-panel="ticket"${ticket === null ? ' disabled' : ''}>${
          ticket === null ? 'Ticket' : `Ticket #${String(ticket.number)}`
        }</button>
      </div>
    </div>
    <div class="insp-panel" ${tabPanelAttrs('insp-panel', `insp-tab-${tab}`)} data-tab="${tab}:${String(selected)}">${tab === 'ticket' && ticket !== null ? ticketHtml(map, ticket) : briefHtml(map)}</div>`);

  const panel = els.inspector.querySelector('.insp-panel');
  if (panel !== null) panel.scrollTop = scrollTop;
  fitPrototypeThumbs(els.inspector);
  restoreFocus();
}

function briefHtml(map: WayfinderMap): string {
  const counts = countStates(map);
  const total = allTickets(map).length;
  const rows = STATE_ORDER.map((state) => {
    const style = STATE_STYLE[state];
    const on = filter === state;
    return `<button type="button" class="srow${on ? ' is-on' : ''}" data-filter="${state}" aria-pressed="${String(on)}" style="--accent: var(${style.variable})"${
      counts[state] === 0 && !on ? ' disabled' : ''
    }>${icon(style.icon)}${escapeHtml(style.long)}<b>${String(counts[state])}</b></button>`;
  }).join('');

  const sections = SECTIONS.filter(([key]) => map.sections[key].trim().length > 0);
  if (!sections.some(([key]) => key === briefSection)) briefSection = sections[0]?.[0] ?? 'destination';
  const tabs = sections
    .map(([key, label]) => {
      const count = key === 'destination' ? 0 : listItemCount(map.sections[key]);
      return `<button type="button" ${tabAttrs(`brief-tab-${key}`, 'brief-panel', key === briefSection)} class="tab${key === briefSection ? ' is-on' : ''}" data-section="${key}">${escapeHtml(label)}${
        count > 0 ? ` <span class="badge">${String(count)}</span>` : ''
      }</button>`;
    })
    .join('');

  return `<div class="brief">
    <span class="eyebrow"><a href="${escapeHtml(map.url)}" target="_blank" rel="noreferrer">Map · #${String(map.number)} ↗</a></span>
    <h1>${escapeHtml(map.title)}</h1>
    <div class="summary">
      <div class="ring">${progressRing(counts, total)}<div class="lbl"><b>${String(counts.done)}/${String(total)}</b><span>done</span></div></div>
      <div class="status-rows">${rows}</div>
    </div>
    ${
      sections.length === 0
        ? '<p class="hint">This map has no brief yet.</p>'
        : `<div class="tabs" role="tablist" aria-label="Brief sections">${tabs}</div><div class="prose" ${tabPanelAttrs('brief-panel', `brief-tab-${briefSection}`)}>${renderMarkdown(map.sections[briefSection])}</div>`
    }
  </div>`;
}

function ticketHtml(map: WayfinderMap, ticket: Ticket): string {
  if (ticket.type === 'prototype') prototypesFor(map);
  const style = STATE_STYLE[ticket.state];
  const waitingOn = ticket.openBlockers.map((n) => `#${String(n)}`);
  const startable = startableReason(ticket);
  const trackedHandOff = ticketHandOff(map, ticket.number);
  const stall = stallOf(map, ticket.number);

  const banner =
    stall !== undefined
      ? `<b>Stalled.</b> ${escapeHtml(stallCopy(map, ticket, stall).long)}`
      : ticket.state === 'blocked'
      ? `Waiting on <b>${escapeHtml(waitingOn.join(' and '))}</b>. Copy the prompt now; starting unlocks when ${waitingOn.length === 1 ? 'it closes' : 'they close'}.`
      : ticket.state === 'done'
        ? 'This ticket is closed.'
        : ticket.state === 'claimed' && ticket.assignee !== null
          ? `<b>@${escapeHtml(ticket.assignee)}</b> is on it.`
          : null;

  return `
    <div class="dhead">
      ${typeGlyph(ticket.type)}
      <span class="num">#${String(ticket.number)}</span>
      ${stateChip(ticket.state)}
      <a class="iconbtn" href="${escapeHtml(ticket.url)}" target="_blank" rel="noreferrer" title="Open on GitHub" aria-label="Open on GitHub">${icon(icons.EXTERNAL)}</a>
    </div>
    <h2 class="dtitle">${escapeHtml(ticket.title)}</h2>
    ${banner === null ? '' : stall !== undefined ? `<div class="banner" style="--accent: var(--text-muted)">${icon(icons.CLOCK)}<span>${banner}</span></div>` : `<div class="banner" style="--accent: var(${style.variable})">${icon(style.icon)}<span>${banner}</span></div>`}
    <dl class="facts">
      <dt>Type</dt><dd>${icon(typeStyle(ticket.type).icon)}${escapeHtml(typeStyle(ticket.type).label)}</dd>
      <dt>Assignee</dt><dd>${ticket.assignee === null ? '<span class="none">unclaimed</span>' : escapeHtml(`@${ticket.assignee}`)}</dd>
      <dt>Needs</dt><dd>${ticketPills(map, ticket.blockedBy)}</dd>
      <dt>Unlocks</dt><dd>${ticketPills(map, dependents(map, ticket.number))}</dd>
    </dl>
    <div id="ticket-proto">${ticketPrototypeHtml(map, ticket)}</div>
    <div class="launch">
      ${startable === null ? `<div class="runwith" id="runwith">${runWithHtml(ticket.number)}</div>` : ''}
      <div id="launch-slot">${launchSlotHtml(ticket, trackedHandOff)}</div>
    </div>
    ${promptSectionHtml(ticket.number)}
    <div class="body-text prose">${ticket.body.trim().length === 0 ? '<p class="none">No description on the issue.</p>' : renderMarkdown(ticket.body)}</div>`;
}

/* ---------- model picker ---------- */

function repoName(): string {
  return snapshot?.repo ?? '';
}

/** The ticket panel's "Run as" block: a tier switch, then the tier's model, editable for this one hand-off. */
function runWithHtml(ticketNumber: number): string {
  const tier = ticketTier(repoName(), ticketNumber);
  const tiers = TIERS.map(
    (candidate) =>
      `<button type="button" class="seg${candidate === tier ? ' is-on' : ''}" data-tier="${candidate}" aria-pressed="${String(candidate === tier)}" title="${escapeHtml(TIER_HINT[candidate])}">${TIER_LABEL[candidate]}</button>`,
  ).join('');
  return `
    <div class="runwith-row">
      <span class="runwith-label">Run as</span>
      <div class="segmented" role="group" aria-label="Task tier">${tiers}</div>
      <a class="linkish" href="/settings?section=tasks">Defaults</a>
    </div>
    <div class="runwith-row picker" id="ticket-picker">${ticketPickerHtml(tier)}</div>`;
}

function ticketChoiceKey(ticketNumber: number): string {
  return `${repoName().toLowerCase()}#${String(ticketNumber)}`;
}

function ticketPickerHtml(tier: Tier): string {
  const state = currentCatalog();
  if (state.status === 'loading') return '<span class="hint">Loading T3 Code models…</span>';
  if (state.status === 'unavailable') return `<span class="hint">${escapeHtml(state.reason)} T3 Code will pick the model.</span>`;
  const key = selected === null ? null : ticketChoiceKey(selected);
  const saved = key !== null && ticketModelChoices.has(key) ? ticketModelChoices.get(key) : tierDefaults()[tier];
  const choice = liveChoice(state.catalog, saved);
  return (
    modelSelectHtml(state.catalog, choice, 'id="ticket-model" aria-label="Model"') +
    effortSelectHtml(findModel(state.catalog, choice), choice?.effort?.value, 'id="ticket-effort"')
  );
}

/** The model the ticket panel is set to right now, or null for T3 Code's default. */
function pickedModel(): ModelChoice | null {
  const state = currentCatalog();
  const modelSelect = document.getElementById('ticket-model');
  if (state.status !== 'ready' || !(modelSelect instanceof HTMLSelectElement)) return null;
  const effortSelect = document.getElementById('ticket-effort');
  return readChoice(state.catalog, modelSelect, effortSelect instanceof HTMLSelectElement ? effortSelect : null);
}

/** Swap the effort select for the one the newly picked model takes, at that model's default. */
function refreshEffort(modelSelect: HTMLSelectElement, effortId: string, attrs: string): void {
  const state = currentCatalog();
  if (state.status !== 'ready') return;
  const [instanceId = '', ...rest] = modelSelect.value.split('::');
  const model = findModel(state.catalog, { instanceId, model: rest.join('::') });
  document.getElementById(effortId)?.remove();
  insertTrustedHtml(modelSelect, 'afterend', effortSelectHtml(model, undefined, attrs));
}

/** Put a fresh picker in the ticket panel once the catalog arrives or the defaults change. */
function refreshTicketPicker(): void {
  const picker = document.getElementById('ticket-picker');
  if (picker === null || selected === null) return;
  setTrustedHtml(picker, ticketPickerHtml(ticketTier(repoName(), selected)));
}

/* ---------- local clone ---------- */

/** What the server says about the checkout T3 Code would run this repo's threads in. */
type WorkspaceView =
  | { status: 'ready'; path: string; canChoose: boolean }
  | { status: 'choose'; candidates: string[]; canChoose: boolean };

let workspace: WorkspaceView | null = null;
let workspaceAsked = false;

async function loadWorkspace(): Promise<void> {
  workspaceAsked = true;
  try {
    const response = await fetch(scopedApiPath(repoName(), 'workspace'));
    workspace = response.ok ? ((await response.json()) as WorkspaceView) : null;
  } catch {
    // Leave it unknown: the hand-off still answers with its own fallback.
    workspace = null;
  }
}

function startableReason(ticket: Ticket): string | null {
  if (ticket.state === 'done') return 'This ticket is closed.';
  if (ticket.state === 'blocked') return `Waiting on ${ticket.openBlockers.map((n) => `#${String(n)}`).join(', ')}.`;
  return null;
}

function selectedTicket(): Ticket | null {
  const map = currentMap();
  if (map === null || selected === null) return null;
  return ticketAt(map, selected) ?? null;
}

/**
 * The hand-off actions. T3 Code needs a checkout on disk, so when none is verified yet the
 * primary action becomes picking one and `Copy prompt` carries the ticket in the meantime.
 */
function launchHtml(ticket: Ticket): string {
  const startable = startableReason(ticket);
  const copy = `<button type="button" class="ghost" id="copy-prompt">${icon(icons.COPY)}Copy prompt</button>`;
  const start = (attrs = ''): string =>
    `<button type="button" class="primary" id="start-thread"${attrs}>${icon(icons.PLAY)}Open in T3 Code</button>`;

  if (startable !== null) return `<div class="launch-actions">${start(` disabled title="${escapeHtml(startable)}"`)}${copy}</div>`;
  // Still looking, or T3 Code has a verified clone: hand off straight away.
  if (workspace === null || workspace.status === 'ready') return `<div class="launch-actions">${start()}${copy}</div>`;

  const choosable = workspace.candidates.length > 0 || workspace.canChoose;
  const hint = choosable
    ? `T3 Code needs a local clone of ${escapeHtml(repoName())}. Choose one to start a thread. The prompt is ready to copy.`
    : `T3 Code needs a local clone of ${escapeHtml(repoName())}. Run wayfinder-map inside one, or pick a folder in the desktop app. The prompt is ready to copy.`;
  const options = workspace.candidates.map((path) => `<option value="${escapeHtml(path)}">${escapeHtml(path)}</option>`).join('');
  const chooser = workspace.canChoose
    ? `<button type="button" class="${workspace.candidates.length === 0 ? 'primary' : 'ghost'}" id="choose-clone">${icon(icons.FOLDER)}Choose local clone</button>`
    : '';

  return `
    <p class="hint clone-hint">${hint}</p>
    ${
      workspace.candidates.length === 0
        ? ''
        : `<div class="clone-row">
            <select id="clone-path" aria-label="Local clone">${options}</select>
            <button type="button" class="primary" id="use-clone">Use this clone</button>
          </div>`
    }
    <div class="launch-actions">${chooser}${copy}</div>`;
}

/** A live hand-off offers only its thread; once it ends, its card sits above a fresh start. */
function launchSlotHtml(ticket: Ticket, handOff: HandOffStatusDto | undefined): string {
  const map = currentMap();
  const pullRequest = map === null ? undefined : pullRequestOf(map, ticket.number);
  const lines = pullRequest === undefined ? '' : pullRequestLinesHtml(pullRequest);
  // No hand-off, but GitHub knows a PR: the three lines get a card of their own.
  if (handOff === undefined) return `${lines === '' ? '' : `<section class="handoff-card signal-pr-card">${lines}</section>`}${launchHtml(ticket)}`;
  const card = handOffCardHtml(handOff, false, false, false, lines);
  return isLiveHandOff(handOff) ? card : `${card}${launchHtml(ticket)}`;
}

function refreshLaunch(): void {
  const slot = document.getElementById('launch-slot');
  const ticket = selectedTicket();
  if (slot !== null && ticket !== null) setTrustedHtml(slot, launchSlotHtml(ticket, ticketHandOff(currentMap(), ticket.number)));
  // The clone decides whether a start prepares a worktree, which the prompt names.
  if (ticket !== null && promptOpenFor === promptKey(ticket.number)) void loadPromptPreview();
}

/** Take a clone for this repository: one the user typed in the list, or one they pick in a folder dialog. */
async function setClone(body: { choose: true } | { path: string }): Promise<void> {
  for (const id of ['choose-clone', 'use-clone']) {
    const button = document.getElementById(id);
    if (button instanceof HTMLButtonElement) button.disabled = true;
  }
  try {
    const response = await fetch(scopedApiPath(repoName(), 'workspace'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as Partial<WorkspaceView> & { error?: string; cancelled?: boolean };
    if (result.status !== undefined) workspace = result as WorkspaceView;
    refreshLaunch();
    if (typeof result.error === 'string') toast(result.error, 9000);
    else if (result.cancelled !== true && result.status === 'ready') toast(`Threads will run in ${result.path}.`, 5000);
  } catch (error) {
    refreshLaunch();
    toast((error as Error).message, 9000);
  }
}

/* ---------- prompt preview ---------- */

/** The ticket whose "Prompt this sends" is open, so a redraw keeps it open. */
let promptOpenFor: string | null = null;
let promptPreview: { key: string; text: string } | null = null;
let promptRequest = 0;

function promptKey(ticketNumber: number): string {
  return `${repoName().toLowerCase()}#${String(currentMap()?.number ?? 0)}#${String(ticketNumber)}`;
}

function promptSectionHtml(ticketNumber: number): string {
  const key = promptKey(ticketNumber);
  const text = promptPreview?.key === key ? promptPreview.text : '…';
  return `<details class="sec" id="prompt-section"${promptOpenFor === key ? ' open' : ''}><summary>Prompt this sends</summary><pre class="prompt" id="prompt-preview">${escapeHtml(text)}</pre></details>`;
}

function showPrompt(key: string, text: string): void {
  // Any preview still loading is older than this one.
  promptRequest += 1;
  promptPreview = { key, text };
  const preview = document.getElementById('prompt-preview');
  if (preview !== null && selected !== null && promptKey(selected) === key) preview.textContent = text;
}

/** Read the prompt a start would send. The server only builds it: nothing starts and nothing is copied. */
async function loadPromptPreview(): Promise<void> {
  const map = currentMap();
  if (map === null || selected === null) return;
  const key = promptKey(selected);
  const live = ticketHandOff(map, selected);
  // A running hand-off already sent its prompt; one built now would name another branch.
  if (live !== undefined && isLiveHandOff(live) && promptPreview?.key === key) return;
  const request = (promptRequest += 1);
  try {
    const response = await fetch(scopedApiPath(repoName(), 'hand-off'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // A server too old to know `preview` would start the ticket for real; with copyOnly it can only copy the prompt.
      body: JSON.stringify({ map: map.number, ticket: selected, preview: true, copyOnly: true }),
    });
    const body = (await response.json()) as { prompt?: string; error?: string };
    if (!response.ok || typeof body.prompt !== 'string') throw new Error(body.error ?? 'Try again.');
    if (request === promptRequest) showPrompt(key, body.prompt);
  } catch (error) {
    // Keep a prompt that already loaded; otherwise say why there is none.
    if (request !== promptRequest || promptPreview?.key === key) return;
    const preview = document.getElementById('prompt-preview');
    if (preview !== null && selected !== null && promptKey(selected) === key) preview.textContent = `Could not load the prompt. ${(error as Error).message}`;
  }
}

/* ---------- hand-off ---------- */

async function handOff(copyOnly: boolean): Promise<void> {
  const map = currentMap();
  if (map === null || selected === null) return;
  const live = ticketHandOff(map, selected);
  if (!copyOnly && live !== undefined && isLiveHandOff(live)) {
    renderInspector();
    return;
  }

  const sentPromptKey = promptKey(selected);
  const button = document.getElementById('start-thread');
  const topbarButton = document.getElementById('map-start');
  if (button instanceof HTMLButtonElement && !copyOnly) button.disabled = true;
  if (topbarButton instanceof HTMLButtonElement && !copyOnly) {
    topbarButton.disabled = true;
    topbarButton.setAttribute('aria-busy', 'true');
  }

  try {
    const response = await fetch(scopedApiPath(repoName(), 'hand-off'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ map: map.number, ticket: selected, copyOnly, model: copyOnly ? null : pickedModel(), tier: ticketTier(repoName(), selected) }),
    });
    const body = (await response.json()) as {
      prompt?: string;
      rung?: 'thread' | 'app' | 'clipboard' | null;
      copied?: boolean;
      notice?: string | null;
      error?: string | null;
    };

    if (!response.ok) {
      toast(body.error ?? 'Hand-off failed.', 9000);
      // A 409 means the ticket already has a live hand-off: show it.
      if (response.status === 409) await handOffSurface.refresh();
      return;
    }

    if (typeof body.prompt === 'string') showPrompt(sentPromptKey, body.prompt);

    if (typeof body.error === 'string') {
      toast(body.error, 9000);
      return;
    }
    if (copyOnly) {
      toast('Prompt copied.', 4000);
      return;
    }
    // Wait for the new record so the panel swaps to its card before the button comes back.
    await handOffSurface.refresh();
    if (body.rung === 'thread') {
      toast('Started in T3 Code.', 3000);
      return;
    }
    toast(`${body.notice ?? ''}${body.rung === 'app' ? '' : ' Prompt copied.'}`.trim(), 9000);
  } catch (error) {
    toast((error as Error).message, 9000);
  } finally {
    // A blocked or closed ticket's button stays disabled; only undo what this call did.
    if (button instanceof HTMLButtonElement && !button.hasAttribute('title')) button.disabled = false;
    if (topbarButton instanceof HTMLButtonElement) {
      topbarButton.disabled = false;
      topbarButton.removeAttribute('aria-busy');
    }
  }
}

/* ---------- interaction ---------- */

function select(number: number | null): void {
  initialRouteTicketPending = false;
  selected = number;
  inspectorTab = number === null ? 'brief' : 'ticket';
  hideCard();
  syncHighlights();
  renderInspector();
}

function setFilter(next: TicketFilter | null): void {
  filter = filter === next ? null : next;
  renderFilters();
  syncHighlights();
  if (inspectorTab === 'brief' || selected === null) renderInspector();
}

/** Open the first ticket the search and filter leave showing, and bring it into view. */
function jumpToFirstMatch(): void {
  const map = currentMap();
  const inT3 = inT3TicketNumbers(map);
  const hit = map === null ? undefined : allTickets(map).find((ticket) => matchesFilter(ticket, filter, inT3) && matchesQuery(ticket, query));
  if (hit === undefined) {
    toast('No ticket matches.', 2400);
    return;
  }
  select(hit.number);
  els.nodes.querySelector(`.node[data-number="${String(hit.number)}"]`)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
}

type Menu = { button: HTMLElement; menu: HTMLElement };
const MENUS: Menu[] = [
  { button: els.keyButton, menu: els.keyMenu },
];

function closeMenus(except: Menu | null = null): void {
  for (const entry of MENUS) {
    if (entry === except) continue;
    entry.menu.hidden = true;
    entry.button.setAttribute('aria-expanded', 'false');
  }
}

for (const entry of MENUS) {
  entry.button.addEventListener('click', (event) => {
    event.stopPropagation();
    closeMenus(entry);
    entry.menu.hidden = !entry.menu.hidden;
    entry.button.setAttribute('aria-expanded', String(!entry.menu.hidden));
  });
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (!MENUS.some((entry) => entry.menu.contains(target))) closeMenus();
});

function navigateMap(href: string): boolean {
  const url = new URL(href, window.location.href);
  const route = parseRepoPagePath(url.pathname);
  if (url.origin !== window.location.origin || canvasViewer.isOpen() || snapshot === null ||
      route?.repo.toLowerCase() !== snapshot.repo.toLowerCase() || route.mapNumber === null ||
      !snapshot.maps.some((map) => map.number === route.mapNumber)) return false;
  history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
  // A link to one ticket goes to it, wherever the map was left.
  if (url.searchParams.has('ticket')) placeAgain(route.mapNumber);
  applyMapRoute();
  return true;
}

function applyMapRoute(): void {
  planningHandOffId = new URLSearchParams(window.location.search).get('planning');
  planningHandOff = null;
  const route = parseRepoPagePath(window.location.pathname);
  const index = snapshot?.maps.findIndex((map) => map.number === route?.mapNumber) ?? -1;
  if (index < 0) {
    if (snapshot !== null) window.location.replace(repoPath(snapshot.repo));
    return;
  }
  const changedMap = activeMap !== index;
  activeMap = index;
  if (changedMap) {
    filter = null;
    query = '';
    els.search.value = '';
    hovered = null;
    paintZoom(1);
    homedMap = null;
    placedMap = null;
    canvasMode = null;
    hideCard();
  }
  const openedMap = currentMap();
  if (snapshot !== null && openedMap !== null) rememberMapOpen(snapshot.repo, openedMap.number);
  view = viewFromQuery(new URLSearchParams(window.location.search).get('view'));
  const ticketText = new URLSearchParams(window.location.search).get('ticket');
  routedTicketNumber = ticketText !== null && /^\d+$/.test(ticketText) ? Number(ticketText) : null;
  initialRouteTicketPending = routedTicketNumber !== null;
  const map = currentMap();
  selected = map === null ? null : allTickets(map).find((ticket) => ticket.number === routedTicketNumber)?.number ?? null;
  if (map?.ticketsLoaded !== false) initialRouteTicketPending = false;
  inspectorTab = selected === null ? 'brief' : 'ticket';
  if (snapshot !== null) navigation?.setSnapshot(snapshot, currentMap()?.number ?? null);
  navigation?.setActiveView(view);
  render();
  if (planningHandOffId !== null) void loadPlanningHandoff();
  // Both menu navigation and browser history check their destination immediately.
  void load(map?.ticketsLoaded === false ? 'initial' : 'background');
}

window.addEventListener('popstate', applyMapRoute);

els.planningHandoff.addEventListener('click', async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-open-planning]');
  if (button === null) return;
  button.disabled = true;
  try {
    const response = await fetch('/api/hand-offs/focus', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: button.dataset['openPlanning'] }),
    });
    const result = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(result.error ?? 'Could not open T3 Code.');
    toast('Brought T3 Code forward.');
  } catch (error) {
    toast((error as Error).message, 9000);
  } finally {
    button.disabled = false;
  }
});

els.filters.addEventListener('click', (event) => {
  const chip = (event.target as HTMLElement).closest<HTMLElement>('[data-filter]');
  if (chip === null) return;
  setFilter((chip.dataset['filter'] || null) as TicketFilter | null);
});

els.nodes.addEventListener('click', (event) => {
  const node = (event.target as HTMLElement).closest<HTMLElement>('.node');
  if (node === null) return;
  select(Number(node.dataset['number']));
});

els.nodes.addEventListener('pointerover', (event) => {
  setHovered((event.target as HTMLElement).closest<HTMLElement>('.node'));
});

els.nodes.addEventListener('pointerout', (event) => {
  const next = event.relatedTarget instanceof HTMLElement ? event.relatedTarget.closest<HTMLElement>('.node') : null;
  if (next === null) setHovered(null);
});

els.nodes.addEventListener('focusin', (event) => {
  setHovered((event.target as HTMLElement).closest<HTMLElement>('.node'));
});

els.nodes.addEventListener('focusout', () => setHovered(null));

els.protoWrap.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const hideHistory = target.closest<HTMLButtonElement>('[data-proto-hide]');
  if (hideHistory) {
    const active = hideHistory.closest('.chosen-canvas-history')?.querySelector<HTMLButtonElement>('[data-proto-round][aria-pressed="true"]');
    if (active) togglePrototypeRound(active);
    return;
  }
  const round = target.closest<HTMLButtonElement>('[data-proto-round]');
  if (round !== null) {
    togglePrototypeRound(round);
    return;
  }
  const page = target.closest<HTMLButtonElement>('[data-proto-page]');
  if (page !== null) {
    selectPrototypePage(page);
    return;
  }
  const hero = target.closest<HTMLButtonElement>('[data-proto-hero]');
  if (hero !== null) {
    selectPrototypeHero(hero);
    return;
  }
  const source = target.closest<HTMLButtonElement>('[data-proto-source]');
  if (source !== null) {
    revealPrototypeSource(source);
    return;
  }
  const more = target.closest<HTMLButtonElement>('[data-proto-more]');
  if (more !== null) {
    togglePrototypeMore(more);
    return;
  }
  const retry = target.closest<HTMLButtonElement>('[data-prototype-retry]');
  if (retry !== null) {
    const map = currentMap();
    if (map !== null) {
      prototypesFor(map, true);
      renderPrototypes();
    }
    return;
  }
  const jump = target.closest<HTMLElement>('[data-jump]');
  if (jump === null) return;
  // The board has no ticket panel beside it, so a ticket link opens the ticket on the map.
  setView('map');
  select(Number(jump.dataset['jump']));
});

els.protoWrap.addEventListener('error', (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains('decision-variant-image')) return;
  image.hidden = true;
  const fallback = image.parentElement?.querySelector<HTMLElement>('.decision-variant-fallback');
  const page = image.parentElement?.querySelector<HTMLIFrameElement>('.decision-variant-page');
  if (page !== null && page !== undefined) {
    page.hidden = false;
    fitPrototypeThumbs(els.protoWrap);
  } else if (fallback !== null && fallback !== undefined) {
    fallback.hidden = false;
  }
}, true);

els.tableWrap.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('a') !== null) return;
  const row = target.closest<HTMLElement>('tr[data-number]');
  if (row === null) return;
  select(Number(row.dataset['number']));
});

els.search.addEventListener('input', () => {
  query = els.search.value;
  syncHighlights();
});

els.search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') jumpToFirstMatch();
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  els.search.value = '';
  query = '';
  syncHighlights();
  els.search.blur();
});

// Arrow keys move along a tablist and select as they go; the re-render replaces the tabs, so focus follows to the new one.
els.inspector.addEventListener('keydown', (event) => {
  const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
  const list = tab?.closest<HTMLElement>('[role="tablist"]');
  if (tab === null || tab === undefined || list === null || list === undefined) return;
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
  const next = nextTabIndex(event.key, tabs.indexOf(tab as HTMLButtonElement), tabs.length);
  if (next === null) return;
  event.preventDefault();
  const id = tabs[next]?.id ?? '';
  tabs[next]?.click();
  document.getElementById(id)?.focus();
});

els.inspector.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const panelTab = target.closest<HTMLElement>('[data-panel]');
  if (panelTab !== null) {
    inspectorTab = panelTab.dataset['panel'] === 'ticket' ? 'ticket' : 'brief';
    renderInspector();
    return;
  }

  const section = target.closest<HTMLElement>('[data-section]');
  if (section !== null) {
    briefSection = section.dataset['section'] as keyof MapSections;
    renderInspector();
    return;
  }

  const statusRow = target.closest<HTMLElement>('[data-filter]');
  if (statusRow !== null) {
    setFilter((statusRow.dataset['filter'] || null) as TicketFilter | null);
    return;
  }

  const jump = target.closest<HTMLElement>('[data-jump]');
  if (jump !== null) {
    select(Number(jump.dataset['jump']));
    return;
  }

  const tierButton = target.closest<HTMLElement>('[data-tier]');
  if (tierButton !== null && selected !== null) {
    ticketModelChoices.delete(ticketChoiceKey(selected));
    saveTicketTier(repoName(), selected, tierButton.dataset['tier'] as Tier);
    const runWith = document.getElementById('runwith');
    if (runWith !== null) setTrustedHtml(runWith, runWithHtml(selected));
  }
  if (target.closest('#start-thread') !== null) void handOff(false);
  if (target.closest('#copy-prompt') !== null) void handOff(true);
  if (target.closest('#choose-clone') !== null) void setClone({ choose: true });
  if (target.closest('#use-clone') !== null) {
    const clone = document.getElementById('clone-path');
    if (clone instanceof HTMLSelectElement) void setClone({ path: clone.value });
  }
});

// `toggle` does not bubble. It also fires when a redraw inserts the section already open, which reloads the prompt.
els.inspector.addEventListener('toggle', (event) => {
  const section = event.target;
  if (!(section instanceof HTMLDetailsElement) || section.id !== 'prompt-section' || selected === null) return;
  promptOpenFor = section.open ? promptKey(selected) : null;
  if (section.open) void loadPromptPreview();
}, true);

els.inspector.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement) || selected === null) return;
  if (target.id !== 'ticket-model' && target.id !== 'ticket-effort') return;
  if (target.id === 'ticket-model') refreshEffort(target, 'ticket-effort', 'id="ticket-effort"');
  ticketModelChoices.set(ticketChoiceKey(selected), pickedModel());
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || canvasViewer.isOpen()) return;
  if (MENUS.some((entry) => !entry.menu.hidden)) {
    closeMenus();
    return;
  }
  select(null);
});

void loadCatalog().then(refreshTicketPicker);

syncedButton().addEventListener('click', () => {
  void load('manual').then(() => {
    const map = currentMap();
    const refreshCurrent = map !== null && (view === 'prototypes' || ticketAt(map, selected)?.type === 'prototype');
    for (const mapNumber of prototypeLoads.keys()) {
      if (!refreshCurrent || mapNumber !== map?.number) prototypeLoads.delete(mapNumber);
    }
    if (map === null || !refreshCurrent) return;
    prototypesFor(map, true);
    if (view === 'prototypes') renderPrototypes();
    renderTicketPrototype();
  });
});

bindUpdater(need('updater'), toast);
bindAccountMark(document.getElementById('account-mark'));

function setView(next: NavigationView): void {
  if (next === view) return;
  view = next;
  els.app.classList.toggle('is-prototypes', next === 'prototypes');
  navigation?.setActiveView(next);
  const map = currentMap();
  if (snapshot !== null && map !== null) {
    const url = new URL(window.location.href);
    url.searchParams.set('view', next);
    url.searchParams.delete('ticket');
    if (!canvasViewer.isOpen()) history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }
  render();
}

/* zoom and pan: the canvas sits in a padded stage, so it can be dragged anywhere and zoomed far out */

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 1.6;

/** Where the stage's padding ends and the canvas starts, in scroll coordinates. */
function stageOrigin(): { x: number; y: number } {
  const style = getComputedStyle(els.canvasStage);
  return { x: parseFloat(style.paddingLeft), y: parseFloat(style.paddingTop) };
}

function paintZoom(next: number): void {
  zoom = next;
  els.canvas.style.zoom = String(zoom);
  els.zoomReset.textContent = `${String(Math.round(zoom * 100))}%`;
}

/** The part of the canvas on screen, in canvas coordinates. */
function visibleCanvas(): CanvasBox {
  const origin = stageOrigin();
  const left = (els.canvasWrap.scrollLeft - origin.x) / zoom;
  const top = (els.canvasWrap.scrollTop - origin.y) / zoom;
  return { left, top, right: left + els.canvasWrap.clientWidth / zoom, bottom: top + els.canvasWrap.clientHeight / zoom };
}

/** Zoom keeping the canvas point under `at` (viewport pixels within the stage) where it is. */
function setZoom(next: number, at?: { x: number; y: number }): void {
  // Fit can go below the minimum on a very large map; zooming out from there stays put.
  const clamped = Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, zoom), Math.round(next * 100) / 100));
  const anchor = at ?? { x: els.canvasWrap.clientWidth / 2, y: els.canvasWrap.clientHeight / 2 };
  const origin = stageOrigin();
  const pointX = (els.canvasWrap.scrollLeft + anchor.x - origin.x) / zoom;
  const pointY = (els.canvasWrap.scrollTop + anchor.y - origin.y) / zoom;
  paintZoom(clamped);
  els.canvasWrap.scrollLeft = origin.x + pointX * zoom - anchor.x;
  els.canvasWrap.scrollTop = origin.y + pointY * zoom - anchor.y;
  hideCard();
  canvasMode = null;
  canvasMoved();
}

/** Put a canvas point at the centre of the view, `raised` pixels above its middle. */
function centreCanvas(x: number, y: number, nextZoom: number, raised = 0): void {
  paintZoom(nextZoom);
  const origin = stageOrigin();
  els.canvasWrap.scrollTo(origin.x + x * zoom - els.canvasWrap.clientWidth / 2, origin.y + y * zoom - els.canvasWrap.clientHeight / 2 + raised);
}

/** Centre a box in the space above the Key and zoom controls. */
function centreBox(box: CanvasBox, nextZoom: number): void {
  centreCanvas((box.left + box.right) / 2, (box.top + box.bottom) / 2, nextZoom, CONTROLS_HEIGHT / 2);
}

function canvasSpace(margin: number): { width: number; height: number } {
  return { width: els.canvasWrap.clientWidth - 2 * margin, height: els.canvasWrap.clientHeight - CONTROLS_HEIGHT };
}

function settleCanvas(mode: 'work' | 'fit' | null): void {
  hideCard();
  canvasMode = mode;
  placedAt = { left: els.canvasWrap.scrollLeft, top: els.canvasWrap.scrollTop };
  canvasMoved();
}

/** Show the largest group of running and next tickets at 100%, or the map's top left when it has none. */
function showWork(): void {
  const group = largestWorkGroup(drawn.work, canvasSpace(20));
  if (group.length > 0) {
    centreBox(boxAround(group.map((item) => item.card)), 1);
  } else {
    paintZoom(1);
    const origin = stageOrigin();
    els.canvasWrap.scrollTo(origin.x, origin.y);
  }
  settleCanvas('work');
}

function showWholeMap(): void {
  if (drawn.cards.length === 0) return;
  const box = boxAround(drawn.cards);
  const space = canvasSpace(24);
  centreBox(box, fitZoom(box, { width: space.width, height: Math.max(1, space.height - 32) }));
  settleCanvas('fit');
}

/** Have the next draw of a map place it afresh, instead of where it was left. */
function placeAgain(mapNumber: number): void {
  canvasPlaces.delete(mapNumber);
  homedMap = null;
}

/** Place a newly opened map: where the user left it, else on its linked ticket, else on the work. */
function placeCanvas(): void {
  const map = currentMap();
  if (map === null || homedMap !== map.number) return;
  if (els.canvasWrap.hidden) {
    // Switched to another view first; place it when the map is next drawn.
    homedMap = null;
    return;
  }
  placedMap = map.number;
  const place = canvasPlaces.get(map.number);
  const linked = drawn.cards.find((card) => card.number === selected);
  if (place === 'fit') {
    showWholeMap();
  } else if (place !== undefined) {
    centreCanvas(place.x, place.y, place.zoom);
    settleCanvas(null);
  } else if (linked !== undefined) {
    centreBox(boxAround([linked]), 1);
    settleCanvas(null);
  } else {
    showWork();
  }
}

/** After any move of the canvas, note where the user left it, and update Fit and the pointers to work. */
function canvasMoved(): void {
  const map = currentMap();
  if (map === null || placedMap !== map.number || els.canvasWrap.clientWidth === 0) return;
  if (canvasMode !== null && (Math.abs(els.canvasWrap.scrollLeft - placedAt.left) > 1 || Math.abs(els.canvasWrap.scrollTop - placedAt.top) > 1)) canvasMode = null;
  if (canvasMode === 'work') {
    canvasPlaces.delete(map.number);
  } else if (canvasMode === 'fit') {
    canvasPlaces.set(map.number, 'fit');
  } else {
    const view = visibleCanvas();
    canvasPlaces.set(map.number, { zoom, x: (view.left + view.right) / 2, y: (view.top + view.bottom) / 2 });
  }
  renderCanvasControls();
}

let workPointersDrawn = '';

function renderCanvasControls(): void {
  els.fit.setAttribute('aria-pressed', String(canvasMode === 'fit'));
  if (els.canvasWrap.clientWidth === 0) return;
  const html = placedMap === null || placedMap !== currentMap()?.number ? '' : workPointersHtml(workOffScreen(drawn.work, visibleCanvas()));
  // Panning runs this on every frame; an unchanged pointer keeps its element, so it keeps focus and still clicks.
  if (html === workPointersDrawn) return;
  workPointersDrawn = html;
  const hadFocus = els.workPointers.contains(document.activeElement);
  const restoreFocus = rememberControlFocus(els.workPointers);
  setTrustedHtml(els.workPointers, html);
  restoreFocus();
  // The focused pointer is gone, so focus goes to the control that always leads back to the work.
  if (hadFocus && !els.workPointers.contains(document.activeElement)) els.zoomReset.focus({ preventScroll: true });
}

need('zoom-in').addEventListener('click', () => setZoom(zoom * 1.2));
need('zoom-out').addEventListener('click', () => setZoom(zoom / 1.2));
els.zoomReset.addEventListener('click', showWork);
els.fit.addEventListener('click', () => {
  if (canvasMode === 'fit') showWork();
  else showWholeMap();
});

els.workPointers.addEventListener('click', (event) => {
  const side = (event.target as HTMLElement).closest<HTMLElement>('[data-work-side]')?.dataset['workSide'] as WorkSide | undefined;
  if (side === undefined) return;
  const group = largestWorkGroup(workOffScreen(drawn.work, visibleCanvas())[side], canvasSpace(20));
  const first = group[0];
  if (first === undefined) return;
  centreBox(boxAround(group.map((item) => item.card)), 1);
  settleCanvas(null);
  // The pointer may be gone now, so from the keyboard focus goes on to the ticket it led to.
  if (event.detail === 0) els.nodes.querySelector<HTMLElement>(`.node[data-number="${String(first.number)}"]`)?.focus({ preventScroll: true });
});

els.canvasWrap.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    // A sideways swipe pans; any other wheel zooms around the pointer.
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      els.canvasWrap.scrollLeft += event.deltaMode === 1 ? event.deltaX * 32 : event.deltaX;
      return;
    }
    const rect = els.canvasWrap.getBoundingClientRect();
    const step = event.deltaMode === 0 ? Math.min(Math.abs(event.deltaY), 100) / 100 : 1;
    setZoom(zoom * (event.deltaY > 0 ? 1 - 0.15 * step : 1 + 0.15 * step), { x: event.clientX - rect.left, y: event.clientY - rect.top });
  },
  { passive: false },
);

els.canvasWrap.addEventListener('scroll', () => {
  hideCard();
  canvasMoved();
}, { passive: true });

// Fit stays fitted as the window or the panel beside it changes size.
new ResizeObserver(() => {
  if (els.canvasWrap.clientWidth === 0) return;
  if (canvasMode === 'fit' && placedMap === currentMap()?.number) showWholeMap();
  else renderCanvasControls();
}).observe(els.canvasWrap);

bindPan(els.canvasWrap, (target) => target instanceof Element && target.closest('.node') !== null);

const autoRefresh = new AutoRefresh({
  refresh: () => load('background'),
  isVisible: () => document.visibilityState === 'visible',
});

document.addEventListener('visibilitychange', () => {
  autoRefresh.visibilityChanged(true);
  if (document.visibilityState === 'visible') void autoMaps.refresh();
});
window.addEventListener('focus', () => autoRefresh.visibilityChanged(true));
window.addEventListener('online', () => autoRefresh.visibilityChanged(true));
window.addEventListener('pageshow', (event) => {
  if (event.persisted) {
    autoRefresh.start();
    autoRefresh.visibilityChanged(true);
  }
});

void syncServerSettings();
void autoMaps.importLegacy(localStorage).then(() => autoMaps.refresh());
window.addEventListener('pagehide', () => {
  autoRefresh.stop();
});
window.setInterval(renderSynced, 15_000);

renderInspector();
void load('initial').then((successful) => {
  if (successful) {
    autoRefresh.markSuccessfulSnapshot();
  }
  autoRefresh.start();
});
