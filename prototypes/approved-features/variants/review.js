/* Page B · One canvas review, with voice. The canvas under review is #366's; its four notes are in map-data.js. */
(() => {
  const { o, s, ic, esc, app, status } = window.Phone;
  if (o[0] !== 'B') return;
  const OPTS = [
    { page: 'Overview', id: 'R1', name: 'Reply bar', img: 'r1', say: 'I like R1 because you can see the activity and previous messages while typing.' },
    { page: 'Overview', id: 'R2', name: 'Reply page', img: 'r2', say: 'Too many screens before I can send.' },
    { page: 'R1 · Reply bar', id: 'R1-failed', name: 'Not sent', img: 'r1-failed', say: 'Say in plain words why it did not send.' },
  ];
  const all = MAP.notes.map((n) => ({ opt: OPTS.findIndex((x) => x.id === n.option), text: n.note, el: n.element }));
  // Frames start with some notes taken, so each state looks as it would mid-review.
  const full = ['review', 'confirm', 'posted', 'check'].includes(s);
  const st = {
    view: s, opt: s === 'element' || (o === 'B2' && s !== 'listen2') ? 0 : 1, el: s === 'element' ? 'Send' : null,
    talked: s === 'check',
    notes: s === 'check' ? all.filter((n) => !n.el && n.opt < 2) : full ? all : o === 'B2' ? [] : s === 'element' ? all.slice(0, 1) : all.slice(0, 2),
    draft: s === 'edit' ? OPTS[1].say : '', edit: null, asked: s !== 'ask' && s !== 'os', posted: s === 'posted', heard: s === 'listen2' ? [OPTS[0].say, ''] : [],
  };
  let timer = 0, words = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pic = (x, cls = '') => ['light', 'dark'].map((t) => `<img class="${t}-only ${cls}" src="../assets/${x.img}-${t}.webp" alt="">`).join('');
  const filled = () => st.notes.filter((n) => n.text.trim());
  const count = (i) => st.notes.filter((n) => n.opt === i).length;
  const plural = (n) => `${n} ${n === 1 ? 'note' : 'notes'}`;
  const level = `<span class="level" aria-hidden="true">${[40, 75, 55, 95, 60, 85, 45, 70, 100, 50, 80, 35, 65, 90, 45, 70].map((h, i) => `<span style="--h:${h};--d:${i}"></span>`).join('')}</span>`;
  const mic = (act = 'talk', label = 'Talk', cls = '') => `<button type="button" class="mic ${cls}" data-a="${act}" aria-label="${label}">${ic(act === 'stop' ? 'stop' : cls.includes('off') ? 'micoff' : 'mic')}</button>`;
  const cur = () => OPTS[st.opt];
  // What the phone has heard so far; the last words are still a guess, so they are lighter.
  const live = (text) => {
    const w = text.split(' '), n = words ?? Math.ceil(w.length * 0.7), shown = w.slice(0, n);
    return shown.length ? `${esc(shown.slice(0, -2).join(' '))} <i>${esc(shown.slice(-2).join(' '))}</i>` : '<i>Go ahead, I’m listening…</i>';
  };

  const target = (extra = '') => `<div class="target"><span>Note on</span><b>${st.el ? `${st.el}, in ${cur().id}` : `${cur().id} · ${cur().name}`}</b>${extra}</div>`;
  const silentMsg = `<div class="msg" role="status">${ic('micoff')}<p><b>Didn’t catch that</b>No note was saved.</p></div>`;
  const deniedMsg = `<div class="msg" role="status">${ic('micoff')}<p><b>The microphone is off for Wayfinder</b>You can still type. To talk, turn it on in your phone’s settings.</p></div>`;
  const editor = (rows = 3) => `<textarea class="field" id="draft" rows="${rows}" aria-label="Note" placeholder="Type a note…">${esc(st.draft)}</textarea>`;
  const saveRow = `<div class="row" style="margin-top:10px">${mic('more', 'Say more', 'sm')}<button type="button" class="btn quiet" data-a="cancel">Discard</button><button type="button" class="btn" data-a="save">Save note</button></div>`;

  /* ---------- docks ---------- */
  function dock() {
    const v = st.view;
    if (o === 'B1') {
      if (v === 'listen') return `<div class="target"><span class="rec"></span><b>Listening</b><span>· ${st.el ? `${st.el}, in ${cur().id}` : `${cur().id} · ${cur().name}`}</span></div><div class="live" aria-live="polite">${live(cur().say)}</div><div class="row">${level}<button type="button" class="link" data-a="cancel">Cancel</button>${mic('stop', 'Stop and check the text')}</div>`;
      if (v === 'edit') return `${target()}${editor()}${saveRow}`;
      if (v === 'silent') return `${silentMsg}<div class="row"><button type="button" class="btn quiet" data-a="type">Type instead</button><button type="button" class="btn" data-a="talk">${ic('mic')}Try again</button></div>`;
      if (v === 'denied') return `${deniedMsg}<div class="row"><button type="button" class="btn quiet" data-to="your phone’s settings for Wayfinder">Open settings</button><button type="button" class="btn" data-a="type">${ic('keyboard')}Type a note</button></div>`;
      return `${target(st.el ? '<button type="button" data-a="whole">Whole option</button>' : '<button type="button" data-a="pick">Pick an element</button>')}<div class="row" style="margin-top:6px"><button type="button" class="field muted" data-a="type">Type a note…</button>${mic('talk', 'Talk')}</div>`;
    }
    if (o === 'B2') {
      if (v === 'listen' || v === 'listen2') return `<div class="target"><span class="rec"></span><b>Listening</b><span>· notes go to ${cur().id} · ${cur().name}</span></div>${st.heard.filter((x, i) => x && i !== st.opt).length ? `<p class="fine">${st.heard.map((x, i) => (x && i !== st.opt ? `${OPTS[i].id}: ${esc(x)}` : '')).filter(Boolean).join('<br>')}</p>` : ''}<div class="live" aria-live="polite">${live(cur().say)}</div><div class="row">${level}<button type="button" class="link" data-a="cancel">Cancel</button><button type="button" class="btn" style="flex:none" data-a="done">${ic('stop')}Done</button></div>`;
      if (v === 'silent') return `${silentMsg}<div class="row"><button type="button" class="btn quiet" data-a="check">Type instead</button><button type="button" class="btn" data-a="talk">${ic('mic')}Try again</button></div>`;
      if (v === 'denied') return `${deniedMsg}<div class="row"><button type="button" class="btn quiet" data-to="your phone’s settings for Wayfinder">Open settings</button><button type="button" class="btn" data-a="check">${ic('keyboard')}Type notes</button></div>`;
      return `<button type="button" class="btn" style="width:100%;min-height:60px;font-size:17px" data-a="talk">${ic('mic')}Talk through this canvas</button><div class="row" style="margin-top:8px"><p class="fine grow">Switch options while you talk. Each note goes to the one on screen.</p><button type="button" class="link" data-a="check">Type instead</button></div>`;
    }
    return `<button type="button" class="btn" style="width:100%" data-a="list">${ic('mic')}Review this canvas${st.notes.length ? ` · ${plural(st.notes.length)}` : ''}</button>`;
  }

  const hit = () => (st.el ? '<button type="button" class="hit" style="left:50.5%;top:75.4%;width:40%;height:5.6%" aria-label="Send, selected"></button>' : '');
  function viewer() {
    const x = cur(), here = OPTS.filter((y) => y.page === x.page);
    return `${status}<div class="vhead"><button type="button" class="plain" data-to="#366">‹ #366</button><button type="button" class="mid plain" style="display:block" data-a="page" aria-label="Canvas pages"><b>${x.page} ▾</b><span>Typed replies with confirmation from the phone</span></button><button type="button" class="plain" aria-label="More" data-to="More">···</button></div>
      <div class="stagex"><div class="shotbox" role="img" aria-label="${x.id} · ${x.name}">${pic(x)}${hit()}</div></div>
      <div class="dock">${dock()}</div>
      <div class="tools"><button type="button" class="plain" data-to="Zoom out" aria-label="Zoom out">−</button><button type="button" class="plain" data-to="Fit to screen" aria-label="Fit to screen">63%</button><button type="button" class="plain" data-to="Zoom in" aria-label="Zoom in">+</button><span class="grow"></span>${o === 'B3' ? '' : `<button type="button" class="plain" data-a="${o === 'B2' ? 'check' : 'review'}"${st.notes.length ? '' : ' disabled style="opacity:.4"'}><b style="font-weight:600">Review</b><span class="n">${st.notes.length}</span></button>`}</div>
      <div class="opts" style="background:var(--surface-1);padding:0 8px 14px">${here.map((y) => { const i = OPTS.indexOf(y); return `<button type="button" data-opt="${i}" aria-pressed="${i === st.opt}">${y.id}${count(i) ? `<span class="n">${count(i)}</span>` : ''}</button>`; }).join('')}<span class="grow muted" style="align-self:center;text-align:right;font-size:13px;padding-right:8px">${x.name} · ${here.indexOf(x) + 1} of ${here.length}</span></div>`;
  }

  const bar = (title, back, act) => `${status}<div class="header"><div class="side"><button type="button" class="back" data-a="${act}"><span>${ic('back')}${back}</span></button></div><h1>${title}</h1><div class="side r"></div></div>`;
  const group = (i) => `<div class="grp">${pic(OPTS[i])}<span>${OPTS[i].id} · ${OPTS[i].name}<br><span class="fine">${OPTS[i].page}</span></span></div>`;
  const post = (label = 'Post to #366') => `<div class="foot"><button type="button" class="btn quiet" style="flex:none" data-to="Copy">Copy</button><button type="button" class="btn quiet" style="flex:none" data-to="Share">Share</button><button type="button" class="btn" data-a="confirm"${filled().length ? '' : ' disabled'}>${label}</button></div>`;

  function review() {
    return `${bar('Review', 'Canvas', 'idle')}<div class="scroll"><p class="fine" style="margin:4px 2px 0">${plural(st.notes.length)} on ${new Set(st.notes.map((n) => n.opt)).size} options. Nothing is posted yet.</p>${OPTS.map((x, i) => (count(i) ? group(i) + st.notes.map((n, k) => (n.opt === i ? `<div class="note"><div class="meta3">${n.el ? `Element · ${n.el}` : 'Whole option'}</div>${esc(n.text)}<div class="row"><button type="button" class="link" data-edit="${k}">Edit</button><button type="button" class="link" data-del="${k}">Delete</button></div></div>` : '')).join('') : '')).join('')}</div>${post()}`;
  }
  /** B2: what was said, sorted by the option on screen. Every note is a field, so checking and fixing are one step. */
  function check() {
    return `${bar('Check your notes', 'Canvas', 'idle')}<div class="scroll"><p class="fine" style="margin:4px 2px 0">Sorted by the option on screen while you talked. Tap a note to fix it.</p>${OPTS.map((x, i) => group(i) + (count(i) ? st.notes.map((n, k) => (n.opt === i ? `<div class="note">${n.el ? `<div class="meta3">Element · ${n.el}</div>` : ''}<textarea data-text="${k}" aria-label="Note on ${x.id}" rows="2">${esc(n.text)}</textarea><div class="row"><button type="button" class="link" data-move="${k}">Move</button><button type="button" class="link" data-del="${k}">Delete</button></div></div>` : '')).join('') : '') + (count(i) ? '' : `<div class="note"><span class="muted">${st.talked ? 'Nothing heard here.' : 'No note yet.'}</span><div class="row"><button type="button" class="link" data-talk="${i}">Talk</button><button type="button" class="link" data-type="${i}">Type</button></div></div>`)).join('')}</div>${post()}`;
  }
  /** B3: the review is the page; every option has its own mic. */
  function list() {
    return `${bar('Review', 'Canvas', 'canvas')}<div class="scroll"><p class="fine" style="margin:4px 2px 12px">Tap a mic and say what you think. Notes post together as one comment.</p>${OPTS.map((x, i) => {
      const mine = st.notes.map((n, k) => [n, k]).filter(([n]) => n.opt === i);
      return `<div class="pickrow">${pic(x)}<div class="grow"><b>${x.id} · ${x.name}</b>${mine.length ? mine.map(([n, k]) => `<button type="button" class="said" style="margin-top:6px" data-edit="${k}">${n.el ? `<b>${n.el}:</b> ` : ''}${esc(n.text)}</button>`).join('') : '<p class="fine" style="margin-top:6px">No note yet</p>'}<div class="row" style="margin-top:8px;justify-content:flex-end"><button type="button" class="link" data-type="${i}">Type</button><button type="button" class="mic sm" data-talk="${i}" aria-label="Talk about ${x.id}">${ic('mic')}</button></div></div></div>`;
    }).join('')}</div>${post()}`;
  }
  function talkPage() {
    const v = st.view, x = cur();
    const body = v === 'listen' ? `<div class="target" style="justify-content:center"><span class="rec"></span><b>Listening</b></div><div class="live" style="font-size:22px;line-height:31px;text-align:center;flex:1;padding:16px 8px" aria-live="polite">${live(x.say)}</div><div class="row" style="justify-content:space-between"><button type="button" class="link" style="width:72px" data-a="cancel">Cancel</button>${mic('stop', 'Stop and check the text')}<span style="width:72px"></span></div>`
      : v === 'edit' ? `<div style="flex:1">${editor(5)}</div>${saveRow}`
      : v === 'silent' ? `<div style="flex:1">${silentMsg}</div><div class="row"><button type="button" class="btn quiet" data-a="type">Type instead</button><button type="button" class="btn" data-a="talk">${ic('mic')}Try again</button></div>`
      : `<div style="flex:1">${deniedMsg}</div><div class="row"><button type="button" class="btn quiet" data-to="your phone’s settings for Wayfinder">Open settings</button><button type="button" class="btn" data-a="type">${ic('keyboard')}Type a note</button></div>`;
    return `${bar(`${x.id} · ${x.name}`, 'Review', 'list')}<div class="stagex" style="flex:0 0 46%"><div class="shotbox">${pic(x)}</div></div><div class="dock" style="flex:1;display:flex;flex-direction:column">${body}</div>`;
  }

  /* ---------- shared by every option ---------- */
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  function confirm() {
    const items = st.notes.map((n) => { const x = OPTS[n.opt]; return `<li><b>${x.page} · ${x.id} · ${x.name}</b>, ${n.el ? `element "${n.el}"` : 'note on the whole option'}: ${inline(n.text)}</li>`; }).join('');
    return `${bar('Post to #366?', 'Review', 'back')}<div class="scroll"><p class="t2" style="margin:6px 2px 12px">This goes on GitHub as one comment from @RAbdelrhman. Read it once before it goes.</p><div class="card" style="padding:16px"><div class="md3"><h3>Canvas notes from Wayfinder</h3><ol>${items}</ol></div></div></div><div class="foot"><button type="button" class="btn quiet" data-a="back">Keep editing</button><button type="button" class="btn" data-a="posted">Post comment</button></div>`;
  }
  const posted = () => `${status}<div class="full" style="position:relative;flex:1;justify-content:center;padding:24px;text-align:center"><div class="ok">${ic('check')}</div><h2>Posted on #366</h2><p class="t2">${plural(st.notes.length)} in one comment.</p><div style="display:grid;gap:10px;margin-top:28px"><button type="button" class="btn" data-a="fresh">Back to canvas</button><button type="button" class="btn quiet" data-to="the comment on GitHub">Open on GitHub</button></div></div>`;
  const ask = () => `<div class="scrim"></div><section class="sheet" role="dialog" aria-modal="true" aria-label="Leave notes by voice"><h2>Leave notes by voice</h2><p class="t2">Your words turn into text as you talk. You check the text before it is saved.</p><div class="facts3"><div>${ic('shield')}<span>Wayfinder keeps no audio, only the text.</span></div><div>${ic('alert')}<span>Your phone does the listening. On Android, speech may go to Google unless an offline model is installed.</span></div></div><div class="row"><button type="button" class="btn quiet" data-a="type">Type instead</button><button type="button" class="btn" data-a="os">Continue</button></div></section>`;
  const os = () => `<div class="scrim"></div><section class="os" role="dialog" aria-modal="true" aria-label="Microphone permission">${ic('mic')}<p>Allow <b>Wayfinder</b> to record audio?</p><button type="button" data-a="allow">While using the app</button><button type="button" data-a="allow">Only this time</button><button type="button" data-a="deny">Don’t allow</button></section>`;

  function render() {
    const v = st.view, base = o === 'B3' && v !== 'canvas' ? list : viewer;
    if (v === 'review') app.innerHTML = o === 'B3' ? list() : review();
    else if (v === 'check') app.innerHTML = check();
    else if (v === 'confirm') app.innerHTML = confirm();
    else if (v === 'posted') app.innerHTML = posted();
    else if (v === 'ask' || v === 'os') app.innerHTML = base() + (v === 'ask' ? ask() : os());
    else if (o === 'B3' && ['listen', 'edit', 'silent', 'denied'].includes(v)) app.innerHTML = talkPage();
    else app.innerHTML = base();
    // Behind a dialog, nothing else can be reached.
    if (v === 'ask' || v === 'os') [...app.children].forEach((c) => { if (!c.matches('.sheet, .os, .scrim')) c.inert = true; });
  }
  // An empty note lives only in B2's list while it is being typed. It is dropped on the way out, so it is never posted.
  const show = (v, focus) => { if (v !== 'check') st.notes = filled(); st.view = v; render(); if (focus) app.querySelector(focus)?.focus(); };
  function listen() {
    clearInterval(timer);
    words = reduced ? null : 0;
    show(o === 'B2' && st.heard.length ? 'listen2' : 'listen', '[data-a="stop"],[data-a="done"]');
    if (reduced) return;
    timer = setInterval(() => { words += 1; const el = app.querySelector('.live'); if (!el || words >= cur().say.split(' ').length + 2) return clearInterval(timer); el.innerHTML = live(cur().say); }, 240);
  }
  const home = () => (o === 'B3' ? 'list' : 'idle');
  /** Close the open note before going elsewhere, so the next one starts fresh. False while it has words not saved yet. */
  const leave = () => {
    const text = (app.querySelector('#draft')?.value ?? st.draft).trim();
    if (text !== (st.edit === null ? '' : st.notes[st.edit].text)) { Kit.toast('Save or discard this note first.'); return false; }
    st.edit = null; st.draft = '';
    return true;
  };
  /** Cancel after "Say more" goes back to the words already there; otherwise it drops the note. */
  const cancel = () => {
    if (st.view === 'listen' && (st.draft || st.edit !== null)) return show('edit', '#draft');
    st.draft = ''; st.edit = null; st.heard = [];
    return show(home(), '[data-a="talk"]');
  };

  app.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.opt !== undefined) {
      const talking = st.view.startsWith('listen');
      if (!leave()) return;
      if (talking && o === 'B2') st.heard[st.opt] = cur().say;
      if (Number(d.opt) !== st.opt) st.el = null;
      st.opt = Number(d.opt);
      if (talking && o === 'B2') return listen();
      clearInterval(timer);
      return show('idle', `[data-opt="${d.opt}"]`);
    }
    if (d.del !== undefined) { st.notes = st.notes.filter((_, i) => i !== Number(d.del)); return render(); }
    if (d.move !== undefined) { const n = st.notes[Number(d.move)]; n.opt = (n.opt + 1) % OPTS.length; render(); return Kit.toast(`Moved to ${OPTS[n.opt].id}`); }
    if (d.edit !== undefined) { const n = st.notes[Number(d.edit)]; st.edit = Number(d.edit); st.opt = n.opt; st.el = n.el; st.draft = n.text; return show('edit', '#draft'); }
    if (d.talk !== undefined) { st.opt = Number(d.talk); st.el = null; st.draft = ''; return listen(); }
    if (d.type !== undefined) { st.opt = Number(d.type); st.el = null; if (o === 'B2') { st.notes = [...st.notes, { opt: st.opt, text: '' }]; return show('check', `[data-text="${st.notes.length - 1}"]`); } st.draft = ''; return show('edit', '#draft'); }
    const a = d.a;
    if (!a || (['page', 'review', 'list'].includes(a) && !leave())) return;
    if (a !== 'more') clearInterval(timer);
    if (a === 'talk') return st.asked ? listen() : show('ask', '[data-a="os"]');
    if (a === 'more') { st.draft = app.querySelector('#draft').value; return listen(); }
    if (a === 'stop') { st.draft = [st.draft, cur().say].filter(Boolean).join(' '); return show('edit', '#draft'); }
    if (a === 'done') { st.talked = true; st.heard[st.opt] = cur().say; st.notes = [...st.notes, ...st.heard.map((text, opt) => ({ opt, text })).filter((n) => n.text)]; st.heard = []; return show('check'); }
    if (a === 'type') { if (o === 'B2') return show('check'); st.draft = ''; return show('edit', '#draft'); }
    if (a === 'save') {
      const text = app.querySelector('#draft').value.trim();
      if (!text) return app.querySelector('#draft').focus();
      const note = { opt: st.opt, el: st.el, text };
      if (st.edit === null) st.notes = [...st.notes, note]; else st.notes[st.edit] = note;
      const back = st.edit === null ? home() : o === 'B3' ? 'list' : 'review';
      st.edit = null; st.draft = ''; st.el = null;
      return show(back, back === 'idle' ? '[data-a="talk"]' : undefined);
    }
    if (a === 'cancel') return cancel();
    if (a === 'allow') { st.asked = true; return listen(); }
    if (a === 'deny') return show('denied');
    if (a === 'pick') { st.opt = 0; st.el = 'Send'; render(); return Kit.toast('Picked Send. Tap anything on the canvas to pick it.'); }
    if (a === 'whole') { st.el = null; return render(); }
    if (a === 'page') { st.opt = st.opt === 2 ? 0 : 2; st.el = null; return show('idle'); }
    if (a === 'back') return show(o === 'B2' ? 'check' : o === 'B3' ? 'list' : 'review');
    if (a === 'fresh') { st.notes = []; return show(o === 'B3' ? 'canvas' : 'idle'); }
    show(a);
  });
  app.addEventListener('input', (e) => { if (e.target.dataset.text !== undefined) { st.notes[Number(e.target.dataset.text)].text = e.target.value; app.querySelector('[data-a="confirm"]').disabled = !filled().length; } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !['idle', 'list', 'canvas'].includes(st.view)) { clearInterval(timer); cancel(); } });
  if (o === 'B3' && s === 'idle') st.view = 'list';
  render();
})();
