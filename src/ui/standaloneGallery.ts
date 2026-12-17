import { prototypeFileUrl } from '../prototypes.js';
import { scopedApiPath } from '../repoRoutes.js';
import { galleryPath, standaloneRepo, standaloneUrl } from '../standalone.js';
import type { StandaloneCanvas } from '../standalone.js';
import { paintIcons, repoIconHtml } from './chrome.js';
import { relativeTimeLabel } from './homeView.js';
import { escapeHtml } from './markdown.js';
import { fitPrototypeThumbs, prototypePreviewHtml } from './prototypeTile.js';
import { nextTabIndex } from './tabs.js';
import { setTrustedHtml } from './trustedHtml.js';

export interface GalleryState {
  items: StandaloneCanvas[];
  loading: boolean;
  failures: string[];
}

export function galleryRepo(search: string): string | null {
  return standaloneRepo(new URLSearchParams(search).get('repo') ?? '');
}

type GetJson = <T>(url: string) => Promise<T>;

/** Include repositories registered by the creation skill even when the account has no maps. */
export async function readGallery(repositories: string[], getJson: GetJson, refresh: boolean): Promise<GalleryState> {
  const failures: string[] = [];
  const items: StandaloneCanvas[] = [];
  const sources = new Map<string, string>();
  const add = (raw: string): void => {
    const repo = standaloneRepo(raw);
    if (repo && !sources.has(repo.toLowerCase())) sources.set(repo.toLowerCase(), repo);
  };
  repositories.forEach(add);
  try {
    const local = await getJson<{ repositories: string[] }>('/api/standalone');
    local.repositories.forEach(add);
  } catch { failures.push('Local registrations'); }
  const pending = sources.values();
  async function worker(): Promise<void> {
    for (const repo of pending) {
      try {
        const url = scopedApiPath(repo, 'standalone') + (refresh ? '?refresh=1' : '');
        const result = await getJson<{ prototypes: StandaloneCanvas[] }>(url);
        items.push(...result.prototypes);
      } catch { failures.push(repo); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, sources.size) }, worker));
  items.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.title.localeCompare(b.title) || a.repo.localeCompare(b.repo));
  return { items, loading: false, failures };
}

export function findCanvases(items: StandaloneCanvas[], repo: string | null, query: string): StandaloneCanvas[] {
  const q = query.trim().toLowerCase();
  return items.filter(c => (!repo || c.repo.toLowerCase() === repo.toLowerCase()) &&
    [c.title, c.repo, c.issue === null ? '' : '#' + String(c.issue)].some(field => field.toLowerCase().includes(q)));
}

function groups(items: StandaloneCanvas[]): [string, StandaloneCanvas[]][] {
  const grouped = new Map<string, StandaloneCanvas[]>();
  for (const item of items) {
    const list = grouped.get(item.repo) ?? [];
    list.push(item);
    grouped.set(item.repo, list);
  }
  return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
}

const icon = (name: string): string => `<span class="i" data-icon="${name}" aria-hidden="true"></span>`;
const count = (n: number): string => `<span class="nav-tree-count">${String(n)}</span>`;
const selected = (on: boolean): string => on ? ' aria-current="page"' : '';
const shortName = (repo: string): string => escapeHtml(repo.split('/')[1] ?? repo);
const target = (canvas: StandaloneCanvas, full = false): string =>
  `<span class="standalone-target">${canvas.issue === null ? (full && canvas.threadLinked === false ? 'Copy for T3 Code' : 'T3 Code') : (full ? 'GitHub ' : '') + '#' + String(canvas.issue)}</span>`;

