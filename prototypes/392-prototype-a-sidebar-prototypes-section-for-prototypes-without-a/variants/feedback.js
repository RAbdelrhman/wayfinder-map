/*
  #392 page 2: where canvas notes go for a standalone prototype, in the shipped canvas viewer.
  Markup copies src/ui/canvasViewer.ts and src/ui/canvasFeedback.ts (vw-bar, cf-toolrow, cf-panel,
  cf-gh, cf-bar, cf-chip) and uses src/ui/styles.css as shipped. Only p392-* pieces are new.

  ?d=F1|F2            F1: the words follow the destination · F2: the destination is always on show
  ?dest=gh|t3         gh: a connected GitHub issue · t3: no issue, notes go to the T3 Code thread only
  ?step=before|after  before: reviewing the notes · after: posted or sent
*/
(() => {
  const { icon, esc, poster, protoOf, short } = P392;
  Object.assign(Kit.icons, {
    pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    note: '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.5-5.6A8.5 8.5 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>',
    fbpanel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    send: '<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>',
    left: '<path d="m15 6-6 6 6 6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    full: '<path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5"/>',
    pane: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M13 4v16"/>',
    float: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11.5" y="11.5" width="6.5" height="5.5" rx="1"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    play: '<path d="M7 4v16l13-8z"/>',
  });

  const q = new URLSearchParams(location.search);
  const D = q.get('d') === 'F2' ? 'F2' : 'F1';
  const NAMES = { F1: 'The words follow the destination', F2: 'Destination always on show' };
  const initial = () => ({
    dest: q.get('dest') === 't3' ? 't3' : 'gh',
    step: q.get('step') === 'after' ? 'after' : 'before',
    panel: 'review', // review | list
    posting: false,
    bar: true,
    panelOpen: true,
  });
  let S = initial();
  const root = document.getElementById('root');
  const live = document.getElementById('live');
  const say = (t) => (live.textContent = t);

  const P = () => protoOf(S.dest === 'gh' ? 'p1' : 'p3');
  const gh = () => S.dest === 'gh';
  const after = () => S.step === 'after';
  const ticket = () => `#${P().issue}`;
  const thread = () => `T3 Code · ${P().title}`;
  const NOTES = [
    { kind: 'plain', scope: 'Whole page', title: 'Note', note: 'B reads better than A overall.' },
    { kind: 'pin', scope: 'B · Inspector', title: 'Pin 1', near: 'Assignee row', note: 'Too much space under the assignee.', x: 0.42, y: 0.36 },
  ];
  const T3_NEXT = 'Return to your T3 Code thread to continue.';
  const viewLink = (label = 'View comment') => `<a class="ghost cf-sm" href="#" data-k="view" data-to="the comment on GitHub issue ${ticket()}">${icon('external')}${label}</a>`;
  const openT3 = (cls = 'primary cf-sm') => `<button type="button" class="${cls}" data-k="open-t3" data-to="the ${esc(thread())} thread">${icon('play')}Open T3 Code thread</button>`;

  // ---------- prototype-only strip ----------
  function strip() {
    const seg = (key, v, l) => `<button type="button" class="seg${S[key] === v ? ' is-on' : ''}" aria-pressed="${S[key] === v}" data-k="${key}-${v}" data-set="${key}" data-v="${v}">${l}</button>`;
    return `<div class="p392-proto" role="region" aria-label="Prototype controls"><b>Prototype ${D}</b><span>${NAMES[D]} · nothing is posted</span><span class="grow"></span>
      <span class="p392-proto-k" id="p-dest-l">Prototype</span><div class="segmented" role="group" aria-labelledby="p-dest-l">${seg('dest', 'gh', 'Has issue #418')}${seg('dest', 't3', 'No issue')}</div>
      <span class="p392-proto-k" id="p-step-l">Step</span><div class="segmented" role="group" aria-labelledby="p-step-l">${seg('step', 'before', 'Before posting')}${seg('step', 'after', 'After posting')}</div>
      <button type="button" data-k="reset" data-act="reset">Reset</button></div>`;
  }

  // ---------- the viewer's toolbar ----------
  function chip() {
    if (S.posting) return '';
    if (D === 'F1') {
      if (!after()) return '';
      return gh() ? `<span class="cf-chip is-ok">${icon('check')}Posted to GitHub · ${ticket()}</span>` : `<span class="cf-chip is-ok">${icon('check')}Sent to T3 Code</span>`;
    }
    if (after()) return gh() ? `<span class="cf-chip is-ok">${icon('check')}Posted to GitHub · ${ticket()}</span>` : `<span class="cf-chip is-ok">${icon('check')}Sent to T3 Code · not on GitHub</span>`;
    return gh() ? `<span class="cf-chip p392-to">${icon('issue')}Notes go to GitHub · ${ticket()}</span>` : `<span class="cf-chip p392-to is-t3">${icon('bolt')}Notes go to T3 Code only</span>`;
  }
  function toolbar() {
    const p = P();
    const close = `<button type="button" class="ghost vw-close" data-k="close" data-to="the Prototypes section (closes the canvas)" aria-label="Close the canvas">${icon('close')}<span class="vw-lbl">Close</span><kbd>Esc</kbd></button>`;
    const title = `<span class="vw-title" id="vw-title">${icon('beaker')}<span class="vw-title-t">${esc(p.title)}</span></span>`;
    const opts = `<div class="segmented vw-options" role="group" aria-label="Show the board, or open one option full size"><button type="button" class="seg" aria-pressed="false" data-k="o-board" data-to="the board">Board</button><button type="button" class="seg" aria-pressed="false" data-k="o-a" data-to="option A">A</button><button type="button" class="seg is-on" aria-pressed="true" data-k="o-b">B</button></div><span class="vw-optname">Inspector</span>`;
    const toggle = `<button type="button" class="ghost cf-toggle${S.panelOpen ? ' is-on' : ''}" data-k="panel" data-act="panel" aria-pressed="${S.panelOpen}" aria-controls="vw-feedback" aria-keyshortcuts="F" title="Feedback panel (F)">${icon('fbpanel')}<span class="vw-lbl">Feedback</span><span class="badge cf-badge">${NOTES.length}</span><kbd>F</kbd></button>`;
    const branch = `<a class="iconbtn" href="#" data-k="branch" data-to="the branch on GitHub" aria-label="Open the branch on GitHub">${icon('external')}</a>`;
    const sizes = `<div class="segmented vw-sizes" role="group" aria-label="Canvas size">${['full', 'pane', 'float'].map((s) => `<button type="button" class="seg${s === 'full' ? ' is-on' : ''}" aria-pressed="${s === 'full'}" data-k="sz-${s}" data-to="the ${s} size" aria-label="${{ full: 'Full window', pane: 'Side pane', float: 'Floating window' }[s]}">${icon(s)}</button>`).join('')}</div>`;
    const tools = [['Pin', 'pin', 'P'], ['Select element', 'cursor', 'E'], ['Color picker', 'drop', 'C'], ['Note', 'note', 'N']]
      .map(([name, ic, key], i) => `<button type="button" class="seg" aria-label="${name}" aria-keyshortcuts="${key}"${i < 3 ? ' aria-pressed="false"' : ''} title="${name} (${key})" data-k="tool-${ic}" data-to="the ${name} tool">${icon(ic)}<span class="vw-lbl">${name}</span><kbd>${key}</kbd></button>`).join('');
    return `<div class="vw-bar is-a">${close}${title}<span class="vw-sep"></span>${opts}<span class="topbar-spacer"></span>${chip()}${toggle}<span class="vw-sep"></span>${branch}${sizes}</div>
      <div class="cf-toolrow" role="toolbar" aria-label="Annotate"><div class="segmented cf-toolgroup" role="group" aria-label="Feedback tools">${tools}</div></div>`;
  }

  // ---------- F1: the bar over the canvas after posting (as shipped for #314 E) ----------
  function bar() {
    if (D !== 'F1' || !after() || !S.bar) return '';
    const close = `<button type="button" class="iconbtn" data-k="bar-close" data-act="bar-close" aria-label="Dismiss the posted message">${icon('close')}</button>`;
    const shell = (head, text, row) => `<div class="cf-bar" role="status" aria-labelledby="cf-bar-h"><span class="cf-ok">${icon('check')}</span><div class="cf-bar-t"><b id="cf-bar-h" tabindex="-1">${head}</b>${text}</div><div class="cf-bar-row">${row}</div>${close}</div>`;
    if (gh())
      return shell(`Posted to GitHub · ${ticket()}`, `<span>${T3_NEXT} Send the link so the agent picks up these notes.</span><span class="cf-msg">Sends: “Canvas notes are posted on ${ticket()}: https://github.com/RAbdelrhman/wayfinder-map/issues/418#issuecomment-…”</span>`, `${viewLink()}<button type="button" class="primary cf-sm" data-k="send-link" data-to="the T3 Code thread with the link">${icon('send')}Send to T3 Code</button>`);
    return shell('Sent to T3 Code · not on GitHub', `<span>Your T3 Code thread for “${esc(P().title)}” has these ${NOTES.length} notes, and the agent is reading them. This prototype has no GitHub issue, so nothing was posted there.</span>`, openT3());
  }

  function canvas() {
    const done = after() ? ' is-posted' : '';
    const pin = NOTES[1];
    return `<div class="vw-canvas p392-canvas">${bar()}<div class="p392-art">${poster(P(), 'is-art')}<div class="cf-layer"><button type="button" class="cf-pin${done}" style="left:${pin.x * 100}%;top:${pin.y * 100}%" data-k="pin" aria-label="1. ${pin.title}: ${esc(pin.note)}"><span>1</span></button></div></div></div>`;
  }

  // ---------- the panel ----------
  const closeBtn = `<button type="button" class="iconbtn" data-k="panel-close" data-act="panel" aria-label="Close the feedback panel (F)" title="Close (F)">${icon('close')}</button>`;
  function card(sent) {
    const p = P();
    const head = gh()
      ? `<span>${sent ? 'Posted' : 'Comment'} on <b>${esc(p.title)}</b> · ${ticket()}</span>${sent && D === 'F1' ? viewLink('Open') : ''}`
      : `<span>${sent ? 'Sent' : 'Message'} to <b>${esc(thread())}</b></span>${sent && D === 'F1' ? openT3('ghost cf-sm') : ''}`;
    const lines = NOTES.map((m) => `<li><b>${esc(m.scope)}</b>${m.near ? `, element “${esc(m.near)}”` : ''}: ${esc(m.note)}</li>`).join('');
    const branch = gh() ? `prototype/418-onboarding-checklist…` : 'prototype/compact-ticket-inspector';
    return `<article class="cf-gh" aria-label="${gh() ? 'Comment on GitHub' : 'Message to T3 Code'}">
      <header class="cf-gh-head">${head}</header>
      <div class="cf-gh-tabs segmented" role="group" aria-label="Preview"><button type="button" class="seg is-on" aria-pressed="true" data-k="pv">Preview</button><button type="button" class="seg" aria-pressed="false" data-k="md" data-to="the Markdown view">Markdown</button></div>
      <div class="cf-gh-body"><h4>Canvas notes from Wayfinder</h4><p><code>${branch}</code> · page <b>Directions</b></p><ol>${lines}</ol></div></article>`;
  }

  /** F2: the destination, stated before anything is written and kept after. */
  function where() {
    if (D !== 'F2') return '';
    const p = P();
    if (gh())
      return `<section class="p392-where" aria-label="Where these notes go"><span class="p392-where-ic">${icon(after() ? 'check' : 'issue')}</span><div class="p392-where-t"><span class="p392-k">${after() ? 'Posted' : 'Notes go to'}</span><b>GitHub issue ${ticket()}</b><span>${after() ? `A comment on “${esc(p.title)}”, just now.` : `As a comment on “${esc(p.title)}”. Anyone who can see the issue can read them.`}</span>${after() ? `<div class="cf-bar-row">${viewLink('View comment')}</div>` : ''}</div></section>`;
    return `<section class="p392-where is-t3" aria-label="Where these notes go"><span class="p392-where-ic">${icon(after() ? 'check' : 'bolt')}</span><div class="p392-where-t"><span class="p392-k">${after() ? 'Sent' : 'Notes go to'}</span><b>Your T3 Code thread only</b><span>${after() ? `The thread for “${esc(p.title)}” has them, just now.` : `The thread for “${esc(p.title)}”.`} This prototype has no GitHub issue, so nothing is posted to GitHub.</span>${after() ? `<div class="cf-bar-row">${openT3('ghost cf-sm')}</div>` : ''}</div></section>`;
  }

  function listPanel() {
    const row = (m, i) => `<div class="cf-row"><span class="cf-mk ${m.kind === 'pin' ? 'is-pin' : 'is-plain'}" aria-hidden="true">${m.kind === 'pin' ? i : icon('note')}</span><div class="cf-row-main"><span class="cf-row-kind">${m.title}${m.near ? ` · “${esc(m.near)}”` : ''}</span><textarea class="input" rows="2" aria-label="Note for ${m.title}" data-k="note-${i}">${esc(m.note)}</textarea></div><button type="button" class="iconbtn" aria-label="Delete ${m.title}" data-k="del-${i}" data-to="delete this note">${icon('trash')}</button></div>`;
    const forWhom = gh() ? `Notes for ${ticket()}` : D === 'F1' ? 'Notes for T3 Code' : '';
    return `<header class="cf-panel-head"><h2>Feedback</h2><span class="badge">${NOTES.length}</span><span class="topbar-spacer"></span>${forWhom ? `<span class="cf-muted">${forWhom}</span>` : ''}${closeBtn}</header>
      <div class="cf-panel-body">${where()}<section class="cf-group"><h3>Whole page</h3>${row(NOTES[0], 0)}</section><section class="cf-group"><h3>B · Inspector <span class="cf-tag">Showing</span></h3>${row(NOTES[1], 1)}</section></div>
      <footer class="cf-panel-foot"><span class="cf-muted">${NOTES.length} notes</span><span class="topbar-spacer"></span><button type="button" class="primary" data-k="review" data-act="review">Review</button></footer>`;
  }

  function reviewPanel() {
    const busy = S.posting;
    const label = gh()
      ? busy ? '<span class="p392-spin" aria-hidden="true"></span>Posting to GitHub…' : `${icon('send')}Post to GitHub · ${ticket()}`
      : busy ? '<span class="p392-spin" aria-hidden="true"></span>Sending to T3 Code…' : `${icon('bolt')}Send to T3 Code`;
    const lead = D === 'F2'
      ? `<p class="cf-muted">Exactly what ${gh() ? 'is posted' : 'is sent'}. Your marks stay on the canvas while you read.</p>`
      : gh()
        ? `<p class="cf-muted">Exactly what goes to GitHub, as a comment on ${ticket()}. It does not go to your T3 Code thread. Your marks stay on the canvas while you read.</p>`
        : `<p class="cf-muted">Exactly what goes to your T3 Code thread for this prototype. It has no GitHub issue, so nothing is posted to GitHub. Your marks stay on the canvas while you read.</p>`;
    return `<header class="cf-panel-head"><button type="button" class="iconbtn" data-k="back" data-act="edit" aria-label="Back to edit">${icon('left')}</button><h2>${gh() ? 'Review before posting' : 'Review before sending'}</h2><span class="topbar-spacer"></span>${closeBtn}</header>
      <div class="cf-panel-body">${where()}${lead}${card(false)}</div>
      <footer class="cf-panel-foot"><button type="button" class="ghost" data-k="edit" data-act="edit">Edit</button><span class="topbar-spacer"></span><button type="button" class="primary" data-k="post" data-act="post"${busy ? ' disabled aria-busy="true"' : ''}>${label}</button></footer>`;
  }

  function donePanel() {
    if (D === 'F2')
      return `<header class="cf-panel-head"><span class="cf-ok">${icon('check')}</span><h2 id="p392-h" tabindex="-1">${gh() ? `Posted to GitHub · ${ticket()}` : 'Sent to T3 Code'}</h2><span class="topbar-spacer"></span>${closeBtn}</header>
        <div class="cf-panel-body">${where()}${gh() ? `<div class="p392-next"><b>Next: tell the agent</b><span>${T3_NEXT} The thread does not get these notes by itself.</span><div class="cf-bar-row"><button type="button" class="primary cf-sm" data-k="send-link" data-to="the T3 Code thread with the link">${icon('send')}Send to T3 Code</button></div></div>` : ''}${card(true)}</div>
        <footer class="cf-panel-foot"><span class="topbar-spacer"></span><button type="button" class="ghost" data-k="fresh" data-act="fresh">Start new feedback</button></footer>`;
    return `<header class="cf-panel-head"><span class="cf-ok">${icon('check')}</span><h2 id="p392-h" tabindex="-1">${gh() ? `Posted to GitHub · ${ticket()}` : 'Sent to T3 Code · not on GitHub'}</h2><span class="topbar-spacer"></span>${closeBtn}</header>
      <div class="cf-panel-body"><p class="cf-muted">${gh() ? T3_NEXT : 'The agent in that thread is reading them. Nothing was posted to GitHub: this prototype has no issue.'}</p>${card(true)}</div>
      <footer class="cf-panel-foot"><span class="topbar-spacer"></span><button type="button" class="ghost" data-k="fresh" data-act="fresh">Start new feedback</button></footer>`;
  }

  function panel() {
    if (after()) return donePanel();
    return S.panel === 'list' ? listPanel() : reviewPanel();
  }

  function paint(focusKey) {
    // Trusted prototype markup: fixtures are fixed, query values are allowlisted, text passes Kit.esc.
    // nosemgrep: javascript.browser.security.insecure-document-method, javascript.browser.security.insecure-innerhtml
    root.innerHTML = `${strip()}<div class="p392-host"><section class="vw is-a p392-vw" role="dialog" aria-modal="true" aria-labelledby="vw-title"><div id="vw-toolbar">${toolbar()}</div><div class="vw-stage${S.panelOpen ? ' has-feedback' : ''}">${canvas()}${S.panelOpen ? `<aside class="cf-panel" id="vw-feedback" aria-label="Feedback">${panel()}</aside>` : ''}</div></section></div>`;
    if (focusKey) (root.querySelector(`[data-k="${focusKey}"]`) ?? root.querySelector(focusKey))?.focus();
  }

  root.addEventListener('click', (event) => {
    const t = event.target;
    const set = t.closest('[data-set]');
    if (set) {
      S[set.dataset.set] = set.dataset.v;
      S.posting = false;
      S.bar = true;
      S.panelOpen = true;
      S.panel = 'review';
      paint(set.dataset.k);
      return;
    }
    const act = t.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'reset') { S = initial(); paint('reset'); say('Demo reset'); }
    if (act === 'panel') { S.panelOpen = !S.panelOpen; paint('panel'); }
    if (act === 'bar-close') { S.bar = false; paint('panel'); }
    if (act === 'edit') { S.panel = 'list'; paint('review'); }
    if (act === 'review') { S.panel = 'review'; paint('post'); }
    if (act === 'fresh') { S.step = 'before'; S.panel = 'list'; S.bar = true; paint('review'); say('New feedback'); }
    if (act === 'post') {
      S.posting = true;
      paint('post');
      say(gh() ? `Posting to GitHub, ${ticket()}…` : 'Sending to T3 Code…');
      setTimeout(() => {
        S.posting = false;
        S.step = 'after';
        S.bar = true;
        paint(D === 'F1' ? '#cf-bar-h' : '#p392-h');
        say(gh() ? `Posted to GitHub, ${ticket()}. ${T3_NEXT}` : 'Sent to your T3 Code thread. Nothing was posted to GitHub.');
      }, 900);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'f' && !e.target.closest('textarea, input, select') && !e.ctrlKey && !e.metaKey) { S.panelOpen = !S.panelOpen; paint('panel'); }
  });
  paint();
})();
