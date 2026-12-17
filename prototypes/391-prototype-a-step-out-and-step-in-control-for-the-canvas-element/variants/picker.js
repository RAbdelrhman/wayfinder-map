// A mock of the viewer's Select element tool over one sample screen. ?o=A|B|C picks the stepping behaviour.
// The picker really hit-tests the sample DOM, walks real ancestors, saves marks and opens the note popover.
(() => {
  const OPTIONS = {
    A: { name: 'A · Keyboard stepping', keys: true, path: false },
    B: { name: 'B · Clickable path plus keys', keys: true, path: true },
    C: { name: 'C · No step control (baseline)', keys: false, path: false },
  };
  const optId = OPTIONS[new URLSearchParams(location.search).get('o')] ? new URLSearchParams(location.search).get('o') : 'A';
  const OPT = OPTIONS[optId];

  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const clip = (text) => {
    const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
    return flat.length > 34 ? `${flat.slice(0, 33)}…` : flat;
  };

  // Icon paths copied from src/ui/icons.ts and src/ui/canvasFeedback.ts, drawn the way icon() draws them.
  const ICONS = {
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    beaker: '<path d="M9.5 3h5"/><path d="M10.8 3v6.4L5.5 17.9A2 2 0 0 0 7.2 21h9.6a2 2 0 0 0 1.7-3.1L13.2 9.4V3"/><path d="M7.8 15h8.4"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3.5L3 10"/><path d="M3 4v6h6"/><path d="M4 13a8 8 0 0 0 14.9 3.5L21 14"/><path d="M21 20v-6h-6"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    full: '<path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5"/>',
    pane: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M13 4v16"/>',
    float: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11.5" y="11.5" width="6.5" height="5.5" rx="1"/>',
    pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    note: '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.5-5.6A8.5 8.5 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
    keys: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 15h10"/>',
  };
  const icon = (name) =>
    `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  for (const el of document.querySelectorAll('[data-ic]')) el.outerHTML = icon(el.dataset.ic);

  const canvas = $('#canvas');
  const sample = $('#sample');
  const marksLayer = $('#marks');
  const popLayer = $('#pops');
  const live = $('#live');
  const toolBtn = $('#tool-element');
  const backdrop = $('#sx-backdrop');
  $('#mk-name').textContent = OPT.name;
  document.title = `${OPT.name} · Select element`;

  // Persistent layer parts, in the real viewer's order: capture, hover, marks, targets, hint.
  marksLayer.innerHTML = `<div class="cf-capture" data-capture tabindex="-1" aria-hidden="true" hidden></div><div class="cf-hover" id="hover" hidden><span></span></div><div id="mark-list"></div><div id="targets"></div><div class="cf-hint" id="hint" role="status" hidden></div>`;
  const capture = $('[data-capture]');
  const hoverEl = $('#hover');
  const markList = $('#mark-list');
  const targetsEl = $('#targets');
  const hintEl = $('#hint');

  let tool = false;
  /** What the outline shows: the chain from the exact part up to the screen, and how far up it is. */
  let hover = null;
  let marks = [];
  let editing = null;
  let nextId = 1;
  let notice = null;
  let noticeTimer = 0;
  let preview = null;

  // ---------- naming ----------
  const partOf = (el) => el.getAttribute('data-part') || el.tagName.toLowerCase();
  const textOf = (el) => clip(el.textContent);
  function describe(el) {
    const part = partOf(el);
    const heading = () => textOf(el.querySelector('h1, h2, h3') ?? el);
    switch (part) {
      case 'screen':
        return { crumb: 'Sessions', label: 'Sessions screen' };
      case 'topbar':
        return { crumb: 'top bar', label: 'Top bar' };
      case 'group':
        return el.querySelector('h1')
          ? { crumb: 'header text', label: `Header text · ${heading()}` }
          : { crumb: 'actions', label: `Actions · ${el.querySelectorAll('button').length} buttons` };
      case 'heading':
        return { crumb: 'heading', label: `Heading · ${textOf(el)}` };
      case 'paragraph':
        return { crumb: 'paragraph', label: `Paragraph · ${textOf(el)}` };
      case 'label':
        return { crumb: 'label', label: `List label · ${textOf(el)}` };
      case 'list': {
        const name = textOf(document.getElementById(el.getAttribute('aria-labelledby')) ?? el);
        return { crumb: 'list', label: `List · ${name}` };
      }
      case 'card':
        return { crumb: heading(), label: `${heading()} card` };
      case 'row':
        return { crumb: 'row', label: `Row · ${textOf($('[data-part="title"]', el))}` };
      case 'title':
        return { crumb: 'title', label: `Title · ${textOf(el)}` };
      case 'subtitle':
        return { crumb: 'subtitle', label: `Subtitle · ${textOf(el)}` };
      case 'button':
        return { crumb: 'button', label: `Button · ${textOf(el)}` };
      case 'text':
        return { crumb: 'text', label: `Text · ${textOf(el)}` };
      case 'icon': {
        const owner = el.parentElement.closest('[data-part="row"], [data-part="button"]');
        if (!owner) return { crumb: 'icon', label: 'Icon' };
        const what = partOf(owner) === 'row' ? `${textOf($('[data-part="title"]', owner))} row` : `${textOf(owner)} button`;
        return { crumb: 'icon', label: `Icon in ${what}` };
      }
      case 'dialog':
        return { crumb: 'dialog', label: `Dialog · ${heading()}` };
      case 'backdrop':
        return { crumb: 'backdrop', label: 'Dialog backdrop' };
      default:
        return { crumb: part, label: part };
    }
  }

  // ---------- hit testing and ancestors ----------
  const rel = (el) => {
    const box = el.getBoundingClientRect();
    const base = canvas.getBoundingClientRect();
    return { left: box.left - base.left, top: box.top - base.top, width: box.width, height: box.height };
  };
  const sameBox = (a, b) => {
    const x = a.getBoundingClientRect();
    const y = b.getBoundingClientRect();
    return Math.abs(x.left - y.left) < 1 && Math.abs(x.top - y.top) < 1 && Math.abs(x.width - y.width) < 1 && Math.abs(x.height - y.height) < 1;
  };
  /** The deepest sample element painted at a point. A shape inside an icon counts as the icon. */
  function deepestAt(x, y) {
    const hit = document.elementsFromPoint(x, y).find((el) => sample.contains(el));
    if (!hit) return null;
    return hit instanceof SVGElement && hit.ownerSVGElement ? hit.closest('svg') : hit;
  }
  /** The part, then each ancestor up to the screen. A wrapper whose box equals the one below it is skipped. */
  function chainOf(el) {
    const chain = [el];
    for (let node = el.parentElement; node && (node === sample || sample.contains(node)); node = node.parentElement) {
      if (sameBox(node, chain[chain.length - 1])) continue;
      chain.push(node);
    }
    return chain;
  }
  const outlined = () => (hover ? hover.chain[hover.level] : null);

  // ---------- painting ----------
  const place = (el, box) => {
    el.style.left = `${box.left}px`;
    el.style.top = `${box.top}px`;
    el.style.width = `${box.width}px`;
    el.style.height = `${box.height}px`;
  };
  function paintHover() {
    const el = preview ?? (tool ? outlined() : null);
    hoverEl.hidden = !el;
    if (el) {
      place(hoverEl, rel(el));
      hoverEl.firstElementChild.textContent = describe(el).label;
    }
    const focused = document.activeElement?.closest?.('.cf-target');
    for (const t of targetsEl.children) t.classList.toggle('is-stepped', t === focused && !!hover && hover.level > 0);
  }
  const arrow = (d) =>
    `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  function paintHint() {
    hintEl.hidden = !tool && !notice;
    hintEl.classList.toggle('is-soft', !!notice);
    if (notice) hintEl.innerHTML = `${icon('info')}${esc(notice)}`;
    else if (OPT.keys)
      hintEl.innerHTML = `${icon('cursor')}Hover or Tab to a part. <kbd class="mk-arrow" aria-label="Up arrow">${arrow('M12 19V5M6 11l6-6 6 6')}</kbd> widens to its container, <kbd class="mk-arrow" aria-label="Down arrow">${arrow('M12 5v14M6 13l6 6 6-6')}</kbd> narrows back. Click or <kbd>Enter</kbd> saves. <kbd>Esc</kbd> stops.`;
    else hintEl.innerHTML = `${icon('cursor')}Hover or Tab to an element, then click or press Enter. <kbd>Esc</kbd> stops.`;
  }
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const markEl = (m) => m.chain[m.index];
  const title = (m) => `Element ${marks.indexOf(m) + 1} · ${describe(markEl(m)).label}`;
  function paintMarks() {
    markList.innerHTML = marks
      .filter((m) => visible(markEl(m)))
      .map((m) => {
        const box = rel(markEl(m));
        const label = `${title(m)}: ${m.note.trim() || 'no note yet'}`;
        return `<button type="button" class="cf-el${editing === m.id ? ' is-open' : ''}" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px" data-mark="${m.id}" aria-label="${esc(label)}"><span class="cf-el-n">${marks.indexOf(m) + 1}</span></button>`;
      })
      .join('');
    const count = $('#mk-count');
    count.hidden = !marks.length;
    count.textContent = String(marks.length);
  }
  function paintPop(focus) {
    const m = marks.find((x) => x.id === editing);
    if (!m || !visible(markEl(m))) {
      popLayer.innerHTML = '';
      return;
    }
    const t = esc(title(m));
    const path = OPT.path
      ? `<nav class="mk-path" aria-label="What this mark covers"><span class="mk-path-cap" aria-hidden="true">Mark this instead:</span><ol>${m.chain
          .map((el, i) => ({ el, i }))
          .reverse()
          .map(({ el, i }) => `<li><button type="button" data-retarget="${i}"${i === m.index ? ' aria-current="true"' : ''} aria-label="${esc(describe(el).label)}${i === m.index ? ', marked now' : ''}">${esc(describe(el).crumb)}</button></li>`)
          .join('')}</ol></nav>`
      : '';
    popLayer.innerHTML = `<div class="cf-pop${OPT.path ? ' has-path' : ''}" role="dialog" aria-label="${t}">
        <div class="cf-pop-head"><b>${t}</b><span>1 · List and summary</span></div>
        ${path}
        <textarea class="input" rows="2" data-note aria-label="Note for ${t}" placeholder="What should change here?">${esc(m.note)}</textarea>
        <div class="cf-pop-foot"><button type="button" class="iconbtn" data-del aria-label="Delete ${t}">${icon('trash')}</button><span class="topbar-spacer"></span><button type="button" class="primary" data-done>Done</button></div>
      </div>`;
    const pop = popLayer.firstElementChild;
    const box = rel(markEl(m));
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    let left = box.left + box.width + 12;
    let top = box.top - 4;
    if (left + pw > cw - 8) left = box.left - pw - 12;
    if (left < 8) {
      left = clamp(box.left, 8, cw - pw - 8);
      top = box.top + box.height + 12;
      if (top + ph > ch - 8) top = box.top - ph - 34;
    }
    pop.style.left = `${clamp(left, 8, Math.max(8, cw - pw - 8))}px`;
    pop.style.top = `${clamp(top, 8, Math.max(8, ch - ph - 8))}px`;
    if (focus === 'note') $('[data-note]', pop).focus();
    else if (typeof focus === 'number') $(`[data-retarget="${focus}"]`, pop)?.focus();
  }
  /** Tab stops for every named part and container on screen, like the real viewer's targets. */
  function buildTargets() {
    if (!tool) {
      targetsEl.innerHTML = '';
      return;
    }
    const dialogOpen = !backdrop.hidden;
    const items = [...sample.querySelectorAll('[data-part]')].filter((el) => {
      if (dialogOpen && !backdrop.contains(el)) return false;
      const box = el.getBoundingClientRect();
      return box.width >= 8 && box.height >= 8;
    });
    targetsEl.innerHTML = items
      .map((el, i) => {
        const box = rel(el);
        const name = esc(describe(el).label);
        const keys = OPT.keys ? ' aria-keyshortcuts="ArrowUp ArrowDown Enter"' : '';
        return `<button type="button" class="cf-target" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px" data-target="${i}" aria-label="Select ${name}"${keys}><span>${name}</span></button>`;
      })
      .join('');
    targetsEl.items = items;
  }
  function paint() {
    canvas.classList.toggle('is-selecting', tool);
    capture.hidden = !tool;
    toolBtn.classList.toggle('is-on', tool);
    toolBtn.setAttribute('aria-pressed', String(tool));
    paintMarks();
    paintHover();
    paintHint();
  }
  const say = (text) => {
    live.textContent = '';
    requestAnimationFrame(() => (live.textContent = text));
  };
  function flash(text) {
    notice = text;
    say(text);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = null;
      paintHint();
    }, 3000);
    paintHint();
  }

  // ---------- actions ----------
  function setTool(on) {
    tool = on;
    hover = null;
    preview = null;
    if (!on) editing = null;
    buildTargets();
    paint();
    paintPop();
    say(on ? 'Select element on.' : 'Select element off.');
  }
  function escape() {
    if (editing === null && !tool) return false;
    editing = null;
    tool = false;
    hover = null;
    preview = null;
    buildTargets();
    paint();
    paintPop();
    toolBtn.focus();
    return true;
  }
  function hoverFrom(deep) {
    if (!deep) {
      hover = null;
      return paintHover();
    }
    const chain = chainOf(deep);
    let level = 0;
    // An outline widened with Up holds while the pointer stays inside it.
    if (OPT.keys && hover && hover.level > 0) {
      const at = chain.indexOf(hover.chain[hover.level]);
      if (at >= 0) level = at;
    }
    hover = { chain, level };
    paintHover();
  }
  function step(by) {
    if (!hover) return;
    const level = clamp(hover.level + by, 0, hover.chain.length - 1);
    if (level === hover.level) {
      say(by > 0 ? 'Already the whole screen.' : 'Already the part under the pointer.');
      return;
    }
    hover.level = level;
    paintHover();
    say(level === 0 ? describe(outlined()).label : `${describe(outlined()).label}, ${level} up from the part`);
  }
  function save() {
    const el = outlined();
    if (!el) return;
    const m = { id: nextId++, chain: hover.chain, index: hover.level, note: '' };
    marks.push(m);
    editing = m.id;
    paintMarks();
    paintPop('note');
    say(`${title(m)} added.`);
  }
  function edit(id, focus = 'note') {
    editing = id;
    paintMarks();
    paintPop(focus);
  }
  function retarget(m, index) {
    m.index = index;
    preview = null;
    paintMarks();
    paintHover();
    paintPop(index);
    say(`Element ${marks.indexOf(m) + 1} now marks ${describe(markEl(m)).label}.`);
  }
  function setDialog(open) {
    backdrop.hidden = !open;
    for (const b of document.querySelectorAll('[data-sample]')) {
      const on = (b.dataset.sample === 'dialog') === open;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    hover = null;
    buildTargets();
    paint();
    paintPop();
  }

  // ---------- events ----------
  capture.addEventListener('pointermove', (e) => hoverFrom(deepestAt(e.clientX, e.clientY)));
  capture.addEventListener('pointerleave', () => hoverFrom(null));
  // Keys reach this page only when it has focus; inside a viewer frame, move focus here when the pointer arrives.
  capture.addEventListener('pointerenter', () => {
    if (!document.hasFocus() || document.activeElement === document.body) capture.focus({ preventScroll: true });
  });
  capture.addEventListener('click', (e) => {
    if (!hover) hoverFrom(deepestAt(e.clientX, e.clientY));
    save();
  });

  targetsEl.addEventListener('focusin', (e) => {
    const t = e.target.closest('.cf-target');
    if (!t) return;
    hover = { chain: chainOf(targetsEl.items[Number(t.dataset.target)]), level: 0 };
    paintHover();
  });
  targetsEl.addEventListener('click', (e) => {
    if (e.target.closest('.cf-target')) save();
  });

  toolBtn.addEventListener('click', () => setTool(!tool));
  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const inert = t.closest('[data-inert]');
    if (inert) return flash(inert.dataset.inert || 'Only Select element is mocked here.');
    const sampleBtn = t.closest('[data-sample]');
    if (sampleBtn) return setDialog(sampleBtn.dataset.sample === 'dialog');
    if (t.closest('[data-clear]')) {
      marks = [];
      editing = null;
      paint();
      paintPop();
      return say('Marks cleared.');
    }
    const mark = t.closest('[data-mark]');
    if (mark) return edit(Number(mark.dataset.mark));
    const m = marks.find((x) => x.id === editing);
    const re = t.closest('[data-retarget]');
    if (re && m) return retarget(m, Number(re.dataset.retarget));
    if (t.closest('[data-del]') && m) {
      marks = marks.filter((x) => x !== m);
      editing = null;
      paint();
      paintPop();
      say(`Deleted. ${marks.length} left.`);
      return toolBtn.focus();
    }
    if (t.closest('[data-done]') && m) {
      editing = null;
      paintMarks();
      paintPop();
      return $(`[data-mark="${m.id}"]`)?.focus();
    }
    // The sample works when the tool is off.
    const sx = t.closest('[data-sx]');
    if (sx && !tool) {
      if (sx.dataset.sx === 'open-dialog') return setDialog(true);
      if (sx.dataset.sx === 'close-dialog') return setDialog(false);
      return flash(`The sample would open ${sx.textContent.trim() || 'that'}.`);
    }
  });
  // B: pointing at a step in the path previews it on the canvas.
  popLayer.addEventListener('pointerover', (e) => {
    const re = e.target.closest?.('[data-retarget]');
    const m = marks.find((x) => x.id === editing);
    preview = re && m ? m.chain[Number(re.dataset.retarget)] : null;
    paintHover();
  });
  popLayer.addEventListener('pointerleave', () => {
    preview = null;
    paintHover();
  });
  popLayer.addEventListener('focusin', (e) => {
    const re = e.target.closest('[data-retarget]');
    const m = marks.find((x) => x.id === editing);
    preview = re && m ? m.chain[Number(re.dataset.retarget)] : null;
    paintHover();
  });
  popLayer.addEventListener('input', (e) => {
    const m = marks.find((x) => x.id === editing);
    if (m && e.target.matches('[data-note]')) {
      m.note = e.target.value;
      paintMarks();
    }
  });

  document.addEventListener('keydown', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (e.key === 'Escape') {
      if (escape()) e.preventDefault();
      return;
    }
    const typing = !!t?.closest('textarea, input, select, [contenteditable]');
    if (typing || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === 'e' || e.key === 'E') && !e.repeat) {
      e.preventDefault();
      setTool(!tool);
      return;
    }
    if (!tool || !hover) return;
    if (OPT.keys && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      step(e.key === 'ArrowUp' ? 1 : -1);
      return;
    }
    // Enter saves what is outlined, unless focus is on some other control.
    if (e.key === 'Enter' && (!t || t === document.body || t === capture || t.closest('.cf-target'))) {
      e.preventDefault();
      save();
    }
  });

  // The sample scrolls in a narrow window: keep outlines, marks and targets on their elements.
  sample.addEventListener('scroll', () => {
    if (hover) hoverFrom(null);
    buildTargets();
    paint();
    paintPop();
  });
  addEventListener('resize', () => {
    buildTargets();
    paint();
    paintPop();
  });

  // ---------- first look: the moment each option is about, replaced by the first real hover ----------
  function seed() {
    tool = true;
    buildTargets();
    const title = sample.querySelectorAll('[data-part="title"]')[1];
    const chain = chainOf(title);
    const row = chain.indexOf(title.closest('[data-part="row"]'));
    if (optId === 'C') hover = { chain, level: 0 };
    else if (optId === 'A') hover = { chain, level: row };
    else {
      marks.push({ id: nextId++, chain, index: row, note: '' });
      editing = marks[0].id;
    }
    paint();
    paintPop();
  }
  (document.fonts?.ready ?? Promise.resolve()).then(() => requestAnimationFrame(seed));
})();