export function galleryNavigation(state: GalleryState, active: boolean, scope: string | null, expanded: Set<string>, flyout: boolean): { tree: string; rail: string } {
  const all = active && !scope;
  const rows: string[] = [];
  const links: string[] = [];
  const total = state.loading && !state.items.length ? '' : count(state.items.length);
  for (const [repo, items] of groups(state.items)) {
    const on = active && repo.toLowerCase() === scope?.toLowerCase();
    const open = expanded.has(repo.toLowerCase());
    const id = 'standalone-' + String(rows.length);
    const disclosure = `<button type="button" class="twist${open ? ' is-open' : ''}" data-standalone-disclose="${escapeHtml(repo)}" aria-expanded="${String(open)}" aria-controls="${id}" aria-label="${open ? 'Collapse' : 'Expand'} prototypes in ${escapeHtml(repo)}">${icon('right')}</button>`;
    const label = `${repoIconHtml(repo, 'sm')}<span class="grow">${shortName(repo)}</span>${count(items.length)}`;
    const href = `href="${escapeHtml(galleryPath(repo))}"${selected(on)} title="${escapeHtml(repo)}"`;
    const children = (style: string): string => items.map(c =>
      `<li><a class="${style}" href="${escapeHtml(galleryPath(repo, c))}" title="${escapeHtml(c.title)}">${icon('beaker')}<span class="grow">${escapeHtml(c.title)}</span>${target(c)}</a></li>`).join('');
    rows.push(`<li class="nav-repo"><div class="row${on ? ' is-on' : ''}">${disclosure}<a class="row-link" ${href}>${label}</a></div><ul class="kids" id="${id}"${open ? '' : ' hidden'}>${open ? children('row') : ''}</ul></li>`);
    if (flyout) links.push(`<ul><li><a class="menu-item" ${href}>${label}</a></li>${children('menu-item')}</ul>`);
  }
  const status = state.loading ? '<li class="nav-tree-status">Loading prototypes…</li>'
    : state.failures.length ? '<li><button class="nav-retry" type="button" data-nav-action="retry-standalone">Retry loading prototypes</button></li>'
    : !rows.length ? '<li class="nav-tree-status">No standalone prototypes yet</li>' : '';
  const tree = `<h2 class="tree-label standalone-label" id="nav-prototypes-title"><a class="row${all ? ' is-on' : ''}" href="/prototypes"${selected(all)}><span class="grow">Prototypes</span>${total}${icon('right')}</a></h2><ul class="nav-tree" aria-labelledby="nav-prototypes-title">${rows.join('')}${status}</ul>`;
  const rail = `<span class="mini-sep" role="separator"></span><button type="button" class="rail-btn${active ? ' is-here' : ''}" data-nav-flyout-trigger="flyout-prototypes" data-tip="Prototypes" aria-label="Prototypes" aria-controls="nav-menu-flyout-prototypes" aria-expanded="${String(flyout)}">${icon('beaker')}</button>
    <div class="menu nav-popover nav-flyout" id="nav-menu-flyout-prototypes" data-nav-menu="flyout-prototypes" aria-label="Prototypes"${flyout ? '' : ' hidden'}><div class="menu-label">Prototypes</div><ul><li><a class="menu-item" href="/prototypes"${selected(all)}>${icon('beaker')}<span class="grow">All prototypes</span>${total}</a></li>${status}</ul>${links.join('')}</div>`;
  return { tree, rail };
}

