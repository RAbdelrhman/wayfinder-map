/*
  #392 round 2: the Prototypes tree from A, the gallery from B, and C's "Where notes go" filter
  plus a search box. The sidebar and shell copy round 1 (sidebar.js), which copies
  src/ui/navigation.ts; only p392-* / p392r-* classes are new.

  ?o=1|2|3   1: large posters two across, one toolbar
             2: poster cards three across, filter chips under a full-width search field
             3: big rows newest first (C's table, grown), one toolbar
  ?state=normal|empty|loading|error   ?side=open|folded   ?fly=1 (folded: flyout open)
  ?page=gallery|proto|home   ?proto=p1..p6   ?repo=<owner/name>   ?dest=all|gh|t3   ?q=<search>
*/
(() => {
  const { PROTOS, REPOS, repoOf, short, protoOf, byRecent, grouped, repoIcon, destTag, poster, bones, icon, esc } = P392;
  const q = new URLSearchParams(location.search);
  const O = ['1', '2', '3'].includes(q.get('o')) ? q.get('o') : '1';
  const NAMES = { 1: 'Large posters, one toolbar', 2: 'Three-across poster cards, chips under search', 3: 'Big rows, one toolbar' };
  const STATES = ['normal', 'empty', 'loading', 'error'];
  const DESTS = ['all', 'gh', 't3'];

  const initial = () => ({
    data: STATES.includes(q.get('state')) ? q.get('state') : 'normal',
    side: q.get('side') === 'folded' ? 'folded' : 'open',
    page: ['home', 'gallery', 'proto'].includes(q.get('page')) ? q.get('page') : 'gallery',
    proto: protoOf(q.get('proto'))?.id ?? 'p1',
    repo: repoOf(q.get('repo')) ? q.get('repo') : null,
    dest: DESTS.includes(q.get('dest')) ? q.get('dest') : 'all',
    query: (q.get('q') ?? '').slice(0, 60),
    openGroups: new Set(REPOS.map((r) => r.name)),
    flyout: q.get('fly') === '1' && q.get('side') === 'folded' ? 'protos' : null,
  });
  let S = initial();
  const root = document.getElementById('root');
  const live = document.getElementById('live');
  const say = (text) => (live.textContent = text);
  const loaded = () => S.data === 'normal';
  const expanded = () => S.side === 'open';

  // ---------- search and filters (shared by all three) ----------
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  /** Title, repository (owner/name) and issue number ("418" or "#418"); every word must match. */
  function matches(p, query) {
    const words = norm(query).split(' ').filter(Boolean);
    if (!words.length) return true;
    const hay = norm(`${p.title} ${p.repo} ${p.issue === null ? 'no issue t3 code only' : `#${p.issue} issue`}`);
    return words.every((w) => hay.includes(w));
  }
  const passDest = (p) => S.dest === 'all' || (S.dest === 'gh') === (p.issue !== null);
  const inScope = () => PROTOS.filter((p) => !S.repo || p.repo === S.repo);
  const shown = () => inScope().filter((p) => passDest(p) && matches(p, S.query));
  const filtering = () => S.query.trim() !== '' || S.dest !== 'all';

  // ---------- prototype-only controls ----------
  function strip() {
    const opt = (v, l) => `<option value="${v}"${S.data === v ? ' selected' : ''}>${l}</option>`;
    const side = (v, l) => `<button type="button" class="seg${S.side === v ? ' is-on' : ''}" aria-pressed="${S.side === v}" data-k="side-${v}" data-side="${v}">${l}</button>`;
    return `<div class="p392-proto" role="region" aria-label="Prototype controls"><b>Round 2 · ${O}</b><span>${NAMES[O]} · try searching 418, field or zzz</span><span class="grow"></span>
      <label>Prototypes data <select id="p-state" data-k="p-state">${opt('normal', 'Loaded: 6 in 3 repositories')}${opt('empty', 'Empty')}${opt('loading', 'Loading')}${opt('error', 'Failed to load')}</select></label>
      <span id="p-side-l">Sidebar</span><div class="segmented" role="group" aria-labelledby="p-side-l">${side('open', 'Open')}${side('folded', 'Folded')}</div>
      <button type="button" data-k="reset" data-act="reset">Reset</button></div>`;
  }

  // ---------- sidebar: A's tree, whose heading and repositories open the gallery ----------
  const go = (page, { proto, repo } = {}) => `href="#" data-go="${page}"${proto ? ` data-proto="${proto}"` : ''}${page === 'gallery' ? ` data-repo="${esc(repo ?? '')}"` : ''}`;
  const isProtoOn = (p) => S.page === 'proto' && S.proto === p.id;
  const galleryOn = (repo) => S.page === 'gallery' && S.repo === repo;
  const current = (on) => (on ? ' aria-current="page"' : '');

  function repositoriesTree() {
    return REPOS.map((r, i) => `<li class="nav-repo"><div class="row"><button type="button" class="twist" data-k="repo-${i}" data-to="the maps in ${esc(r.name)}" aria-expanded="false" aria-label="Expand maps in ${esc(r.name)}" title="Expand maps">${icon('right')}</button><a class="row-link" href="#" data-k="repo-link-${i}" data-to="${esc(r.name)}" title="${esc(r.name)}">${repoIcon(r.name)}<span class="grow">${esc(short(r.name))}</span></a></div></li>`).join('');
  }

  function statusRows(where) {
    if (S.data === 'loading') return `<li class="nav-tree-status" role="status">Loading prototypes…</li><li class="nav-tree-status" aria-hidden="true">${bones(1, ['70%'])}</li><li class="nav-tree-status" aria-hidden="true">${bones(1, ['56%'])}</li>`;
    if (S.data === 'error') return `<li class="nav-tree-status">Could not load prototypes.</li><li><button type="button" class="nav-retry" data-k="retry-${where}" data-act="retry">Retry</button></li>`;
    if (S.data === 'empty') return '<li class="nav-tree-status">No prototypes outside a map yet. A canvas made without a map appears here.</li>';
    return '';
  }

  function protoTree() {
    const status = statusRows('tree');
    const groups = status
      ? status
      : grouped().map(({ repo, protos }, i) => {
          const open = S.openGroups.has(repo.name);
          const id = `p392-group-${i}`;
          const on = galleryOn(repo.name);
          const kids = protos.map((p) => `<li><a class="row${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', { proto: p.id })} data-k="row-${p.id}"${current(isProtoOn(p))} title="${esc(p.title)}">${icon('beaker')}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('');
          const trail = S.page === 'proto' && protoOf(S.proto).repo === repo.name && !open;
          return `<li class="nav-repo"><div class="row${on ? ' is-on' : ''}${trail ? ' is-trail' : ''}"><button type="button" class="twist${open ? ' is-open' : ''}" data-k="grp-${i}" data-group="${esc(repo.name)}" aria-expanded="${open}" aria-controls="${id}" aria-label="${open ? 'Collapse' : 'Expand'} prototypes in ${esc(repo.name)}" title="${open ? 'Collapse' : 'Expand'} prototypes">${icon('right')}</button><a class="row-link" ${go('gallery', { repo: repo.name })} data-k="grp-l-${i}"${current(on)} title="Open the ${esc(short(repo.name))} prototypes in the gallery">${repoIcon(repo.name)}<span class="grow">${esc(short(repo.name))}</span><span class="nav-tree-count" aria-label="${protos.length} prototypes">${protos.length}</span></a></div><ul class="kids" id="${id}"${open ? '' : ' hidden'}>${kids}</ul></li>`;
        }).join('');
    const allOn = galleryOn(null);
    const count = loaded() ? `<span class="nav-tree-count" aria-label="${PROTOS.length} prototypes">${PROTOS.length}</span>` : '';
    return `<h2 class="tree-label p392r-label" id="p392-protos-title"><a class="p392r-label-link${allOn ? ' is-on' : ''}" ${go('gallery')} data-k="protos-head"${current(allOn)} title="Open every prototype in the gallery"><span class="grow">Prototypes</span>${count}${icon('right')}</a></h2><ul class="nav-tree" aria-labelledby="p392-protos-title">${groups}</ul>`;
  }

  function flyoutItems() {
    if (!loaded()) return `<ul>${statusRows('flyout')}</ul>`;
    const all = `<ul><li><a class="menu-item${galleryOn(null) ? ' is-on' : ''}" ${go('gallery')} data-k="fly-all"${current(galleryOn(null))}>${icon('grid')}<span class="grow">All prototypes</span><span class="nav-meta">${PROTOS.length}</span></a></li></ul>`;
    return all + grouped().map(({ repo, protos }) => `<ul class="p392r-fly-group"><li><a class="menu-item${galleryOn(repo.name) ? ' is-on' : ''}" ${go('gallery', { repo: repo.name })} data-k="fly-repo-${esc(short(repo.name))}"${current(galleryOn(repo.name))}>${repoIcon(repo.name)}<span class="grow">Open ${esc(short(repo.name))} in the gallery</span><span class="nav-meta">${protos.length}</span></a></li>${protos.map((p) => `<li><a class="menu-item p392r-fly-proto${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', { proto: p.id })} data-k="fly-${p.id}"${current(isProtoOn(p))}>${icon('beaker')}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('')}</ul>`).join('');
  }

  function railProtos() {
    const here = S.page === 'gallery' || S.page === 'proto';
    const opened = S.flyout === 'protos';
    return `<button type="button" class="rail-btn${here ? ' is-here' : ''}" data-k="rail-protos" data-flyout="protos" data-tip="Prototypes" aria-expanded="${opened}" aria-controls="nav-menu-protos" aria-label="Open prototypes">${icon('beaker')}${S.data === 'error' ? '<span class="p392-rail-alert" aria-hidden="true"></span>' : ''}</button>
      <div class="menu nav-popover nav-flyout" id="nav-menu-protos" aria-label="Prototypes"${opened ? '' : ' hidden'}>${flyoutItems()}</div>`;
  }

  function sidebar() {
    const logo = '<img class="app-logo" src="../../../assets/wayfinder-icon.svg" alt="" width="30" height="30" />';
    const homeOn = S.page === 'home';
    const openContent = `<div class="nav-open-content side" id="nav-content"${expanded() ? '' : ' hidden'}>
      <div class="side-head"><a class="nav-brand" ${go('home')} data-k="brand" aria-label="Wayfinder Home">${logo}</a><b>Wayfinder</b><button class="fold" type="button" id="nav-fold" data-k="fold" aria-expanded="true" aria-controls="nav-content" aria-label="Fold the sidebar" title="Fold the sidebar">${icon('panel')}</button></div>
      <div class="side-actions"><a class="primary" href="#" data-k="new" data-to="Start a new map">${icon('plus')}Start a new map</a><button type="button" class="search" data-k="jump" data-to="Jump to…">${icon('lens')}<span class="ph">Jump to…</span><kbd>Ctrl K</kbd></button></div>
      <div class="tree">
        <a class="row${homeOn ? ' is-on' : ''}" ${go('home')} data-k="home"${current(homeOn)}>${icon('home')}<span class="grow">Home</span></a>
        <h2 class="tree-label" id="nav-repositories-title">Repositories</h2>
        <ul class="nav-tree" aria-labelledby="nav-repositories-title">${repositoriesTree()}</ul>
        ${protoTree()}
      </div></div>`;
    const marks = REPOS.map((r, i) => `<li class="nav-mark-item"><button type="button" class="rail-btn" data-k="mark-${i}" data-to="the ${esc(r.name)} maps" data-tip="${esc(short(r.name))}" aria-label="Open ${esc(r.name)} maps">${repoIcon(r.name)}</button></li>`).join('');
    const mini = `<div class="nav-compact-content mini"${expanded() ? ' hidden' : ''}>
      <div class="mini-head"><button type="button" class="fold mini-logo" id="nav-unfold" data-k="unfold" aria-expanded="false" aria-controls="nav-content" aria-label="Open the sidebar" title="Open the sidebar">${logo}${icon('panel')}</button></div>
      <a class="new" href="#" data-k="mini-new" data-to="Start a new map" data-tip="Start a new map" aria-label="Start a new map">${icon('plus')}</a>
      <button type="button" class="rail-btn" data-k="mini-jump" data-to="Jump to…" data-tip="Jump to… Ctrl K" aria-label="Jump to">${icon('lens')}</button>
      <a class="rail-btn${homeOn ? ' is-on' : ''}" ${go('home')} data-k="mini-home" data-tip="Home" aria-label="Home"${current(homeOn)}>${icon('home')}</a>
      <span class="mini-sep" role="separator"></span>
      <ul class="mini-repos" aria-label="Repositories">${marks}</ul>
      <span class="mini-sep" role="separator"></span><div class="p392-rail-protos">${railProtos()}</div>
    </div>`;
    const footer = `<div class="nav-footer"><span class="rail-mark nav-account" role="img" aria-label="GitHub account RAbdelrhman"><span class="avatar-initial">R</span></span><span class="nav-account-label grow">RAbdelrhman</span><button type="button" class="rail-btn" data-k="updater" data-to="Check for updates" aria-label="Check for updates" data-tip="Updates">${icon('download')}</button><a href="#" class="rail-btn" data-k="settings" data-to="Settings" aria-label="Settings" data-tip="Settings">${icon('gear')}</a></div>`;
    return `<nav class="navigation" aria-label="Primary">${openContent}${mini}${footer}</nav>`;
  }

  // ---------- top bar ----------
  function topbar() {
    if (S.page === 'home') return '<span class="page-title" aria-current="page">Home</span>';
    const sep = '<span class="crumb-sep" aria-hidden="true">/</span>';
    if (S.page === 'gallery') {
      if (!S.repo) return '<span class="page-title" aria-current="page">Prototypes</span>';
      return `<nav class="nav-scopes p392-scopes" aria-label="Gallery location"><a class="scope p392-crumb" ${go('gallery')} data-k="crumb">${icon('beaker')}<span class="t">Prototypes</span></a>${sep}<span class="scope nav-scope-static" aria-current="page">${repoIcon(S.repo)}<span class="t">${esc(short(S.repo))}</span></span></nav>`;
    }
    const p = protoOf(S.proto);
    return `<nav class="nav-scopes p392-scopes" aria-label="Prototype location"><a class="scope p392-crumb" ${go('gallery')} data-k="crumb">${icon('beaker')}<span class="t">Prototypes</span></a>${sep}<a class="scope p392-crumb" ${go('gallery', { repo: p.repo })} data-k="crumb-repo">${repoIcon(p.repo)}<span class="t">${esc(short(p.repo))}</span></a>${sep}<span class="scope nav-scope-static" aria-current="page"><span class="t">${esc(p.title)}</span></span></nav><span class="topbar-spacer"></span>${destTag(p, ' is-lg')}`;
  }

  // ---------- shared page states (copied from round 1) ----------
  function failure(where) {
    return `<div class="p392-failure" role="alert">${icon('alert')}<div class="grow"><b>Could not load prototypes</b><span>GitHub did not answer while listing prototype branches. Map prototypes are not affected.</span></div><button type="button" class="ghost" data-k="retry-${where}" data-act="retry">${icon('refresh')}Try again</button></div>`;
  }
  function emptyState() {
    return `<div class="empty p392-empty">${icon('beaker')}<strong>No prototypes outside a map yet</strong><p>When an agent makes a canvas with the prototype skill and no map, it shows up here, grouped by repository. Prototypes that belong to a map stay on that map’s Prototypes view.</p></div>`;
  }
  function homePage() {
    return `<div class="sheet p392-home"><div class="wf-head"><div class="grow"><h1>Home</h1><p>Home is unchanged by this ticket. Use the sidebar to reach the Prototypes section.</p></div></div><div class="p392-ghost-cards" aria-hidden="true"><i></i><i></i><i></i></div></div>`;
  }
  function protoPage() {
    const p = protoOf(S.proto);
    const slug = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const branch = p.issue === null ? `prototype/${slug}` : `prototype/${p.issue}-${slug}`;
    const dest = p.issue === null
      ? `<div class="p392-fact"><span class="p392-k">Notes go to</span><span class="p392-v">${icon('bolt')}The T3 Code thread that made it</span><span class="cf-muted">No GitHub issue is connected, so nothing is posted to GitHub.</span></div>`
      : `<div class="p392-fact"><span class="p392-k">Notes go to</span><span class="p392-v">${icon('issue')}GitHub issue #${p.issue}</span><span class="cf-muted">Posted as a comment, like a map prototype.</span></div>`;
    return `<div class="p392-open">
      <button type="button" class="p392-stage" data-k="stage" data-to="the canvas viewer for “${esc(p.title)}”" aria-label="Open ${esc(p.title)} in the canvas viewer">${poster(p)}<span class="proto-open">Open ↗</span></button>
      <aside class="p392-facts" aria-label="About this prototype">
        <h1>${esc(p.title)}</h1>
        <p class="cf-muted">${repoIcon(p.repo)} ${esc(p.repo)} · updated ${esc(p.updated)}</p>
        ${dest}
        <div class="p392-fact"><span class="p392-k">Board</span><span class="p392-v">${p.options} options on ${p.pages} ${p.pages === 1 ? 'page' : 'pages'}</span></div>
        <div class="p392-fact"><span class="p392-k">Branch</span><code>${esc(branch)}</code></div>
        <div class="p392-row"><button type="button" class="primary" data-k="open-canvas" data-to="the canvas viewer for “${esc(p.title)}”">Open canvas</button>${p.issue === null ? '' : `<a class="ghost" href="#" data-k="open-issue" data-to="issue #${p.issue} on GitHub">${icon('external')}Issue #${p.issue}</a>`}</div>
        <p class="cf-muted p392-note">In the app this opens straight into the canvas viewer.</p>
      </aside></div>`;
  }

  // ---------- gallery ----------
  function searchField(big) {
    const clear = S.query ? `<button type="button" class="p392r-clear" data-k="clear-q" data-act="clear-q" aria-label="Clear search">${icon('close')}</button>` : '';
    return `<div class="p392r-search${big ? ' is-big' : ''}">${icon('lens')}<input id="p392r-q" class="p392r-input" type="search" data-k="q" value="${esc(S.query)}" placeholder="Search by title, repository or issue number" aria-label="Search prototypes by title, repository or issue number" aria-describedby="p392r-count" autocomplete="off" spellcheck="false" ${loaded() ? '' : 'disabled'}><kbd aria-hidden="true">/</kbd>${clear}</div>`;
  }
  const DEST_LABEL = { all: 'All', gh: `${icon('issue')}GitHub issue`, t3: `${icon('bolt')}T3 Code only` };
  /** C's segmented "Where notes go" filter, unchanged. */
  function destSegmented() {
    const seg = (v) => `<button type="button" class="seg${S.dest === v ? ' is-on' : ''}" aria-pressed="${S.dest === v}" data-k="dst-${v}" data-dest="${v}" ${loaded() ? '' : 'disabled'}>${DEST_LABEL[v]}</button>`;
    return `<div class="segmented p392r-dest" role="group" aria-label="Where notes go">${DESTS.map(seg).join('')}</div>`;
  }
  /** The same choice as chips, for option 2. */
  function destChips() {
    const chip = (v) => `<button type="button" class="p392r-chip${S.dest === v ? ' is-on' : ''}" aria-pressed="${S.dest === v}" data-k="dst-${v}" data-dest="${v}" ${loaded() ? '' : 'disabled'}>${DEST_LABEL[v]}</button>`;
    return `<div class="p392r-chips" role="group" aria-labelledby="p392r-dest-l"><span class="p392r-chips-k" id="p392r-dest-l">Where notes go</span>${DESTS.map(chip).join('')}</div>`;
  }
  function repoChips() {
    const chip = (name, label, n) => `<button type="button" class="p392r-chip${S.repo === name ? ' is-on' : ''}" aria-pressed="${S.repo === name}" data-k="repo-chip-${esc(name ? short(name) : 'all')}" data-scope="${esc(name ?? '')}" ${loaded() ? '' : 'disabled'}>${name ? repoIcon(name) : ''}${label}<span class="badge">${n}</span></button>`;
    return `<div class="p392r-chips" role="group" aria-labelledby="p392r-repo-l"><span class="p392r-chips-k" id="p392r-repo-l">Repository</span>${chip(null, 'All', PROTOS.length)}${grouped().map(({ repo, protos }) => chip(repo.name, esc(short(repo.name)), protos.length)).join('')}</div>`;
  }
  /** Options 1 and 3: the repository chosen in the sidebar, shown as a removable scope. */
  function scopeChip() {
    if (!S.repo) return '';
    return `<span class="p392r-scope">${repoIcon(S.repo)}<span>${esc(short(S.repo))}</span><button type="button" class="p392r-clear" data-k="clear-repo" data-scope="" aria-label="Show prototypes from every repository">${icon('close')}</button></span>`;
  }
  function countText() {
    if (!loaded()) return '';
    const total = inScope().length;
    const n = shown().length;
    return n === total ? `${total} ${total === 1 ? 'prototype' : 'prototypes'}` : `${n} of ${total} prototypes`;
  }

  function controls() {
    const count = `<span class="p392r-count cf-muted" id="p392r-count">${countText()}</span>`;
    if (O === '2') return `<div class="p392r-controls is-stacked">${searchField(true)}<div class="p392r-chiprow">${destChips()}${repoChips()}<span class="grow"></span>${count}</div></div>`;
    return `<div class="p392r-controls p392r-toolbar" role="toolbar" aria-label="Search and filter prototypes">${searchField(false)}${destSegmented()}${scopeChip()}<span class="grow"></span>${count}</div>`;
  }

  function card(p) {
    const meta = `${p.options} options · ${p.pages} ${p.pages === 1 ? 'page' : 'pages'}`;
    if (O === '3')
      return `<article class="p392r-rowcard"><a class="proto-thumb p392r-thumb" ${go('proto', { proto: p.id })} data-k="thumb-${p.id}" tabindex="-1" aria-hidden="true">${poster(p)}<span class="proto-open">Open ↗</span></a>
        <div class="p392r-rowbody"><h3><a ${go('proto', { proto: p.id })} data-k="title-${p.id}">${esc(p.title)}</a></h3>
        <p class="p392r-repo">${repoIcon(p.repo)}${esc(p.repo)}</p>
        <dl class="p392r-facts"><div><dt>Notes go to</dt><dd>${destTag(p, ' is-lg')}</dd></div><div><dt>Board</dt><dd>${meta}</dd></div><div><dt>Updated</dt><dd>${esc(p.updated)}</dd></div></dl></div></article>`;
    if (O === '2')
      return `<article class="p392r-poster-card"><a class="p392r-poster-link" ${go('proto', { proto: p.id })} data-k="title-${p.id}" aria-label="${esc(p.title)}, ${esc(short(p.repo))}, ${p.issue === null ? 'T3 Code only' : `issue #${p.issue}`}">${poster(p)}<span class="proto-open">Open ↗</span></a>
        <div class="p392r-overlay"><h3>${esc(p.title)}</h3><div class="p392r-foot">${destTag(p)}<span>${esc(short(p.repo))} · ${esc(p.updated)}</span></div></div></article>`;
    return `<article class="proto-tile p392r-big"><a class="proto-thumb" ${go('proto', { proto: p.id })} data-k="thumb-${p.id}" tabindex="-1" aria-hidden="true">${poster(p)}<span class="proto-open">Open ↗</span></a>
      <div class="proto-tile-body"><p class="eyebrow">${esc(short(p.repo))} · ${meta}</p><h3><a ${go('proto', { proto: p.id })} data-k="title-${p.id}">${esc(p.title)}</a></h3>
      <div class="proto-tile-foot">${destTag(p, ' is-lg')}<span>Updated ${esc(p.updated)}</span></div></div></article>`;
  }

  function noMatches() {
    const what = S.query.trim() ? `match “${esc(S.query.trim())}”` : 'match this filter';
    const scope = S.repo ? ` in ${esc(short(S.repo))}` : '';
    const extra = S.dest !== 'all' ? ` with notes going to ${S.dest === 'gh' ? 'a GitHub issue' : 'T3 Code only'}` : '';
    const buttons = `${S.query ? '<button type="button" class="ghost" data-k="nm-clear-q" data-act="clear-q">Clear search</button>' : ''}${filtering() || S.repo ? '<button type="button" class="ghost" data-k="nm-clear-all" data-act="clear-all">Show all prototypes</button>' : ''}`;
    return `<div class="empty p392-empty p392r-none">${icon('lens')}<strong>No prototypes ${what}${scope}${extra}</strong><p>Search looks at titles, repository names and issue numbers.</p><div class="p392-row p392r-none-actions">${buttons}</div></div>`;
  }

  function results() {
    const list = shown();
    if (!list.length) return noMatches();
    if (O === '3') return `<div class="p392r-rows">${[...list].sort((a, b) => a.when - b.when).map(card).join('')}</div>`;
    const gridCls = O === '2' ? 'p392r-grid3' : 'p392r-grid2';
    return grouped().map(({ repo }) => ({ repo, protos: list.filter((p) => p.repo === repo.name) })).filter((g) => g.protos.length).map(({ repo, protos }) => `<section class="p392-group" aria-labelledby="g-${esc(short(repo.name))}"><h2 class="p392-group-h" id="g-${esc(short(repo.name))}">${repoIcon(repo.name, 'md')}${esc(repo.name)}<span class="nav-tree-count">${protos.length}</span></h2><div class="${gridCls}">${protos.map(card).join('')}</div></section>`).join('');
  }

  function skeleton() {
    if (O === '3') return `<div class="p392r-rows" aria-hidden="true">${`<div class="p392r-rowcard p392-skel"><span class="proto-thumb p392r-thumb"></span><div class="p392r-rowbody">${bones(3, ['52%', '34%', '44%'])}</div></div>`.repeat(3)}</div>`;
    const tile = O === '2' ? '<div class="p392r-poster-card p392-skel"><span class="proto-thumb"></span></div>' : `<div class="proto-tile p392-skel"><span class="proto-thumb"></span><div class="proto-tile-body">${bones(3)}</div></div>`;
    return `<div class="${O === '2' ? 'p392r-grid3' : 'p392r-grid2'}" aria-hidden="true">${tile.repeat(O === '2' ? 3 : 2)}</div>`;
  }

  function gallery() {
    const where = S.repo ? ` in ${esc(short(S.repo))}` : '';
    const head = `<div class="wf-head">${S.repo ? repoIcon(S.repo, 'lg') : `<span class="p392-head-ic">${icon('beaker')}</span>`}<div class="grow"><h1>Prototypes${where}</h1><p>${S.repo ? `Canvases in ${esc(S.repo)} that belong to no map.` : 'Canvases that belong to no map, across your repositories.'} Map prototypes stay on each map’s Prototypes view.</p></div></div>`;
    let body;
    if (S.data === 'loading') body = `${controls()}<p class="p392-sr" role="status">Loading prototypes…</p>${skeleton()}`;
    else if (S.data === 'error') body = failure('gallery');
    else if (S.data === 'empty') body = emptyState();
    else body = `${controls()}<div id="p392r-results">${results()}</div>`;
    return `<div class="sheet repository-sheet p392r-sheet is-o${O}">${head}${body}</div>`;
  }

  function mainPage() {
    if (S.page === 'home') return homePage();
    if (S.page === 'proto' && loaded()) return protoPage();
    return gallery();
  }

  // ---------- paint ----------
  function paint(focusKey) {
    // Trusted prototype markup: fixtures are fixed, query values are allowlisted or pass Kit.esc.
    // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml
    root.innerHTML = `${strip()}<div class="app p392-app ${expanded() ? 'is-nav-expanded' : 'is-nav-collapsed'}"><div class="sidebar-shell">${sidebar()}</div><div class="main"><header class="topbar">${topbar()}</header><main class="page" id="main" tabindex="-1">${mainPage()}</main></div></div>`;
    const pop = document.getElementById('nav-menu-protos');
    if (pop && !pop.hidden) {
      const trigger = root.querySelector('[data-flyout="protos"]');
      const r = trigger.getBoundingClientRect();
      pop.style.left = `${r.right + 10}px`;
      pop.style.top = `${Math.max(8, Math.min(r.top - 8, innerHeight - pop.offsetHeight - 8))}px`;
    }
    const el = focusKey ? root.querySelector(`[data-k="${focusKey}"]`) : null;
    el?.focus();
    if (el?.tagName === 'INPUT') el.setSelectionRange(el.value.length, el.value.length);
  }

  /** Typing only redraws the results and the count, so the field keeps focus and caret. */
  let sayTimer = 0;
  function refreshResults() {
    const box = document.getElementById('p392r-results');
    if (!box) return paint('q');
    // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml
    box.innerHTML = results();
    document.getElementById('p392r-count').textContent = countText();
    const field = root.querySelector('.p392r-search');
    const hasClear = !!field.querySelector('.p392r-clear');
    if (hasClear !== !!S.query) {
      if (S.query) field.insertAdjacentHTML('beforeend', `<button type="button" class="p392r-clear" data-k="clear-q" data-act="clear-q" aria-label="Clear search">${icon('close')}</button>`);
      else field.querySelector('.p392r-clear').remove();
    }
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => say(shown().length ? countText() : 'No prototypes match'), 400);
  }

  function navigate(page, { proto, repo } = {}) {
    S.page = page;
    if (proto) S.proto = proto;
    if (page === 'gallery') S.repo = repo || null;
    S.flyout = null;
    paint();
    document.getElementById('main')?.focus({ preventScroll: true });
    say(page === 'proto' ? `Opened ${protoOf(S.proto).title}` : page === 'gallery' ? `Prototypes${S.repo ? ` in ${short(S.repo)}` : ''}, ${countText()}` : 'Home');
  }

  function retry(key) {
    S.data = 'loading';
    paint(key && root.querySelector(`[data-k="${key}"]`) ? key : null);
    say('Loading prototypes…');
    setTimeout(() => {
      S.data = 'normal';
      paint(key?.startsWith('retry') ? 'p-state' : null);
      say(`${PROTOS.length} prototypes loaded`);
    }, 900);
  }

  root.addEventListener('click', (event) => {
    const t = event.target;
    const goEl = t.closest('[data-go]');
    if (goEl) {
      event.preventDefault();
      navigate(goEl.dataset.go, { proto: goEl.dataset.proto, repo: goEl.dataset.repo });
      return;
    }
    const group = t.closest('[data-group]');
    if (group) {
      const name = group.dataset.group;
      if (S.openGroups.has(name)) S.openGroups.delete(name);
      else S.openGroups.add(name);
      paint(group.dataset.k);
      return;
    }
    const fly = t.closest('[data-flyout]');
    if (fly) {
      S.flyout = S.flyout ? null : fly.dataset.flyout;
      paint(fly.dataset.k);
      if (S.flyout) document.querySelector('#nav-menu-protos a, #nav-menu-protos button')?.focus();
      return;
    }
    if (t.closest('#nav-fold, #nav-unfold')) {
      S.side = expanded() ? 'folded' : 'open';
      S.flyout = null;
      paint(expanded() ? 'fold' : 'unfold');
      return;
    }
    const side = t.closest('[data-side]');
    if (side) {
      S.side = side.dataset.side;
      S.flyout = null;
      paint(side.dataset.k);
      return;
    }
    const dest = t.closest('[data-dest]');
    if (dest) {
      S.dest = dest.dataset.dest;
      paint(dest.dataset.k);
      say(countText());
      return;
    }
    const scope = t.closest('[data-scope]');
    if (scope) {
      S.repo = scope.dataset.scope || null;
      paint(scope.dataset.k === 'clear-repo' ? 'q' : scope.dataset.k);
      say(`${S.repo ? short(S.repo) : 'All repositories'}, ${countText()}`);
      return;
    }
    const act = t.closest('[data-act]');
    if (act?.dataset.act === 'clear-q') {
      S.query = '';
      paint('q');
      say(`Search cleared, ${countText()}`);
      return;
    }
    if (act?.dataset.act === 'clear-all') {
      S.query = '';
      S.dest = 'all';
      S.repo = null;
      paint('q');
      say(`Showing all, ${countText()}`);
      return;
    }
    if (act?.dataset.act === 'retry') retry(act.dataset.k);
    if (act?.dataset.act === 'reset') {
      S = initial();
      paint('reset');
      say('Demo reset');
    }
    if (S.flyout && !t.closest('.nav-popover')) {
      S.flyout = null;
      paint();
    }
  });
  root.addEventListener('input', (event) => {
    if (event.target.id === 'p392r-q') {
      S.query = event.target.value.slice(0, 60);
      refreshResults();
    }
  });
  root.addEventListener('change', (event) => {
    if (event.target.id === 'p-state') {
      S.data = event.target.value;
      paint('p-state');
    }
  });
  document.addEventListener('keydown', (event) => {
    const inField = event.target.closest?.('input, select, textarea');
    if (event.key === 'Escape' && S.flyout) {
      event.preventDefault();
      event.stopPropagation();
      S.flyout = null;
      paint('rail-protos');
      return;
    }
    if (event.key === 'Escape' && event.target.id === 'p392r-q' && S.query) {
      event.preventDefault();
      event.stopPropagation();
      S.query = '';
      paint('q');
      say(`Search cleared, ${countText()}`);
      return;
    }
    if (event.key === '/' && !inField && !event.ctrlKey && !event.metaKey) {
      const field = document.getElementById('p392r-q');
      if (field && !field.disabled) {
        event.preventDefault();
        field.focus();
        field.select();
      }
    }
  });
  addEventListener('resize', () => S.flyout && paint());

  paint();
})();
