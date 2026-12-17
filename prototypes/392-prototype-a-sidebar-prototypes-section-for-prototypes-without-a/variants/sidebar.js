/*
  #392 page 1: three directions for a top-level Prototypes section in the sidebar.
  The shell copies src/ui/navigation.ts renderSidebar() markup (side-head, side-actions, tree,
  nav-tree, kids, mini rail, nav-popover flyouts, nav-footer) and uses src/ui/styles.css as shipped.
  Only p392-* classes are new.

  ?o=A|B|C            A: tree under Repositories · B: one row and a gallery page · C: recent list and an All page
  ?state=normal|empty|loading|error   ?side=open|folded   ?page=home|gallery|proto&proto=p1..p6
*/
(() => {
  const { PROTOS, REPOS, repoOf, short, protoOf, byRecent, grouped, repoIcon, miniRing, destTag, poster, bones, icon, esc } = P392;
  const q = new URLSearchParams(location.search);
  const O = ['A', 'B', 'C'].includes(q.get('o')) ? q.get('o') : 'A';
  const NAMES = { A: 'Tree under Repositories', B: 'One row, gallery page', C: 'Recent list and an All page' };
  const DEFAULT_PAGE = { A: 'proto', B: 'gallery', C: 'gallery' };
  const STATES = ['normal', 'empty', 'loading', 'error'];

  const initial = () => ({
    data: STATES.includes(q.get('state')) ? q.get('state') : 'normal',
    side: q.get('side') === 'folded' ? 'folded' : 'open',
    page: ['home', 'gallery', 'proto'].includes(q.get('page')) ? q.get('page') : DEFAULT_PAGE[O],
    proto: protoOf(q.get('proto'))?.id ?? 'p1',
    openGroups: new Set(REPOS.map((r) => r.name)),
    flyout: q.get('fly') === '1' && O !== 'B' && q.get('side') === 'folded' ? 'protos' : null,
    filter: 'all', // B: repository filter
    dest: 'all', // C: notes destination filter
  });
  let S = initial();
  const root = document.getElementById('root');
  const live = document.getElementById('live');
  const say = (text) => (live.textContent = text);
  const loaded = () => S.data === 'normal';
  const visible = () => (S.data === 'normal' ? PROTOS : []);
  const expanded = () => S.side === 'open';

  // ---------- prototype-only controls ----------
  function strip() {
    const opt = (v, l) => `<option value="${v}"${S.data === v ? ' selected' : ''}>${l}</option>`;
    const side = (v, l) => `<button type="button" class="seg${S.side === v ? ' is-on' : ''}" aria-pressed="${S.side === v}" data-k="side-${v}" data-side="${v}">${l}</button>`;
    return `<div class="p392-proto" role="region" aria-label="Prototype controls"><b>Prototype ${O}</b><span>${NAMES[O]} · in-memory fixtures, GitHub untouched</span><span class="grow"></span>
      <label>Prototypes data <select id="p-state" data-k="p-state">${opt('normal', 'Loaded: 6 in 3 repositories')}${opt('empty', 'Empty')}${opt('loading', 'Loading')}${opt('error', 'Failed to load')}</select></label>
      <span class="p392-proto-k" id="p-side-l">Sidebar</span><div class="segmented" role="group" aria-labelledby="p-side-l">${side('open', 'Open')}${side('folded', 'Folded')}</div>
      <button type="button" data-k="reset" data-act="reset">Reset</button></div>`;
  }

  // ---------- sidebar pieces ----------
  const go = (page, proto) => `href="#" data-go="${page}"${proto ? ` data-proto="${proto}"` : ''}`;
  const isProtoOn = (p) => S.page === 'proto' && S.proto === p.id;
  const current = (on) => (on ? ' aria-current="page"' : '');

  function repositoriesTree() {
    return REPOS.map((r, i) => `<li class="nav-repo"><div class="row"><button type="button" class="twist" data-k="repo-${i}" data-to="the maps in ${esc(r.name)}" aria-expanded="false" aria-label="Expand maps in ${esc(r.name)}" title="Expand maps">${icon('right')}</button><a class="row-link" href="#" data-k="repo-link-${i}" data-to="${esc(r.name)}" title="${esc(r.name)}">${repoIcon(r.name)}<span class="grow">${esc(short(r.name))}</span></a></div></li>`).join('');
  }

  function statusRows(where) {
    if (S.data === 'loading') return `<li class="nav-tree-status" role="status">Loading prototypes…</li><li class="nav-tree-status" aria-hidden="true">${bones(1, ['70%'])}</li><li class="nav-tree-status" aria-hidden="true">${bones(1, ['56%'])}</li>`;
    if (S.data === 'error') return `<li class="nav-tree-status">Could not load prototypes.</li><li><button type="button" class="nav-retry" data-k="retry-${where}" data-act="retry">Retry</button></li>`;
    if (S.data === 'empty') return `<li class="nav-tree-status">No prototypes outside a map yet. A canvas made without a map appears here.</li>`;
    return '';
  }

  /** A: Prototypes as a second tree, grouped by repository, one row per canvas. */
  function treeA() {
    const status = statusRows('tree');
    const groups = status
      ? status
      : grouped().map(({ repo, protos }, i) => {
          const open = S.openGroups.has(repo.name);
          const id = `p392-group-${i}`;
          const kids = protos.map((p) => `<li><a class="row${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', p.id)} data-k="row-${p.id}"${current(isProtoOn(p))} title="${esc(p.title)}">${icon('beaker')}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('');
          const trail = S.page === 'proto' && protoOf(S.proto).repo === repo.name && !open;
          return `<li class="nav-repo"><div class="row${trail ? ' is-trail' : ''}"><button type="button" class="twist${open ? ' is-open' : ''}" data-k="grp-${i}" data-group="${esc(repo.name)}" aria-expanded="${open}" aria-controls="${id}" aria-label="${open ? 'Collapse' : 'Expand'} prototypes in ${esc(repo.name)}" title="${open ? 'Collapse' : 'Expand'} prototypes">${icon('right')}</button><button type="button" class="row-link p392-row-btn" data-k="grp-l-${i}" data-group="${esc(repo.name)}" aria-expanded="${open}" aria-controls="${id}">${repoIcon(repo.name)}<span class="grow">${esc(short(repo.name))}</span><span class="nav-tree-count" aria-label="${protos.length} prototypes">${protos.length}</span></button></div><ul class="kids" id="${id}"${open ? '' : ' hidden'}>${kids}</ul></li>`;
        }).join('');
    return `<h2 class="tree-label" id="p392-protos-title">Prototypes</h2><ul class="nav-tree" aria-labelledby="p392-protos-title">${groups}</ul>`;
  }

  /** B: one row under Home. The count reads "…" while loading and "!" after a failure. */
  function rowB() {
    const on = S.page === 'gallery' || S.page === 'proto';
    const count = S.data === 'loading' ? '<span class="nav-tree-count" aria-label="Loading">…</span>' : S.data === 'error' ? `<span class="p392-warn-dot" title="Could not load prototypes">${icon('alert')}<span class="p392-sr">Could not load</span></span>` : `<span class="nav-tree-count">${visible().length}</span>`;
    return `<a class="row${on ? ' is-on' : ''}" ${go('gallery')} data-k="row-gallery"${current(S.page === 'gallery')}>${icon('beaker')}<span class="grow">Prototypes</span>${count}</a>`;
  }

  /** C: the four most recent, then a way to all of them. */
  function recentC() {
    const status = statusRows('recent');
    const rows = status
      ? status
      : byRecent().slice(0, 4).map((p) => `<li><a class="row p392-recent${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', p.id)} data-k="row-${p.id}"${current(isProtoOn(p))} title="${esc(p.title)} · ${esc(short(p.repo))}">${repoIcon(p.repo)}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('');
    const all = `<li><a class="row p392-all-row${S.page === 'gallery' ? ' is-on' : ''}" ${go('gallery')} data-k="row-gallery"${current(S.page === 'gallery')}>${icon('list')}<span class="grow">All prototypes</span>${loaded() ? `<span class="nav-tree-count">${visible().length}</span>` : ''}</a></li>`;
    return `<h2 class="tree-label" id="p392-protos-title">Prototypes</h2><ul class="nav-tree p392-recent-list" aria-labelledby="p392-protos-title">${rows}${all}</ul>`;
  }

  function flyoutItems() {
    if (S.data !== 'normal') return `<ul>${statusRows('flyout')}</ul>`;
    if (O === 'A')
      return grouped().map(({ repo, protos }) => `<div class="menu-label">${esc(short(repo.name))}</div><ul>${protos.map((p) => `<li><a class="menu-item${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', p.id)} data-k="fly-${p.id}"${current(isProtoOn(p))}>${icon('beaker')}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('')}</ul>`).join('');
    return `<div class="menu-label">Recent prototypes</div><ul>${byRecent().slice(0, 4).map((p) => `<li><a class="menu-item${isProtoOn(p) ? ' is-on' : ''}" ${go('proto', p.id)} data-k="fly-${p.id}"${current(isProtoOn(p))}>${repoIcon(p.repo)}<span class="grow">${esc(p.title)}</span>${destTag(p)}</a></li>`).join('')}<li><a class="menu-item" ${go('gallery')} data-k="fly-all">${icon('list')}<span class="grow">All prototypes</span><span class="nav-meta">${PROTOS.length}</span></a></li></ul>`;
  }

  function railProtos() {
    const here = S.page === 'gallery' || S.page === 'proto';
    if (O === 'B')
      return `<a class="rail-btn${here ? ' is-on' : ''}" ${go('gallery')} data-k="rail-protos" data-tip="Prototypes" aria-label="Prototypes"${current(S.page === 'gallery')}>${icon('beaker')}${S.data === 'error' ? '<span class="p392-rail-alert" aria-hidden="true"></span>' : ''}</a>`;
    const opened = S.flyout === 'protos';
    return `<button type="button" class="rail-btn${here ? ' is-here' : ''}" data-k="rail-protos" data-flyout="protos" data-tip="Prototypes" aria-expanded="${opened}" aria-controls="nav-menu-protos" aria-label="Open prototypes">${icon('beaker')}</button>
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
        ${O === 'B' ? rowB() : ''}
        <h2 class="tree-label" id="nav-repositories-title">Repositories</h2>
        <ul class="nav-tree" aria-labelledby="nav-repositories-title">${repositoriesTree()}</ul>
        ${O === 'A' ? treeA() : O === 'C' ? recentC() : ''}
      </div></div>`;
    const marks = REPOS.map((r, i) => `<li class="nav-mark-item"><button type="button" class="rail-btn" data-k="mark-${i}" data-to="the ${esc(r.name)} maps" data-tip="${esc(short(r.name))}" aria-label="Open ${esc(r.name)} maps">${repoIcon(r.name)}</button></li>`).join('');
    const mini = `<div class="nav-compact-content mini"${expanded() ? ' hidden' : ''}>
      <div class="mini-head"><button type="button" class="fold mini-logo" id="nav-unfold" data-k="unfold" aria-expanded="false" aria-controls="nav-content" aria-label="Open the sidebar" title="Open the sidebar">${logo}${icon('panel')}</button></div>
      <a class="new" href="#" data-k="mini-new" data-to="Start a new map" data-tip="Start a new map" aria-label="Start a new map">${icon('plus')}</a>
      <button type="button" class="rail-btn" data-k="mini-jump" data-to="Jump to…" data-tip="Jump to… Ctrl K" aria-label="Jump to">${icon('lens')}</button>
      <a class="rail-btn${homeOn ? ' is-on' : ''}" ${go('home')} data-k="mini-home" data-tip="Home" aria-label="Home"${current(homeOn)}>${icon('home')}</a>
      ${O === 'B' ? railProtos() : ''}
      <span class="mini-sep" role="separator"></span>
      <ul class="mini-repos" aria-label="Repositories">${marks}</ul>
      ${O === 'B' ? '' : `<span class="mini-sep" role="separator"></span><div class="p392-rail-protos">${railProtos()}</div>`}
    </div>`;
    const footer = `<div class="nav-footer"><span class="rail-mark nav-account" role="img" aria-label="GitHub account RAbdelrhman"><span class="avatar-initial">R</span></span><span class="nav-account-label grow">RAbdelrhman</span><button type="button" class="rail-btn" data-k="updater" data-to="Check for updates" aria-label="Check for updates" data-tip="Updates">${icon('download')}</button><a href="#" class="rail-btn" data-k="settings" data-to="Settings" aria-label="Settings" data-tip="Settings">${icon('gear')}</a></div>`;
    return `<nav class="navigation" aria-label="Primary">${openContent}${mini}${footer}</nav>`;
  }

  // ---------- main area ----------
  function topbar() {
    if (S.page === 'home') return '<span class="page-title" aria-current="page">Home</span>';
    const listName = O === 'C' ? 'All prototypes' : 'Prototypes';
    if (S.page === 'gallery') return `<span class="page-title" aria-current="page">${listName}</span>`;
    const p = protoOf(S.proto);
    const sep = '<span class="crumb-sep" aria-hidden="true">/</span>';
    const first = O === 'A' ? `<span class="scope nav-scope-static">${icon('beaker')}<span class="t">Prototypes</span></span>` : `<a class="scope p392-crumb" ${go('gallery')} data-k="crumb">${icon('beaker')}<span class="t">${listName}</span></a>`;
    return `<nav class="nav-scopes p392-scopes" aria-label="Prototype location">${first}${sep}<span class="scope nav-scope-static">${repoIcon(p.repo)}<span class="t">${esc(short(p.repo))}</span></span>${sep}<span class="scope nav-scope-static" aria-current="page"><span class="t">${esc(p.title)}</span></span></nav><span class="topbar-spacer"></span>${destTag(p, ' is-lg')}`;
  }

  function failure(where) {
    return `<div class="p392-failure" role="alert">${icon('alert')}<div class="grow"><b>Could not load prototypes</b><span>GitHub did not answer while listing prototype branches. Map prototypes are not affected.</span></div><button type="button" class="ghost" data-k="retry-${where}" data-act="retry">${icon('refresh')}Try again</button></div>`;
  }
  function emptyState() {
    return `<div class="empty p392-empty">${icon('beaker')}<strong>No prototypes outside a map yet</strong><p>When an agent makes a canvas with the prototype skill and no map, it shows up here, grouped by repository. Prototypes that belong to a map stay on that map’s Prototypes view.</p></div>`;
  }

  function homePage() {
    return `<div class="sheet p392-home"><div class="wf-head"><div class="grow"><h1>Home</h1><p>Home is unchanged by this ticket. Use the sidebar to reach the Prototypes section.</p></div></div>
      <div class="p392-ghost-cards" aria-hidden="true"><i></i><i></i><i></i></div></div>`;
  }

  function protoPage() {
    const p = protoOf(S.proto);
    const branch = p.issue === null ? `prototype/${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : `prototype/${p.issue}-${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const dest = p.issue === null
      ? `<div class="p392-fact"><span class="p392-k">Notes go to</span><span class="p392-v">${icon('bolt')}The T3 Code thread that made it</span><span class="cf-muted">No GitHub issue is connected, so nothing is posted to GitHub.</span></div>`
      : `<div class="p392-fact"><span class="p392-k">Notes go to</span><span class="p392-v">${icon('issue')}GitHub issue #${p.issue}</span><span class="cf-muted">Posted as a comment, like a map prototype.</span></div>`;
    return `<div class="p392-open">
      <button type="button" class="p392-stage" data-k="stage" data-to="the canvas viewer for “${esc(p.title)}”" aria-label="Open ${esc(p.title)} in the canvas viewer">${poster(p, 'is-big')}<span class="proto-open">Open ↗</span></button>
      <aside class="p392-facts" aria-label="About this prototype">
        <h1>${esc(p.title)}</h1>
        <p class="cf-muted">${repoIcon(p.repo)} ${esc(p.repo)} · updated ${esc(p.updated)}</p>
        ${dest}
        <div class="p392-fact"><span class="p392-k">Board</span><span class="p392-v">${p.options} options on ${p.pages} ${p.pages === 1 ? 'page' : 'pages'}</span></div>
        <div class="p392-fact"><span class="p392-k">Branch</span><code>${esc(branch)}</code></div>
        <div class="p392-row"><button type="button" class="primary" data-k="open-canvas" data-to="the canvas viewer for “${esc(p.title)}”">Open canvas</button>${p.issue === null ? '' : `<a class="ghost" href="#" data-k="open-issue" data-to="issue #${p.issue} on GitHub">${icon('external')}Issue #${p.issue}</a>`}</div>
        <p class="cf-muted p392-note">In the app this opens straight into the canvas viewer; page 2 shows its feedback bar.</p>
      </aside></div>`;
  }

  // B: the gallery of poster tiles, grouped by repository.
  function galleryB() {
    const head = `<div class="wf-head"><span class="p392-head-ic">${icon('beaker')}</span><div class="grow"><h1>Prototypes</h1><p>Canvases that belong to no map, across your repositories. Map prototypes stay on each map’s Prototypes view.</p></div></div>`;
    const skel = `<div class="proto-tile p392-skel"><span class="proto-thumb"></span><div class="proto-tile-body">${bones(3)}</div></div>`;
    if (S.data === 'loading') return `<div class="sheet repository-sheet">${head}<p class="p392-sr" role="status">Loading prototypes…</p><div class="p392-grid" aria-hidden="true">${skel.repeat(3)}</div></div>`;
    if (S.data === 'error') return `<div class="sheet repository-sheet">${head}${failure('gallery')}</div>`;
    if (S.data === 'empty') return `<div class="sheet repository-sheet">${head}${emptyState()}</div>`;
    const counts = grouped();
    const seg = (v, label, n) => `<button type="button" class="seg${S.filter === v ? ' is-on' : ''}" aria-pressed="${S.filter === v}" data-k="flt-${esc(v)}" data-filter="${esc(v)}">${label} <span class="badge">${n}</span></button>`;
    const filters = `<div class="segmented p392-filter" role="group" aria-label="Repository">${seg('all', 'All', PROTOS.length)}${counts.map(({ repo, protos }) => seg(repo.name, esc(short(repo.name)), protos.length)).join('')}</div>`;
    const tile = (p) => `<article class="proto-tile">
        <a class="proto-thumb" ${go('proto', p.id)} data-k="thumb-${p.id}" aria-label="Open ${esc(p.title)}" tabindex="-1">${poster(p)}<span class="proto-open">Open ↗</span></a>
        <div class="proto-tile-body"><p class="eyebrow">${esc(short(p.repo))} · ${p.options} options</p><h2><a ${go('proto', p.id)} data-k="title-${p.id}">${esc(p.title)}</a></h2>
        <div class="proto-tile-foot">${destTag(p)}<span>Updated ${esc(p.updated)}</span></div></div></article>`;
    const groups = counts.filter(({ repo }) => S.filter === 'all' || S.filter === repo.name).map(({ repo, protos }) => `<section class="p392-group" aria-labelledby="g-${esc(short(repo.name))}"><h2 class="p392-group-h" id="g-${esc(short(repo.name))}">${repoIcon(repo.name, 'md')}${esc(repo.name)}<span class="nav-tree-count">${protos.length}</span></h2><div class="p392-grid">${protos.map(tile).join('')}</div></section>`).join('');
    return `<div class="sheet repository-sheet">${head}${filters}${groups}</div>`;
  }

  // C: every prototype in one sortable-looking list, newest first.
  function allC() {
    const head = `<div class="wf-head"><span class="p392-head-ic">${icon('list')}</span><div class="grow"><h1>All prototypes</h1><p>Canvases that belong to no map, newest first. Map prototypes stay on each map’s Prototypes view.</p></div></div>`;
    if (S.data === 'loading') return `<div class="sheet repository-sheet">${head}<p class="p392-sr" role="status">Loading prototypes…</p><div class="p392-table is-skel" aria-hidden="true">${Array.from({ length: 4 }, () => `<div class="p392-tr">${bones(3, ['46%', '18%', '14%'])}</div>`).join('')}</div></div>`;
    if (S.data === 'error') return `<div class="sheet repository-sheet">${head}${failure('all')}</div>`;
    if (S.data === 'empty') return `<div class="sheet repository-sheet">${head}${emptyState()}</div>`;
    const seg = (v, label) => `<button type="button" class="seg${S.dest === v ? ' is-on' : ''}" aria-pressed="${S.dest === v}" data-k="dst-${v}" data-dest="${v}">${label}</button>`;
    const filters = `<div class="p392-row p392-filters"><div class="segmented" role="group" aria-label="Where notes go">${seg('all', 'All')}${seg('gh', `${icon('issue')}GitHub issue`)}${seg('t3', `${icon('bolt')}T3 Code only`)}</div><span class="cf-muted">${PROTOS.length} prototypes in ${grouped().length} repositories</span></div>`;
    const rows = byRecent().filter((p) => S.dest === 'all' || (S.dest === 'gh') === (p.issue !== null)).map((p) => `<tr><td><a class="p392-cell-title" ${go('proto', p.id)} data-k="title-${p.id}">${poster(p, 'is-tiny')}<span>${esc(p.title)}</span></a></td><td><span class="p392-cell-repo">${repoIcon(p.repo)}${esc(short(p.repo))}</span></td><td>${destTag(p)}</td><td>${p.options}</td><td>${esc(p.updated)}</td></tr>`).join('');
    return `<div class="sheet repository-sheet">${head}${filters}<table class="p392-table"><thead><tr><th scope="col">Prototype</th><th scope="col">Repository</th><th scope="col">Notes go to</th><th scope="col">Options</th><th scope="col" aria-sort="descending">Updated</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function mainPage() {
    if (S.page === 'home') return homePage();
    if (S.page === 'proto') {
      if (S.data !== 'normal') return O === 'A' ? `<div class="sheet">${S.data === 'error' ? failure('page') : S.data === 'loading' ? '<p class="loading" role="status">Loading prototype…</p>' : emptyState()}</div>` : O === 'B' ? galleryB() : allC();
      return protoPage();
    }
    if (O === 'A') return homePage();
    return O === 'B' ? galleryB() : allC();
  }

  // ---------- paint ----------
  function paint(focusKey) {
    // Trusted prototype markup: fixtures are fixed, query values are allowlisted, text passes Kit.esc.
    // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml
    root.innerHTML = `${strip()}<div class="app p392-app ${expanded() ? 'is-nav-expanded' : 'is-nav-collapsed'}"><div class="sidebar-shell">${sidebar()}</div><div class="main"><header class="topbar">${topbar()}</header><main class="page" id="main" tabindex="-1">${mainPage()}</main></div></div>`;
    const pop = document.getElementById('nav-menu-protos');
    if (pop && !pop.hidden) {
      const trigger = root.querySelector('[data-flyout="protos"]');
      const r = trigger.getBoundingClientRect();
      pop.style.left = `${r.right + 10}px`;
      pop.style.top = `${Math.max(8, Math.min(r.top - 8, innerHeight - pop.offsetHeight - 8))}px`;
    }
    if (focusKey) root.querySelector(`[data-k="${focusKey}"]`)?.focus();
  }

  function navigate(page, proto) {
    S.page = page;
    if (proto) S.proto = proto;
    S.flyout = null;
    const p = protoOf(S.proto);
    paint();
    document.getElementById('main')?.focus({ preventScroll: true });
    say(page === 'proto' ? `Opened ${p.title}` : page === 'gallery' ? 'Prototypes' : 'Home');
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
      navigate(goEl.dataset.go, goEl.dataset.proto);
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
    const filter = t.closest('[data-filter]');
    if (filter) {
      S.filter = filter.dataset.filter;
      paint(filter.dataset.k);
      return;
    }
    const dest = t.closest('[data-dest]');
    if (dest) {
      S.dest = dest.dataset.dest;
      paint(dest.dataset.k);
      return;
    }
    const act = t.closest('[data-act]');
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
  root.addEventListener('change', (event) => {
    if (event.target.id === 'p-state') {
      S.data = event.target.value;
      paint('p-state');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && S.flyout) {
      event.preventDefault();
      event.stopPropagation();
      S.flyout = null;
      paint('rail-protos');
    }
  });
  addEventListener('resize', () => S.flyout && paint());

  paint();
})();
