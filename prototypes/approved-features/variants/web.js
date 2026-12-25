(() => {
  const M = window.MAP, I = M.icons, esc = Kit.esc;
  const q = new URLSearchParams(location.search);
  const o = q.get('o') || 'D1';
  const s = q.get('s') || 'open';
  const isE = o[0] === 'E';
  const ic = (name) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name] || name}</svg>`;
  Kit.icons.chevron = I.CHEVRON;
  const FIT = '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>';
  const STATE = { done: ['done', '--state-done', 'CHECK', 'Done'], claimed: ['claimed', '--state-claimed', 'PERSON', 'Claimed'], frontier: ['next', '--state-frontier', 'ARROW', 'Next up'], blocked: ['blocked', '--state-blocked', 'LOCK', 'Blocked'] };
  const TYPE = { research: ['Research', 'LENS'], prototype: ['Prototype', 'BEAKER'], grilling: ['Grilling', 'GRILL'], task: ['Task', 'LIST'] };
  const tickets = M.half, L = M.layout, pos = new Map(L.nodes.map((n) => [n.number, n]));
  const T = (n) => tickets.find((t) => t.number === n);
  const work = tickets.filter((t) => t.state === 'frontier' || t.state === 'claimed');
  const $ = (sel, root = document) => root.querySelector(sel);
  const toggle = (b) => b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true'));

  /* ---------- the auto map's story: #230 runs, #235 hit Claude's limit at 1:20 PM, #233, #366 and #373 were still queued ---------- */
  const QUEUE = [233, 366, 373];
  const known = s !== 'unknown';
  const resumed = isE && s === 'resumed';
  // E2 turns auto map off, as today, and asks. It waits only once you say so.
  const asking = o === 'E2' && (s === 'on' || s === 'unknown');
  const waiting = isE && !asking && (s === 'waiting' || s === 'unknown');
  const autoOn = isE && !asking && s !== 'setup';
  // E1's menu is shown before the limit: turning auto map on has already started or queued what was next.
  const before = o === 'E1' && s === 'on';
  const waitWord = known ? 'resumes 4:00 PM' : 'next check 1:50 PM';

  const meta = (t) => {
    if (autoOn && t.state === 'frontier') {
      if (waiting) return `<span class="c-automark-meta is-waiting">${ic('CLOCK')}${known ? 'auto map starts this at 4:00 PM' : 'waits for the usage limit'}</span>`;
    }
    if (t.state === 'blocked') return `blocked by ${t.openBlockers.map((n) => `#${n}`).join(', ')}`;
    return t.assignee ? `@${t.assignee}` : t.type;
  };
  const SPIN = '<span class="handoff-spinner" aria-hidden="true"></span>';
  const chip = (t) => {
    if (t.number === 230 || (resumed && t.number === 235)) return `<span class="chip node-handoff-pill is-working">${ic('PLAY')}<span>Working</span></span>`;
    if ((resumed && t.number === 233) || (before && t.number === 235)) return `<span class="chip node-handoff-pill is-starting">${SPIN}<span>Starting</span></span>`;
    const place = (before ? QUEUE : resumed ? QUEUE.slice(1) : []).indexOf(t.number) + 1;
    if (place) return `<span class="chip node-handoff-pill is-queued">${ic('QUEUE')}<span>Queued ${place}</span></span>`;
    return `<span class="chip">${ic(STATE[t.state][2])}${STATE[t.state][0]}</span>`;
  };
  const node = (t) => {
    const p = pos.get(t.number);
    return `<button type="button" class="node${t.state === 'done' ? ' is-done' : ''}" data-number="${t.number}" data-to="#${t.number} in the ticket panel" style="--accent: var(${STATE[t.state][1]}); left:${p.x}px; top:${p.y}px; width:${p.width}px; height:${p.height}px" aria-label="#${t.number} ${esc(t.title)}, ${STATE[t.state][0]}">
      <span class="node-top"><span class="glyph" title="${t.type}">${ic(TYPE[t.type][1])}</span><span class="num">#${t.number}</span>${chip(t)}</span>
      <span class="title">${esc(t.title)}</span><span class="meta">${meta(t)}</span></button>`;
  };
  const edge = (e) => {
    const a = pos.get(e.from), b = pos.get(e.to), x1 = a.x + a.width, y1 = a.y + a.height / 2, x2 = b.x, y2 = b.y + b.height / 2, bend = Math.max(28, (x2 - x1) / 2);
    return `<path class="${T(e.to).openBlockers.includes(e.from) ? 'is-live' : ''} ${e.critical ? 'is-critical' : ''}" d="M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}"/>`;
  };

  const mark = !autoOn ? '' : waiting
    ? `<span class="c-automark is-waiting">${ic('CLOCK')}auto${o === 'E3' ? '' : ` · ${waitWord}`}</span>`
    : `<span class="c-automark">${ic('BOLT')}auto</span>`;

  const rail = `<aside class="sidebar-shell"><nav class="navigation" aria-label="Primary"><div class="nav-compact-content mini">
      <div class="mini-head"><button type="button" class="fold mini-logo" aria-label="Open the sidebar"><img class="app-logo" src="../../../assets/wayfinder-icon.svg" alt="" width="30" height="30"></button></div>
      <a class="new" href="#" data-to="Start a new map" aria-label="Start a new map">${ic('PLUS')}</a>
      <button type="button" class="rail-btn" aria-label="Jump to">${ic('LENS')}</button>
      <a class="rail-btn" href="#" data-to="Home" aria-label="Home">${ic('HOME')}</a><span class="mini-sep"></span>
      <ul class="mini-repos"><li class="nav-mark-item"><button type="button" class="rail-btn is-here" aria-label="RAbdelrhman/wayfinder-map">${M.html.repo}</button></li></ul></div>
      <div class="nav-footer"><span class="rail-mark nav-account" role="img" aria-label="RAbdelrhman">RA</span><button type="button" class="rail-btn" aria-label="Check for updates">${ic('DOWNLOAD')}</button><a href="#" data-to="Settings" class="rail-btn${s === 'on' && o === 'E3' ? ' is-on' : ''}" aria-label="Settings">${ic('GEAR')}</a></div></nav></aside>`;

  /* ---------- Settings (E3 turns it on there) ---------- */
  if (o === 'E3' && s === 'on') {
    const cats = [['MOON', 'Appearance'], ['TABLE', 'Keyboard shortcuts'], ['SLIDERS', 'Tasks & models'], ['BELL', 'Notifications'], ['PLUG', 'Phones'], ['MAP', 'Progress'], ['PERSON', 'Account'], ['HELP', 'Help']];
    const seg = (label, all, on) => `<div class="segmented" role="group" aria-label="${label}">${all.map((x) => `<button type="button" class="seg${x === on ? ' is-on' : ''}" aria-pressed="${x === on}">${x}</button>`).join('')}</div>`;
    $('#app').innerHTML = `${rail}<div class="main"><header class="topbar"><div class="nav-topbar"><span class="page-title">Settings</span></div></header><main class="settings-page">
      <header class="settings-page-heading"><div><h1>Settings</h1><p>Make Wayfinder work your way.</p></div></header><div class="settings-page-layout">
      <nav class="settings-categories" aria-label="Settings categories">${cats.map(([g, l]) => `<a href="#" data-to="${esc(l)}"${l.startsWith('Tasks') ? ' aria-current="location"' : ''}>${ic(g)}${esc(l)}</a>`).join('')}</nav>
      <div><div class="settings-category-heading"><h2>Tasks &amp; models</h2><p>Set the defaults for new tickets and maps. You can override them on a ticket.</p></div>
      <section class="settings-section"><h3>Defaults</h3>
        <div class="settings-row"><span class="grow">Default task tier<span class="hint">New tickets and maps start here.</span></span>${seg('Tier', ['Simple', 'Mid', 'Hard'], 'Mid')}</div>
        <div class="settings-row"><span class="grow">Hand-offs at once<span class="hint">Start next runs this many in T3 Code on this machine and queues the rest.</span></span>${seg('Hand-offs at once', ['1', '2', '3', '4', '5'], '3')}</div>
        <div class="settings-row"><span class="grow">Resume after limits<span class="hint">When a usage limit stops an auto map, start it again once the limit resets. Applies to every map.</span></span>
          <button type="button" class="st-switch" role="switch" aria-checked="true" aria-label="Resume after limits"><span class="st-knob" aria-hidden="true"></span></button></div>
      </section></div></div></main></div>`;
    $('.st-switch').onclick = (e) => toggle(e.currentTarget);
    return;
  }

  const bar = (run, queue) => `<span class="batch-bar" aria-hidden="true"><i class="is-run" style="width:${run}%"></i><i class="is-queue" style="width:${queue}%"></i></span>`;
  const trigger = !isE ? null
    : resumed ? ['', `${bar(60, 40)}<span>3 running · 2 queued</span>`]
    : before ? ['', `${bar(40, 60)}<span>2 running · 3 queued</span>`]
    : asking ? ['is-stopped', `${ic('ALERT')}<span>Stopped: usage limit</span>`]
    : waiting && o !== 'E3' ? ['is-waiting', `${ic('CLOCK')}<span>${known ? 'Resumes 4:00 PM' : 'Next check 1:50 PM'}</span>`]
    : ['', `${bar(100, 0)}<span>1 running · 0 queued</span>`];
  const panelOpen = o !== 'E3' && (waiting || asking || resumed);

  const row = (tone, icn, word, n) => `<li class="batch-row is-${tone}"><span class="batch-status">${icn}${word}</span><span class="batch-title">#${n} ${esc(T(n).title)}</span></li>`;
  const panel = () => {
    if (before) return `<ol class="batch-list">${row('working', ic('PLAY'), 'Working', 230)}${row('starting', SPIN, 'Starting', 235)}${QUEUE.map((n, i) => row('queued', ic('QUEUE'), `Queued ${i + 1}`, n)).join('')}</ol><div class="batch-actions"><button type="button" class="ghost" data-to="the stop confirmation">Stop the queue</button></div>`;
    if (resumed) return `<ol class="batch-list">${row('working', ic('PLAY'), 'Working', 230)}${row('working', ic('PLAY'), 'Working', 235)}${row('starting', SPIN, 'Starting', 233)}${row('queued', ic('QUEUE'), 'Queued 1', 366)}${row('queued', ic('QUEUE'), 'Queued 2', 373)}</ol><div class="batch-actions"><button type="button" class="ghost" data-to="the stop confirmation">Stop the queue</button></div>`;
    const why = '<b>Claude usage limit reached.</b> The batch stopped at #235. #230 is still running. #233, #366 and #373 went back to next.';
    const rows = `<ol class="batch-list">${row('failed', ic('ALERT'), 'Usage limit', 235)}${row('working', ic('PLAY'), 'Working', 230)}${QUEUE.map((n) => row('back', ic('ARROW'), 'Back to next', n)).join('')}</ol>`;
    if (!asking) {
      const line = known ? 'Auto map resumes at 4:00 PM, when the limit resets.' : 'The limit didn’t say when it resets. Auto map checks every 30 minutes. Next check 1:50 PM.';
      return `<div class="batch-stop is-waiting" role="status">${ic('CLOCK')}<p><span class="p-why">${why}</span><span>${line}</span></p></div>${rows}<div class="batch-actions"><button type="button" class="ghost" data-go="off">${o === 'E2' ? 'Don’t resume' : 'Turn off auto map'}</button><button type="button" class="primary" data-go="resumed">${ic('REFRESH')}Resume now</button></div>`;
    }
    const ask = known
      ? `<div class="p-check"><input type="checkbox" id="always"><label for="always">Always do this on #217</label></div><div class="batch-actions"><button type="button" class="ghost" data-go="off">Leave it off</button><button type="button" class="primary" data-go="waiting">${ic('CLOCK')}Resume at 4:00 PM</button></div>`
      : `<div class="p-try"><span>Try again in</span><div class="segmented" role="group" aria-label="Try again in">${['30 min', '1 hour', '5 hours'].map((x, i) => `<button type="button" class="seg${i === 1 ? ' is-on' : ''}" aria-pressed="${i === 1}">${x}</button>`).join('')}</div></div><div class="batch-actions"><button type="button" class="ghost" data-go="off">Leave it off</button><button type="button" class="primary" data-to="the waiting state">${ic('CLOCK')}Try again at 2:20 PM</button></div>`;
    return `<div class="batch-stop" role="status">${ic('ALERT')}<p><span class="p-why">${why}</span><span>${known ? 'Auto map is off. The limit resets at 4:00 PM.' : 'Auto map is off. The limit didn’t say when it resets.'}</span></p></div>${rows}${ask}`;
  };

  const strip = o !== 'E3' ? '' : waiting
    ? `<div class="p-wait" role="status">${ic('CLOCK')}<p><b>Claude usage limit reached.</b> ${known ? 'Auto map resumes at 4:00 PM. <span>2 h 40 min left</span>' : 'It didn’t say when it resets. <span>Auto map checks every 30 minutes. Next check 1:50 PM.</span>'}</p><button type="button" class="ghost" data-go="off">Turn off auto map</button><button type="button" class="ghost" data-go="resumed">Resume now</button></div>`
    : resumed ? `<div class="p-wait is-ok" role="status">${ic('CI_PASS')}<p><b>Auto map resumed at 4:00 PM.</b> #235 is running, #233 is starting, and #366 and #373 are queued.</p><button type="button" class="ghost" data-dismiss>Dismiss</button></div>` : '';

  const C = M.counts, order = ['frontier', 'claimed', 'blocked', 'done'];
  const fchip = (l, i, n, v) => `<button type="button" class="fchip${l === 'All' ? ' is-on' : ''}" style="--accent: var(${v || '--text-primary'})"${n ? '' : ' disabled'}>${i ? ic(i) : ''}${l} <b>${n}</b></button>`;
  const count = (type) => tickets.filter((t) => t.type === type).length;

  const zoomBox = () => {
    const base = `<button type="button" id="zoom-out" class="iconbtn" aria-label="Zoom out">${ic('MINUS')}</button><button type="button" id="zoom-reset" class="iconbtn pct" title="Reset zoom">100%</button><button type="button" id="zoom-in" class="iconbtn" aria-label="Zoom in">${ic('PLUS')}</button>`;
    if (o === 'D2') return `${base}<span class="rule"></span><div class="segmented" role="group" aria-label="Show"><button type="button" class="seg" data-view="work" title="Next and running tickets">Work</button><button type="button" class="seg" data-view="fit" title="The whole map">Fit</button></div>`;
    if (o === 'D0' || isE) return base;
    return `${base}<span class="rule"></span><button type="button" id="fit" class="iconbtn fit" aria-pressed="false" title="Show the whole map">${ic(FIT)}Fit</button>`;
  };
  const nowFirst = [...work].sort((a, b) => Number(b.state === 'claimed') - Number(a.state === 'claimed'));

  $('#app').innerHTML = `${rail}<div class="main">
    <header class="topbar map-topbar"><div class="nav-topbar"><div class="nav-map-strip"><nav class="nav-map-scopes" aria-label="Map location">
      <div class="nav-scope-control"><button type="button" class="scope is-quiet">${M.html.repo}<span class="t">wayfinder-map</span><span class="i" data-icon="chevron">${ic('CHEVRON')}</span></button></div><span class="crumb-sep">/</span>
      <div class="nav-scope-control"><button type="button" class="scope" id="map-scope" aria-expanded="false">${M.html.ring}<span class="t">#217 A Wayfinder mobile app</span>${mark}<span class="i" data-icon="chevron">${ic('CHEVRON')}</span></button></div></nav>
      <nav class="segmented nav-map-tabs" aria-label="Map views">${[['MAP', 'Map'], ['TABLE', 'Table'], ['BEAKER', 'Prototypes']].map(([g, l], i) => `<a class="seg${i ? '' : ' is-on'}" href="#" data-to="${l}">${ic(g)}<span class="seg-label">${l}</span></a>`).join('')}</nav></div></div>
      <span class="topbar-spacer"></span>
      ${trigger ? `<div class="handoff-anchor batch-anchor"><button type="button" class="handoff-trigger batch-trigger ${trigger[0]}" id="batch" aria-expanded="${panelOpen}">${trigger[1]}</button><section class="handoff-list batch-panel" id="batch-list" aria-label="Start next"${panelOpen ? '' : ' hidden'}><header class="handoff-list-head"><div><h2>Start next</h2></div><button type="button" class="handoff-close" aria-label="Close">×</button></header><div class="handoff-list-body">${panel()}</div></section></div>` : ''}
      <div class="map-inbox-anchor"><button type="button" class="map-inbox-trigger">${ic('BELL')}<span class="map-inbox-label">Inbox</span></button></div>
      <button type="button" class="primary map-start" data-to="#233">${ic('PLAY')}<span class="topbar-action-label">Next: #${resumed ? 366 : 233}</span></button></header>
    ${strip}
    <div class="map-toolbar"><div class="filters">${fchip('All', '', 27)}${order.map((k) => fchip(STATE[k][3], STATE[k][2], C[k], STATE[k][1])).join('')}<span class="filter-sep"></span>${['research', 'grilling', 'prototype', 'task'].map((k) => fchip(TYPE[k][0], TYPE[k][1], count(k))).join('')}</div></div>
    <div class="body"><section class="stage" aria-label="Tickets"><div class="canvas-wrap" id="wrap"><div class="canvas-stage" id="stage"><div class="canvas" id="canvas" style="width:${L.width}px;height:${L.height}px"><svg class="edges" viewBox="0 0 ${L.width} ${L.height}" width="${L.width}" height="${L.height}" aria-hidden="true">${L.edges.map(edge).join('')}</svg><div class="nodes">${tickets.map(node).join('')}</div></div></div></div>
      <button type="button" class="floatbox p-edge is-left" data-edge="left" hidden></button><button type="button" class="floatbox p-edge is-right" data-edge="right" hidden></button>
      ${o === 'D3' ? `<section class="floatbox p-strip" aria-label="Running and next"><h2>Now</h2>${nowFirst.map((t) => `<button type="button" data-fly="${t.number}" aria-pressed="false" style="--accent: var(${STATE[t.state][1]})"><span>${ic(t.number === 230 ? 'PLAY' : 'ARROW')}#${t.number} · ${t.number === 230 ? 'working' : 'next'}</span><span title="${esc(t.title)}">${esc(t.title)}</span></button>`).join('')}</section>` : ''}
      <div class="keybox"><button type="button" class="floatbox keybtn" data-to="the key">${ic('INFO')}Key</button></div>
      <div class="zoom floatbox" role="group" aria-label="Zoom">${zoomBox()}</div></section>
      <aside class="inspector" aria-label="Brief and ticket"><div class="insp-tabs"><div class="segmented"><button type="button" class="seg is-on">Brief</button><button type="button" class="seg" disabled>Ticket</button></div></div>
      <div class="insp-panel"><div class="brief"><span class="eyebrow"><a href="#" data-to="#217 on GitHub">Map · #217 ↗</a></span><h1>A Wayfinder mobile app</h1><div class="summary"><div class="ring">${M.html.progress}<div class="lbl"><b>${C.done}/27</b><span>done</span></div></div><div class="status-rows">${order.map((k) => `<button type="button" class="srow" style="--accent: var(${STATE[k][1]})">${ic(STATE[k][2])}${STATE[k][3]}<b>${C[k]}</b></button>`).join('')}</div></div>
      <div class="tabs"><button type="button" class="tab is-on">Destination</button><button type="button" class="tab">Notes <span class="badge">3</span></button></div><div class="prose"><p>An Expo (iOS + Android) Wayfinder app, installed through personal builds, that lets you follow your maps, start tickets that T3 Code runs on your desktop, watch those sessions live, get push notifications for needs-you alerts, and view prototype canvases.</p></div></div></div></aside></div></div>
    <div class="toast" id="toast" role="status" hidden></div>`;

  /* ---------- zoom, pan and Fit: the app's own maths (src/ui/app.ts) ---------- */
  const wrap = $('#wrap'), canvas = $('#canvas'), stage = $('#stage');
  let zoom = 1, view = '';
  const origin = () => { const c = getComputedStyle(stage); return { x: parseFloat(c.paddingLeft), y: parseFloat(c.paddingTop) }; };
  const paint = (z) => { zoom = Math.min(1.6, Math.max(0.15, Math.round(z * 100) / 100)); canvas.style.zoom = String(zoom); $('#zoom-reset').textContent = `${Math.round(zoom * 100)}%`; };
  const box = (list) => list.reduce((b, t) => { const p = pos.get(t.number); return { x1: Math.min(b.x1, p.x), y1: Math.min(b.y1, p.y), x2: Math.max(b.x2, p.x + p.width), y2: Math.max(b.y2, p.y + p.height) }; }, { x1: 1e9, y1: 1e9, x2: 0, y2: 0 });
  const top = o === 'D3' ? 90 : 0, foot = 56;
  const centre = (b, z) => { paint(z); const g = origin(), h = wrap.clientHeight - top - foot; wrap.scrollLeft = g.x + ((b.x1 + b.x2) / 2) * zoom - wrap.clientWidth / 2; wrap.scrollTop = g.y + ((b.y1 + b.y2) / 2) * zoom - top - h / 2; };
  const edges = () => {
    if (o !== 'D1') return;
    const g = origin(), lo = (wrap.scrollLeft - g.x) / zoom, hi = lo + wrap.clientWidth / zoom;
    const sides = { left: work.filter((t) => pos.get(t.number).x + 124 < lo), right: work.filter((t) => pos.get(t.number).x + 124 > hi) };
    for (const side of ['left', 'right']) {
      const el = $(`[data-edge="${side}"]`), there = sides[side];
      el.hidden = !there.length;
      const word = `${there.length} more ${there.every((t) => t.state === 'frontier') ? 'next' : 'running or next'}`;
      el.innerHTML = side === 'left' ? `${ic('ARROW')}${word}` : `${word}${ic('ARROW')}`;
      el.onclick = () => { centre(box(there), 1); setView(''); };
    }
  };
  function setView(v) {
    view = v;
    $('#fit')?.setAttribute('aria-pressed', String(v === 'fit'));
    document.querySelectorAll('[data-view]').forEach((b) => { b.classList.toggle('is-on', b.dataset.view === v); b.setAttribute('aria-pressed', String(b.dataset.view === v)); });
    edges();
  }
  const setZoom = (z, at) => {
    const a = at || { x: wrap.clientWidth / 2, y: wrap.clientHeight / 2 }, g = origin(), px = (wrap.scrollLeft + a.x - g.x) / zoom, py = (wrap.scrollTop + a.y - g.y) / zoom;
    paint(z); wrap.scrollLeft = g.x + px * zoom - a.x; wrap.scrollTop = g.y + py * zoom - a.y; setView('');
  };
  const fitZoom = (b) => Math.floor(Math.min(1, (wrap.clientWidth - 48) / (b.x2 - b.x1), (wrap.clientHeight - top - foot - 32) / (b.y2 - b.y1)) * 100) / 100;
  const fit = () => { const b = box(tickets); centre(b, fitZoom(b)); setView('fit'); };
  const home = () => { paint(1); const g = origin(); wrap.scrollTo(g.x, g.y); setView(''); };
  /** The next and running tickets that fit on screen together at 100%: the biggest such group. */
  const group = () => {
    let best = [];
    for (const a of work) {
      const x = pos.get(a.number).x, g = work.filter((t) => pos.get(t.number).x >= x && pos.get(t.number).x + 248 <= x + wrap.clientWidth - 40);
      if (g.length > best.length) best = g;
    }
    return best;
  };
  const atWork = () => {
    if (o === 'D2') { const b = box(work); centre(b, fitZoom(b)); setView('work'); return; }
    centre(box(group()), 1); setView('home');
  };
  const land = () => {
    if (o === 'D3') document.body.classList.add('is-lit');
    if (o === 'D0') home();
    else if (s === 'fit' || o === 'D3') { fit(); if (s === 'jump') $('[data-fly="235"]').click(); }
    else atWork();
  };
  $('#zoom-in').onclick = () => setZoom(zoom * 1.2);
  $('#zoom-out').onclick = () => setZoom(zoom / 1.2);
  $('#zoom-reset').onclick = () => (o === 'D0' ? home() : o === 'D1' ? atWork() : setZoom(1));
  if ($('#fit')) $('#fit').onclick = () => (view === 'fit' && o === 'D1' ? atWork() : fit());
  document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => (b.dataset.view === 'fit' ? fit() : atWork()); });
  document.querySelectorAll('[data-fly]').forEach((b) => {
    b.onclick = () => {
      centre(box([T(Number(b.dataset.fly))]), 1); setView('');
      document.querySelectorAll('[data-fly]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      document.querySelectorAll('.node').forEach((n) => n.classList.toggle('is-selected', n.dataset.number === b.dataset.fly));
    };
  });
  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = wrap.getBoundingClientRect();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { wrap.scrollLeft += e.deltaX; edges(); } else setZoom(zoom * (e.deltaY > 0 ? 0.85 : 1.15), { x: e.clientX - r.left, y: e.clientY - r.top });
  }, { passive: false });
  let drag = null;
  wrap.addEventListener('pointerdown', (e) => { if (!e.target.closest('.node')) { drag = { x: e.clientX, y: e.clientY, l: wrap.scrollLeft, t: wrap.scrollTop }; wrap.setPointerCapture(e.pointerId); wrap.classList.add('is-panning'); } });
  wrap.addEventListener('pointermove', (e) => { if (drag) { wrap.scrollLeft = drag.l - e.clientX + drag.x; wrap.scrollTop = drag.t - e.clientY + drag.y; edges(); } });
  wrap.addEventListener('pointerup', () => { drag = null; wrap.classList.remove('is-panning'); });
  land();
  addEventListener('resize', land);

  /* ---------- E's controls ---------- */
  if (!isE) return;
  const toast = (t) => { const el = $('#toast'); el.textContent = t; el.hidden = false; };
  const flip = () => { const p = $('#batch-list'); p.hidden = !p.hidden; $('#batch').setAttribute('aria-expanded', String(!p.hidden)); };
  $('#batch').onclick = flip;
  $('.handoff-close').onclick = flip;
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (go === 'off') {
      toast('Auto map turned off on #217. Turn it back on from the map name.');
      $('#batch-list').hidden = true;
      $('.p-wait')?.remove();
      $('.c-automark')?.remove();
      document.querySelectorAll('.c-automark-meta').forEach((el) => { el.parentElement.textContent = T(Number(el.closest('.node').dataset.number)).type; });
      if ($('#batch').classList.contains('is-waiting')) { $('#batch').className = 'handoff-trigger batch-trigger is-stopped'; $('#batch').innerHTML = `${ic('ALERT')}<span>Stopped: usage limit</span>`; }
    } else if (go) { q.set('s', go); location.search = q.toString(); }
    if (e.target.closest('[data-dismiss]')) $('.p-wait').remove();
    const seg = e.target.closest('.p-try .seg');
    if (seg) {
      seg.parentElement.querySelectorAll('.seg').forEach((x) => { x.classList.toggle('is-on', x === seg); x.setAttribute('aria-pressed', String(x === seg)); });
      $('.batch-actions .primary').innerHTML = `${ic('CLOCK')}Try again at ${{ '30 min': '1:50', '1 hour': '2:20', '5 hours': '6:20' }[seg.textContent]} PM`;
    }
  });
  if (resumed && o !== 'E3') toast('Auto map resumed on #217.');
  if (o !== 'E1') return;

  const RESUME = (on, note) => `<button type="button" class="st-switch" role="switch" aria-checked="${on}"><span class="st-knob" aria-hidden="true"></span><span>Resume after limits</span></button><p class="c-menu-note">${note}</p>`;
  const menu = () => {
    const pop = document.createElement('div');
    pop.className = 'menu nav-popover p-pop';
    pop.innerHTML = `<ul><li><button type="button" class="menu-item nav-start-next" data-to="Start next">${ic('PLAY')}<span class="grow">Start next…</span></button></li><li class="nav-auto-map">${M.html.menuOn.replace('<button type="button" class="linkish', `<div class="p-sub">${RESUME(true, 'Starts again by itself when the limit resets.')}</div>$&`)}</li></ul><div class="menu-label">Maps in wayfinder-map</div><ul><li><a class="menu-item is-on" href="#" data-to="#217">${M.html.ring}<span class="grow">#217 A Wayfinder mobile app</span></a></li><li><a class="menu-item" href="#" data-to="All maps">${ic('MAP')}<span class="grow">All maps</span></a></li></ul>`;
    $('.main').append(pop);
    const r = $('#map-scope').getBoundingClientRect();
    pop.style.left = `${r.left}px`;
    pop.style.top = `${r.bottom + 8}px`;
    $('#map-scope').setAttribute('aria-expanded', 'true');
  };
  const closeMenu = () => { $('.p-pop')?.remove(); $('#map-scope').setAttribute('aria-expanded', 'false'); };
  if (s === 'on') menu();
  if (s === 'setup') {
    const d = document.createElement('div');
    d.className = 'p-scrim';
    d.innerHTML = `<div class="dialog am-dialog" role="dialog" aria-labelledby="am-title">${M.html.setup
      .replace('It turns itself off on a <b>usage limit</b> until you turn it back on.', 'It stops on a <b>usage limit</b>. Turn on Resume after limits to have it start again by itself.')
      .replace('<div class="st-autoctl">', `<div class="p-switchrow">${RESUME(false, 'Starts again by itself when the limit resets.')}</div><div class="st-autoctl">`)}</div>`;
    document.body.append(d);
    d.addEventListener('click', (e) => { if (e.target.closest('[data-am-close], [data-am-on]')) d.remove(); });
  }
  $('#map-scope').onclick = () => ($('.p-pop') ? closeMenu() : menu());
  document.addEventListener('click', (e) => { const b = e.target.closest('.st-switch'); if (b) toggle(b); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('.p-scrim')?.remove(); closeMenu(); } });
})();