export function galleryCard(c: StandaloneCanvas): string {
  const url = standaloneUrl(c);
  const poster = c.poster && prototypeFileUrl(c.repo, c.branch, c.poster, c.sha);
  const destination = c.issue === null ? ` data-canvas-registered="${String(c.threadLinked === true)}"` : ` data-canvas-ticket="${String(c.issue)}"`;
  const link = `href="${escapeHtml(galleryPath(c.repo, c))}" data-canvas-url="${escapeHtml(url)}" data-canvas-title="${escapeHtml(c.title)}" data-canvas-github="https://github.com/${escapeHtml(c.repo)}/tree/${escapeHtml(c.branch)}"${destination}${poster ? ` data-canvas-poster="${escapeHtml(poster)}"` : ''}`;
  const preview = poster ? `<img src="${escapeHtml(poster)}" alt="" loading="lazy">` : prototypePreviewHtml(url);
  const board = c.pages ? `${String(c.options)} option${c.options === 1 ? '' : 's'} · ${String(c.pages)} page${c.pages === 1 ? '' : 's'}` : 'Canvas';
  return `<article class="standalone-card"><a class="proto-thumb standalone-preview" ${link} tabindex="-1" aria-hidden="true">${preview}<span class="proto-open">Open ↗</span></a>
    <div class="standalone-details"><h3><a ${link}>${escapeHtml(c.title)}</a></h3>
    <p>${repoIconHtml(c.repo, 'sm')}${escapeHtml(c.repo)}</p>
    <dl><div><dt>Notes go to</dt><dd>${target(c, true)}</dd></div><div><dt>Board</dt><dd>${board}</dd></div><div><dt>Updated</dt><dd>${c.updatedAt ? escapeHtml(relativeTimeLabel(c.updatedAt)) : 'Unknown'}</dd></div></dl></div></article>`;
}

function groupMenu(): string {
  const option = (value: string, label: string, glyph: string): string =>
    `<button type="button" class="menu-item" role="menuitemradio" tabindex="-1" value="${value}">${icon(glyph)}<span class="grow">${label}</span>${icon('check')}</button>`;
  return `<div class="menu-anchor standalone-group">
    <button type="button" class="standalone-group-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="standalone-group-menu">
      Group by <strong></strong>${icon('chevron')}
    </button>
    <div class="menu" id="standalone-group-menu" role="menu" aria-label="Group by" hidden>
      ${option('repo', 'Repository', 'repo')}${option('latest', 'Latest', 'clock')}
    </div>
  </div>`;
}

/** Keep the checked choice separate from the item being explored with the arrow keys. */
function mountGroupMenu(root: HTMLElement, initial: string | null, change: () => void): HTMLButtonElement {
  const anchor = root.querySelector<HTMLElement>('.standalone-group')!;
  const trigger = anchor.querySelector<HTMLButtonElement>('.standalone-group-trigger')!;
  const menu = anchor.querySelector<HTMLElement>('[role="menu"]')!;
  const items = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];

  function select(item: HTMLButtonElement): void {
    trigger.value = item.value;
    trigger.querySelector('strong')!.textContent = item.textContent;
    for (const choice of items) choice.setAttribute('aria-checked', String(choice === item));
  }
  function open(item = items.find(choice => choice.value === trigger.value)): void {
    trigger.setAttribute('aria-expanded', 'true');
    menu.hidden = false;
    item?.focus();
  }
  function close(restoreFocus: boolean): void {
    trigger.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    if (restoreFocus) trigger.focus();
  }

  select(items.find(item => item.value === (initial === 'repo' ? 'repo' : 'latest'))!);
  trigger.addEventListener('click', () => menu.hidden ? open() : close(true));
  for (const item of items) {
    item.addEventListener('click', () => {
      const changed = trigger.value !== item.value;
      select(item);
      close(true);
      if (changed) change();
    });
  }
  anchor.addEventListener('focusout', event => {
    if (!(event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget))) close(false);
  });
  anchor.addEventListener('keydown', event => {
    if (event.target === trigger && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      open(event.key === 'ArrowDown' ? items[0] : items.at(-1));
    } else if (!menu.hidden && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (!menu.hidden && event.key === 'Tab') {
      close(true);
    } else if (event.target instanceof HTMLButtonElement && menu.contains(event.target)) {
      const index = nextTabIndex(event.key, items.indexOf(event.target), items.length);
      if (index === null) return;
      event.preventDefault();
      items[index]?.focus();
    }
  });
  return trigger;
}

