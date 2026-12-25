/* The phone shell, page A (What's next first) and page C (Better ticket text). Page B is review.js. */
(() => {
  const esc = Kit.esc, q = new URLSearchParams(location.search);
  const o = q.get('o') || 'A1', s = q.get('s') || 'half';
  // mobile/src/auth/Icon.tsx
  const PATHS = {
    back: '<path d="m15 18-6-6 6-6"/>', check: '<path d="M20 6 9 17l-5-5"/>', down: '<path d="m6 9 6 6 6-6"/>', chevron: '<path d="m9 6 6 6-6 6"/>',
    lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>', person: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>', research: '<path d="M9 3h6m-5 0v6L4 19a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2L14 9V3M8 14h8"/>',
    prototype: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11"/>', grilling: '<path d="M21 11a8 8 0 0 1-8 8H7l-4 3V7a4 4 0 0 1 4-4h6a8 8 0 0 1 8 8Z"/>',
    task: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>', external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', close: '<path d="M18 6 6 18M6 6l12 12"/>', alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>', github: '<path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/>',
    // New glyphs the options need, on the same grid.
    mic: '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22"/>', micoff: '<path d="M3 3l18 18M9 9v2.5a3 3 0 0 0 4.5 2.6M15 11V5.5a3 3 0 0 0-5.8-1M5 11.5a7 7 0 0 0 11.3 5.5M19 11.5a7 7 0 0 1-.6 2.8M12 18.5V22"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>', pause: '<path d="M8 5v14M16 5v14"/>', keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5-5 4 4 3-3 4 4"/>', expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
    shield: '<path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z"/>', signal: '<path d="M4 20v-4M10 20v-8M16 20V8M22 20V4"/>',
  };
  const ic = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n]}</svg>`;
  const app = document.getElementById('app');
  const status = '<div class="status" aria-hidden="true"><span>1:20</span><span>' + ic('signal', 's') + '</span></div>';
  const header = (title, back) => `<div class="header"><div class="side"><button type="button" class="back" data-to="${esc(back)}" aria-label="Back to ${esc(back)}"><span>${ic('back')}${esc(back)}</span></button></div><h1>${esc(title)}</h1><div class="side r"><button type="button" class="iconb face" data-to="GitHub" aria-label="Open on GitHub">${ic('external')}</button></div></div>`;
  const tabs = (list, on) => `<div class="tabs3" role="tablist">${list.map((x) => `<button type="button" role="tab" aria-selected="${x === on}"${x === on ? '' : ` data-to="${x}"`}>${x}</button>`).join('')}</div>`;
  window.Phone = { o, s, q, ic, esc, app, status, header };
  if (o[0] === 'B') return;

  const STATES = { done: ['Done', 'check', '--text-muted'], claimed: ['Claimed', 'person', '--state-claimed'], frontier: ['Next up', 'arrow', '--state-frontier'], blocked: ['Blocked', 'lock', '--state-blocked'] };
  const chip = (st, n) => `<span class="chipx" style="--accent:var(${STATES[st][2]})">${ic(STATES[st][1], 's')}${n === undefined ? '' : `${n} `}${STATES[st][0]}</span>`;

  /* ================= A · What's next first ================= */
  if (o[0] === 'A') {
    const tickets = s === 'stuck' ? MAP.stuck : MAP.half;
    const by = (st) => tickets.filter((t) => t.state === st);
    const next = by('frontier'), moving = by('claimed'), waiting = by('blocked'), done = by('done');
    // Steps counted from today: how many open tickets still stand in front of each one.
    const depth = (t) => (t.openBlockers.length ? 1 + Math.max(...t.openBlockers.map((n) => depth(tickets.find((x) => x.number === n)))) : 0);
    const list = (ns) => ns.map((n) => `#${n}`).join(', ');
    const row = (t, tile) => `<button type="button" class="ticket ${tile ? 'tile' : ''} ${t.state}" style="--accent:var(${STATES[t.state][2]})" data-to="#${t.number}">${ic(tile ? t.type : STATES[t.state][1])}<span class="grow"><b>${esc(t.title)}</b><span class="legend"><span>#${t.number}</span>${tile ? chip(t.state) : ''}<span>${t.state === 'blocked' ? `Needs ${list(t.openBlockers)}` : t.assignee ? `@${t.assignee}` : t.type}</span></span></span>${tile ? '' : ic('chevron')}</button>`;
    const tiles = (l) => `<div class="tiles">${l.map((t) => row(t, true)).join('')}</div>`;
    const card = (l) => `<div class="card">${l.map((t) => row(t)).join('')}</div>`;
    const section = (t) => `<h2 class="section">${t}</h2>`;
    const fold = (label, st, l, open) => `<button type="button" class="fold" style="--accent:var(${STATES[st][2]})" aria-expanded="${!!open}">${ic(STATES[st][1], 'm')}<span class="grow">${label}</span><span class="muted">${l.length}</span>${ic('down', 'm turn')}</button><div class="folded"${open ? '' : ' hidden'}>${card(l)}</div>`;
    const steps = (from) => { const g = {}; for (const t of waiting) (g[depth(t)] ??= []).push(t); return Object.entries(g).map(([d, l]) => from(Number(d), l)).join(''); };
    const progress = `<div class="bar" role="progressbar" aria-label="${done.length} of ${tickets.length} tickets done" aria-valuenow="${done.length}" aria-valuemax="${tickets.length}">${['done', 'claimed', 'frontier', 'blocked'].filter((k) => by(k).length).map((k) => `<span style="flex:${by(k).length};background:var(${STATES[k][2]})"></span>`).join('')}</div><div class="legend">${['done', 'claimed', 'frontier', 'blocked'].map((k) => chip(k, by(k).length)).join('')}</div>`;
    const dest = '<p class="dest">An Expo (iOS + Android) Wayfinder app, installed through personal builds, that lets you follow your maps, start tickets that T3 Code runs on your desktop, watch those sessions live, get push notifications for needs-you alerts, and view prototype canvases.</p>';
    // Read from the map: closing #231 is what makes #232 next.
    const calm = `<div class="calm">${ic('clock')}<div><b>Nothing to start right now</b><p class="t2">#232 is next once #231 closes.</p></div></div>`;
    let body = '';
    if (o === 'A0') {
      const layers = [...new Set(tickets.map((t) => t.layer))].sort((a, b) => a - b);
      body = dest + progress + layers.map((l) => section(l === 0 ? 'Can start now or already moving' : `Step ${l + 1} · after step ${l}`) + tiles(tickets.filter((t) => t.layer === l))).join('');
    }
    if (o === 'A1') {
      body = dest + progress + (next.length ? section('Can start now') + tiles(next) : calm)
        + section('Already moving') + tiles(moving)
        + section('Waiting') + card([...waiting].sort((a, b) => depth(a) - depth(b)))
        + fold('Done', 'done', done, s === 'done');
    }
    if (o === 'A2') {
      body = dest + progress + `<div style="margin-top:4px"><div class="step">${section('Finished')}${fold("Done", 'done', done, s === 'done').replace('margin-top', '')}</div>`
        + `<div class="step" style="--dot:var(--state-frontier)">${section(next.length ? 'Now · can start or already moving' : 'Now · already moving')}${next.length ? '' : `<p class="t2" style="margin:0 4px 10px">Nothing to start right now. #232 is next once #231 closes.</p>`}${tiles([...next, ...moving])}</div>`
        + steps((d, l) => `<div class="step">${section(d === 1 ? 'After that' : `Then · step ${d}`)}${tiles(l)}</div>`) + '</div>';
    }
    if (o === 'A3') {
      const t = next[0], rest = next.slice(1);
      body = progress + (t ? `<div class="big" style="--accent:var(--state-frontier)"><div class="legend" style="margin:0">${ic(t.type, 'm')}<span>#${t.number}</span>${chip('frontier')}</div><h2>${esc(t.title)}</h2><p class="t2">Open, unblocked and unclaimed: ready to start.</p><button type="button" class="btn" style="width:100%;margin-top:16px" data-to="#${t.number}">Open #${t.number}</button></div>` : calm)
        + (moving.length ? section('Already moving') + card(moving) : '')
        + (rest.length ? fold('More you can start', 'frontier', rest, false) : '')
        + fold('Waiting', 'blocked', waiting, false) + fold('Done', 'done', done, s === 'done');
    }
    app.innerHTML = `${status}${header('A Wayfinder mobile app', 'Maps')}${tabs(['Path', 'Tickets', 'Brief'], 'Path')}<div class="scroll" tabindex="-1">${body}</div>`;
    if (s === 'done') { const f = [...app.querySelectorAll('.fold')].find((x) => x.getAttribute('aria-expanded') === 'true'); const sc = app.querySelector('.scroll'); sc.scrollTop = f.offsetTop - sc.offsetTop - 60; }
    app.addEventListener('click', (e) => { const f = e.target.closest('.fold'); if (!f) return; const open = f.getAttribute('aria-expanded') !== 'true'; f.setAttribute('aria-expanded', String(open)); f.nextElementSibling.hidden = !open; });
    return;
  }

  /* ================= C · Better ticket text ================= */
  // The tables in docs/research/mobile-canvas-rendering.md, which answers #221.
  const WIDE = [['Canvas', 'Engine', 'Errors', 'Page width', 'Board fit', 'Frames with content'],
    ['#223', 'Desktop WebKit (iOS profile)', 'none', '396 (390)', '26%', '16 / 16 loaded, painted as cropped corners'],
    ['#223', 'Desktop Chromium (Android profile)', 'none', '412 (412)', '28%', '16 / 16'],
    ['#207', 'Desktop WebKit (iOS profile)', 'none', '540 (390)', '28%', 'all loaded, painted as cropped corners'],
    ['#223', 'Android System WebView 124', 'none', '412 (412)', '28%', '16 / 16 loaded, but over-zoomed'],
    ['#223', 'iOS 26.4 WKWebView', 'none seen', '402 (402)', '27%', 'screenshots show frames drawn']];
  const NARROW = [['Mode', 'Works on a phone'], ['Board', 'No, thumbnails break'], ['Present', 'Yes, one option at a time']];
  const IMGS = [['223-android-present.jpg', '#223 sign-in presented on Android'], ['207-ios-present.jpg', '#207 desktop page cut off at 390 px']];
  const table = (rows, cls) => `<div class="tbl ${cls}"><div class="hscroll" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table><thead><tr>${rows[0].map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  const raw = (rows) => [rows[0], rows[0].map(() => '---'), ...rows.slice(1)].map((r) => `<p class="raw">| ${r.join(' | ')} |</p>`).join('');
  const fail = (small) => `<div class="fail"><b>${ic('image', 'm')}Can’t load this image</b><p class="fine" style="margin-top:4px">${IMGS[1][1]}</p><div class="row"><button type="button" class="link" data-retry>Try again</button><button type="button" class="link" data-to="GitHub">${small ? 'GitHub' : 'Open on GitHub'}</button></div></div>`;
  const broken = s === 'fail';
  let images = '', wide = '', narrow = '';
  if (o === 'C0') { wide = raw(WIDE); narrow = raw(NARROW); images = IMGS.map(([f, a]) => `<p class="raw">!<span style="color:var(--accent-text)">${a}</span></p>`).join(''); }
  if (o === 'C1') {
    wide = table(WIDE, 'pin more'); narrow = table(NARROW, 'narrow');
    images = IMGS.map(([f, a], i) => (broken && i ? fail() : `<button type="button" class="shot" data-img="${i}" aria-label="Enlarge: ${esc(a)}"><img src="../assets/${f}" alt=""><span class="cap"><span class="grow">${a}</span>${ic('expand', 's')}</span></button>`)).join('');
  }
  if (o === 'C2') {
    const cards = (rows, head) => `<div class="rows">${rows.slice(1).map((r) => `<div><h4>${r.slice(0, head).join(' · ')}</h4><dl>${r.slice(head).map((c, i) => `<dt>${rows[0][i + head]}</dt><dd>${c}</dd>`).join('')}</dl></div>`).join('')}</div>`;
    wide = cards(WIDE, 2); narrow = table(NARROW, 'narrow');
    images = IMGS.map(([f, a], i) => (broken && i
      ? `<button type="button" class="thumb" data-retry aria-label="Try again: ${esc(a)}"><span class="gone">${ic('image')}</span><span class="cap"><span class="grow">Can’t load this image<br><span class="muted">${a}</span></span><span style="color:var(--accent-text)">Try again</span></span></button>`
      : `<button type="button" class="thumb" data-img="${i}" aria-label="Enlarge: ${esc(a)}"><img src="../assets/${f}" alt=""><span class="cap"><span class="grow">${a}</span>${ic('expand', 's')}</span></button>`)).join('');
  }
  if (o === 'C3') {
    wide = `<div class="peek"><div class="crop" aria-hidden="true">${table(WIDE, '').replace('class="tbl "', 'class=""').replace('tabindex="0" role="region"', '')}</div><button type="button" data-table>${ic('table', 'm')}<span class="grow">Open table</span><span class="fine">5 rows · 6 columns</span>${ic('expand', 's')}</button></div>`;
    narrow = table(NARROW, 'narrow');
    images = `<div class="pair">${IMGS.map(([f, a], i) => (broken && i ? fail(true) : `<button type="button" class="shot" data-img="${i}" aria-label="Enlarge: ${esc(a)}"><img src="../assets/${f}" alt=""><span class="cap">${a}</span></button>`)).join('')}</div>`;
  }
  const part1 = `<h3>What works</h3><p>Prototype canvases render in a phone WebView only in <strong>Present</strong>.</p>${narrow}<h3>Every engine tried</h3>${wide}`;
  const part2 = `<h3>What it looks like</h3><p>One option presented, on each phone.</p>${images}`;
  app.innerHTML = `${status}${header('#221', 'Map')}<div class="scroll" tabindex="-1">
    <div class="legend" style="margin-top:12px">${ic('research', 'm')}<span style="font-size:13px">#221 · research</span>${chip('done')}</div><h2 class="title">Can prototype canvases render on a phone?</h2>
    <div style="margin:0 -16px">${tabs(['Overview', 'Links 1', 'Activity 1'], 'Overview')}</div><div class="banner3" style="--accent:var(--text-muted)">${ic('check')}<p>This ticket is closed.</p></div>
    <div class="md">${part1}<div id="pics">${part2}</div></div></div>`;
  const sc = app.querySelector('.scroll');
  if (['images', 'fail', 'open', 'zoom'].includes(s)) sc.scrollTop = app.querySelector('#pics').offsetTop - sc.offsetTop - 8;
  else if (s !== 'top') sc.scrollTop = app.querySelector('.md').offsetTop - sc.offsetTop;
  if (o === 'C1' && s === 'slid') app.querySelector('.pin .hscroll').scrollLeft = 260;
  app.querySelectorAll('.pin .hscroll').forEach((h) => { const f = () => h.parentElement.classList.toggle('more', h.scrollLeft + h.clientWidth < h.scrollWidth - 2); h.addEventListener('scroll', f); f(); });

  let from = null;
  const close = () => { app.querySelector('.viewer')?.remove(); from?.focus(); };
  const open = (html, cls = '') => { const v = document.createElement('div'); v.className = `viewer ${cls}`; v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.innerHTML = html; app.append(v); if (from) v.querySelector("[data-close]").focus({ preventScroll: true }); return v; };
  const showImage = (i) => {
    const v = open(`<header><button type="button" class="iconb" data-close aria-label="Close">${ic('close')}</button><p>${i + 1} of ${IMGS.length}</p><button type="button" class="iconb" data-to="the image on GitHub" aria-label="Open on GitHub">${ic('external')}</button></header><div class="pane"><img src="../assets/${IMGS[i][0]}" alt="${esc(IMGS[i][1])}"></div><footer>${IMGS[i][1]}</footer>`);
    v.setAttribute('aria-label', IMGS[i][1]);
    v.querySelector('img').onclick = () => v.querySelector('.pane').classList.toggle('zoomed');
    return v;
  };
  const showTable = () => { const v = open(`<header><button type="button" class="iconb" data-close aria-label="Close">${ic('close')}</button><p>Every engine tried</p><span class="iconb"></span></header><div class="pane">${table(WIDE, 'pin').replace('class="hscroll"', 'class=""')}</div><footer>5 rows · 6 columns</footer>`, 'is-table md'); v.style.padding = 0; v.setAttribute('aria-label', 'Table'); };
  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-img],[data-table],[data-close],[data-retry]');
    if (!b) return;
    if (b.dataset.img !== undefined) { from = b; showImage(Number(b.dataset.img)); }
    if (b.dataset.table !== undefined) { from = b; showTable(); }
    if (b.dataset.close !== undefined) close();
    if (b.dataset.retry !== undefined) Kit.toast('Would load the image again');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  if (s === 'open') showImage(1);
  if (s === 'zoom') showImage(1).querySelector('.pane').classList.add('zoomed');
  if (s === 'table') showTable();
})();