/** Keep the search box mounted while filtering or refreshing, including when the viewer returns focus. */
export function mountGallery(root: HTMLElement, scope: string | null): (state: GalleryState) => void {
  let state: GalleryState = { items: [], loading: true, failures: [] };
  const heading = scope ? `${repoIconHtml(scope, 'lg')}<div><h1>Prototypes in ${shortName(scope)}</h1><p>Canvases in ${escapeHtml(scope)} that belong to no map. <a href="/prototypes">Show every repository</a>`
    : `${icon('beaker')}<div><h1>Prototypes</h1><p>Canvases that belong to no map, across your repositories.`;
  setTrustedHtml(root, `<div class="sheet standalone-gallery"><div class="wf-head">${heading} Map prototypes stay on each map’s Prototypes view.</p></div></div>
    <div class="standalone-controls"><label>${icon('lens')}<input type="search" aria-label="Search prototypes by title, repository or issue number" placeholder="Search by title, repository or issue number" autocomplete="off" spellcheck="false" aria-describedby="standalone-count"><kbd aria-hidden="true">/</kbd></label>
    ${groupMenu()}</div>
    <p id="standalone-count" role="status"></p><div class="standalone-results"></div></div>`);
  paintIcons(root);
  const search = root.querySelector('input')!;
  const results = root.querySelector<HTMLElement>('.standalone-results')!;
  const status = root.querySelector<HTMLElement>('#standalone-count')!;
  const params = new URLSearchParams(location.search);
  search.value = params.get('q') ?? '';
  const group = mountGroupMenu(root, params.get('group'), change);
  function render(): void {
    const list = findCanvases(state.items, scope, search.value);
    const grouped = group.value === 'repo';
    const total = findCanvases(state.items, scope, '').length;
    const found = list.length === total ? String(total) : `${String(list.length)} of ${String(total)}`;
    status.textContent = state.loading ? 'Loading prototypes…' : `${found} prototype${total === 1 ? '' : 's'} · ${grouped ? 'by repository, newest first in each' : 'newest first'}`;
    const failed = state.failures.length ? `<p role="alert">Could not load ${escapeHtml(state.failures.join(', '))}. <button class="ghost" type="button" data-retry-page>Retry</button></p>` : '';
    const cards = grouped ? groups(list).map(([repo, items]) => `<section><h2>${repoIconHtml(repo)}${escapeHtml(repo)} ${count(items.length)}</h2>${items.map(galleryCard).join('')}</section>`).join('') : list.map(galleryCard).join('');
    const empty = total ? `<strong>No prototypes match “${escapeHtml(search.value.trim())}”</strong><p>Search looks at titles, repository names and issue numbers.</p><button class="ghost" type="button" data-clear-search>Clear search</button>`
      : '<strong>No standalone prototypes yet</strong><p>Prototypes created outside a map will appear here.</p>';
    setTrustedHtml(results, failed + (cards || (state.loading || failed ? '' : `<div class="empty">${empty}${scope ? '<a href="/prototypes">Show every repository</a>' : ''}</div>`)));
    paintIcons(results);
    fitPrototypeThumbs(results);
  }
  function change(): void {
    const url = new URL(location.href);
    if (search.value) url.searchParams.set('q', search.value); else url.searchParams.delete('q');
    if (group.value === 'repo') url.searchParams.set('group', 'repo'); else url.searchParams.delete('group');
    history.replaceState(history.state, '', url);
    render();
  }
  search.addEventListener('input', change);
  results.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('[data-clear-search]')) {
      search.value = '';
      change();
      search.focus();
    }
  });
  document.addEventListener('keydown', event => {
    // A preloaded canvas has a layout but stays inert until it opens.
    if (event.key !== '/' || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || !search.isConnected ||
        document.querySelector('dialog[open], #canvas-viewer:not([hidden]):not([inert])') ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))) return;
    event.preventDefault();
    search.focus();
  });
  render();
  return next => {
    if (next.loading && state.items.length) {
      status.textContent = 'Refreshing prototypes…';
      return;
    }
    state = next;
    render();
  };
}
