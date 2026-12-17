import { normalizeShortcut, shortcutFromEvent } from './canvasShortcuts.js';

/** Runs in the prototype's opaque origin. No API or privileged operation is exposed. */
function canvasBridge(normalize: typeof normalizeShortcut, fromEvent: typeof shortcutFromEvent): void {
  const historyState = window.history?.state as Record<string, unknown> | null;
  const documentId = typeof historyState?.['wfDocument'] === 'string' ? historyState['wfDocument'] : `${Date.now()}-${Math.random()}`;
  if (window.history) window.history.replaceState({ ...historyState, wfDocument: documentId }, '');
  const childHistory = new Map<MessageEventSource, { ids: string[]; index: number }>();
  // Nested documents share the browser's joint session history. Anchor tabs and
  // client-side page routers must replace their entry, just like engine options.
  if (window.history)
    window.history.pushState = (data: unknown, unused: string, url?: string | URL | null): void => {
      window.history.replaceState({ ...(typeof data === 'object' && data !== null ? data : {}), wfDocument: documentId }, unused, url);
    };
  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
      const next = new URL(anchor.href, location.href);
      const current = new URL(location.href);
      if (next.origin !== current.origin || next.pathname !== current.pathname || next.search !== current.search) return;
      event.preventDefault();
      location.replace(next.href);
    },
    true,
  );
  let toolKeys = ['P', 'E', 'C', 'N', 'F'];
  let toolsConfigured = false;
  let focusToken: string | null = null;
  let focusTarget: HTMLElement | null = null;
  document.addEventListener('focusin', event => {
    const target = event.target as HTMLElement | null;
    if (target && target !== document.body && target !== document.documentElement && typeof target.focus === 'function') focusTarget = target;
  }, true);
  const configureChild = (child: Window): void => {
    if (toolsConfigured) child.postMessage({ wf: 1, type: 'shortcuts', keys: toolKeys }, '*');
    if (focusToken) child.postMessage({ wf: 1, type: 'focus-config', token: focusToken }, '*');
  };
  type Item = { id?: string; name?: string; src?: string; kind?: string; styles?: string[] };
  type Page = { id?: string; title?: string; name?: string; sections?: { items?: Item[] }[]; items?: Item[] };
  type Config = {
    pages?: Page[];
    title?: string;
    sections?: { items?: Item[] }[];
    variants?: Item[];
    styles?: Record<string, { label?: string }>;
  };
  type NormalPage = { id: string; title: string; items: { id: string; name: string; src?: string; kind: string }[] };
  const post = (message: object): void => parent.postMessage({ wf: 1, ...message }, '*');
  const focusChanged = (type: 'focus-entry' | 'focus-leave'): void => {
    if (focusToken) window.top?.postMessage({ wf: 1, type, token: focusToken, at: Date.now() }, '*');
  };
  document.addEventListener('pointerdown', (event) => {
    if (event.isTrusted) focusChanged('focus-entry');
  }, true);
  // Moving between two child frames need not blur the host window again.
  window.addEventListener('blur', () => focusChanged('focus-leave'));
  const pages = (): NormalPage[] => {
    const cfg = (window as unknown as { CANVAS?: Config }).CANVAS;
    if (!cfg) return [];
    let autoId = 0;
    const slug = (title: string): string =>
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'page';
    // Old copied engines fill in IDs and expand style comparisons at runtime.
    return (cfg.pages ?? [{ title: cfg.title ?? 'Canvas', sections: cfg.sections ?? [{ items: cfg.variants ?? [] }] }]).map(
      (page, index) => {
        const items = [...(page.items ?? []), ...(page.sections ?? []).flatMap((section) => section.items ?? [])].flatMap((item) => {
          const kind = item.kind ?? (item.src ? 'page' : 'note');
          const id = item.id ?? `${kind}-${++autoId}`;
          const base = { ...item, kind, id, name: item.name ?? id };
          return item.styles
            ? item.styles.map((style) => ({
                ...base,
                id: `${id}-${style}`,
                name: `${item.name ?? kind} · ${cfg.styles?.[style]?.label ?? style}`,
              }))
            : [base];
        });
        return { id: page.id ?? slug(page.title ?? `page-${index + 1}`), title: page.title ?? page.name ?? page.id ?? 'Canvas', items };
      },
    );
  };
  const options = (page: NormalPage): NormalPage['items'] => page.items.filter((item) => item.kind !== 'note');
  const state = (): void => {
    let parts: string[] = [];
    try {
      parts = location.hash.slice(1).split('/').map(decodeURIComponent);
    } catch {
      /* Malformed hash. */
    }
    const page = pages().find((candidate) => candidate.id === parts[0]) ?? pages()[0];
    post({
      type: 'state',
      page: page?.id ?? null,
      option: parts[1] ?? null,
      presenting: !!document.querySelector('#present-view:not([hidden])'),
    });
  };
  const ready = (): void => {
    // A newly presented option has not seen the marks yet.
    const frame = document.querySelector('#present-frame');
    if (frame) {
      frame.addEventListener('load', queueLayout);
      // Fit can scale the frame or any wrapper without resizing the option document.
      // Observe the path only. Repainting other parts of the board must not trigger another layout.
      const changed = (): void => {
        if (tracking && presentFrame() === frame) queueLayout();
      };
      const attributes = new MutationObserver(changed);
      const sizes = new ResizeObserver(changed);
      for (let node: Element | null = frame; node; node = node.parentElement) {
        attributes.observe(node, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
        sizes.observe(node);
      }
      // A CSS transition's first layout can still have the old geometry.
      const settled = (event: Event): void => {
        if (event.target instanceof Element && event.target.contains(frame)) changed();
      };
      document.addEventListener('transitionend', settled, true);
      document.addEventListener('animationend', settled, true);
    }
    post({ type: 'document', id: documentId });
    post({
      type: 'ready',
      source: pages().length ? 'dom' : 'page',
      pages: pages().map((page) => ({
        id: page.id,
        title: page.title,
        options: options(page).map((item) => ({
          id: item.id,
          name: item.name ?? item.id,
          file: item.src ? new URL(item.src, location.href).pathname + new URL(item.src, location.href).search : null,
        })),
      })),
    });
    state();
  };
  // ---------- annotation (#213): hit tests, tracked marks and scrolling ----------
  // Each document answers for itself, or hands the request to the option it is presenting.
  type Rect = { left: number; top: number; width: number; height: number };
  // A pin keeps its place on the element under it (ax, ay inside that element), so it follows inner scrollers too.
  type Tracked = { id: number; x?: number; y?: number; selector?: string; ax?: number; ay?: number };
  let tracked: Tracked[] = [];
  let layoutQueued = false;
  // Once the viewer asks, every scroll reports a layout, so targets move even with no marks yet.
  let tracking = false;
  const presentFrame = (): HTMLIFrameElement | null => {
    if (!document.querySelector('#present-view:not([hidden])')) return null;
    const frame = document.querySelector<HTMLIFrameElement>('#present-frame');
    return frame?.contentWindow ? frame : null;
  };
  const clip = (text: string): string => {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat;
  };
  const LEAF = /^(BUTTON|A|H[1-6]|LABEL|SUMMARY|LEGEND|TH|TD|LI|P|SPAN|STRONG|B|EM|SMALL|DT|DD|FIGCAPTION|CAPTION|OPTION)$/;
  const CONTROL = 'button, a, label, summary, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"]';
  const BOX = /^(SECTION|ARTICLE|ASIDE|NAV|HEADER|FOOTER|MAIN|FORM|DIALOG|LI|DIV|FIELDSET)$/;
  /**
   * The exact part under the pointer. An ancestor may name it but never replaces it, with two exceptions that are
   * still one part: an icon is picked whole, and an inline icon or label inside a control means the control.
   */
  const pick = (start: Element | null): Element | null => {
    if (!start || start === document.body || start === document.documentElement) return null;
    if (/^(input|textarea|select)$/.test(start.localName)) return start;
    // The outermost drawing; HTML inside a foreignObject is not a piece of it.
    let svg: Element | null = null;
    for (let node: Element | null = start; node && (node === start || node.localName !== 'foreignObject'); node = node.parentElement)
      if (node.localName === 'svg') svg = node;
    let part = start;
    if (svg) {
      // A document without layout reports 0 by 0, which counts as an icon. A large unlabelled drawing keeps the shape clicked.
      const box = svg.getBoundingClientRect();
      const labelled = svg.matches('[role="img"], [aria-label], [aria-labelledby]') || [...svg.children].some((child) => child.localName === 'title');
      if ((box.width <= 64 && box.height <= 64) || labelled) part = svg;
    }
    // A block inside a control (a row built as one button) stays itself.
    let control = part.closest(CONTROL);
    for (let node: Element | null = part; control && node && node !== control; node = node.parentElement)
      // An empty display is a document without layout: nothing there says the part is a block.
      if (!/^(inline|contents|$)/.test(getComputedStyle(node).display)) control = null;
    return control ?? part;
  };
  const labelOf = (el: Element): string | null => {
    const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    const title = el.localName === 'svg' ? [...el.children].find((child) => child.localName === 'title')?.textContent : null;
    const label = [el.getAttribute('aria-label'), by, el.getAttribute('title'), el.getAttribute('alt'), title].find((value) => value?.trim());
    return label ? clip(label) : null;
  };
  const shortText = (el: Element): string | null => {
    const text = (el.textContent ?? '').trim();
    return text && text.length <= 40 && LEAF.test(el.tagName) ? clip(text) : null;
  };
  const boxName = (el: Element): string | null => {
    const heading = BOX.test(el.tagName) ? el.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]') : null;
    return heading?.textContent?.trim() ? clip(`${heading.textContent} ${/^(DIV|LI|ARTICLE)$/.test(el.tagName) ? 'card' : el.localName}`) : null;
  };
  /** A name a person would use for exactly this element: its label, its text, "<heading> card", or "<kind> in <where>". */
  const nameOf = (el: Element): string => {
    // A field is named as its label or placeholder names it.
    if (/^(input|textarea|select)$/.test(el.localName)) {
      const labels = (el as HTMLInputElement).labels;
      const label = el.getAttribute('aria-label') ?? (labels?.length ? labels[0]?.textContent : null) ?? el.closest('label')?.textContent ?? el.getAttribute('placeholder');
      return label?.trim() ? clip(label) : el.localName;
    }
    const text = (el.textContent ?? '').trim();
    const own = labelOf(el) ?? (text && el.matches(CONTROL) ? clip(text) : null) ?? shortText(el);
    if (own) return own;
    // Words clicked on are what was picked (a paragraph, a title), not the card around them.
    if ([...el.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim())) return clip(text);
    const box = boxName(el);
    if (box) return box;
    // Clipped apart, so a long context never cuts off what kind of part this is.
    const kind = clip(el.localName + (el.classList[0] ? `.${el.classList[0]}` : ''));
    for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      const where = labelOf(node) ?? shortText(node) ?? boxName(node);
      if (where) return `${kind} in ${where}`;
    }
    return kind;
  };
  /** The longest selector the viewer accepts. A longer one is not sent: the element is then found by its point. */
  const MAX_SELECTOR = 2000;
  const selectorOf = (start: Element): string | null => {
    const parts: string[] = [];
    for (let node: Element | null = start; node && node !== document.documentElement; node = node.parentElement) {
      if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1) {
        parts.unshift('#' + CSS.escape(node.id));
        break;
      }
      // localName keeps SVG's camelCase (foreignObject, clipPath), which type selectors match case-sensitively.
      const { localName: tag, namespaceURI: ns } = node;
      const same = node.parentElement ? [...node.parentElement.children].filter((child) => child.localName === tag && child.namespaceURI === ns) : [];
      parts.unshift(CSS.escape(tag) + (same.length > 1 ? `:nth-of-type(${String(same.indexOf(node) + 1)})` : ''));
    }
    const selector = parts.join(' > ') || ':root';
    return selector.length <= MAX_SELECTOR ? selector : null;
  };
  const hexOf = (value: string): string | null => {
    const m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+%?))?/.exec(value);
    if (!m || (m[4] !== undefined && parseFloat(m[4]) === 0)) return null;
    return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
  };
  const colorOf = (el: Element): string => {
    const style = getComputedStyle(el);
    return hexOf(style.backgroundColor) ?? hexOf(style.color) ?? '#000000';
  };
  /** The colours this option uses most, each named by the first element that uses it. */
  const palette = (): [string, string][] => {
    const seen = new Map<string, { name: string; count: number }>();
    for (const el of [...document.body.querySelectorAll('*')].slice(0, 800)) {
      const style = getComputedStyle(el);
      for (const hex of [hexOf(style.backgroundColor), hexOf(style.color)]) {
        if (!hex) continue;
        const entry = seen.get(hex);
        if (entry) entry.count++;
        else seen.set(hex, { name: nameOf(el), count: 1 });
      }
    }
    return [...seen]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 12)
      .map(([hex, entry]) => [hex, entry.name]);
  };
  const docSize = (): { width: number; height: number } => {
    const root = document.documentElement;
    return { width: Math.max(root.scrollWidth, innerWidth), height: Math.max(root.scrollHeight, innerHeight) };
  };
  const rectOf = (rect: Rect): Rect => ({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  /**
   * A fitted iframe still answers elementFromPoint in its own layout pixels. Its displayed
   * border box, in the board's coordinates, also includes CSS zoom and axis-aligned scale
   * transforms on its ancestors. Read it each time, including after fitting or scrolling.
   * Transforms inside the option are already accounted for by the option's browser layout.
   */
  const frameSpace = (frame: HTMLIFrameElement) => {
    const box = frame.getBoundingClientRect();
    // offsetWidth/Height round to whole pixels. Keep fractional, unscaled frames 1:1.
    const ratio = (display: number, layout: number): number =>
      display > 0 && layout > 0 && Math.abs(display - layout) > 0.5 ? display / layout : 1;
    const sx = ratio(box.width, frame.offsetWidth), sy = ratio(box.height, frame.offsetHeight);
    const style = getComputedStyle(frame);
    const px = (value: string): number => Number.parseFloat(value) || 0;
    const left = box.left + (px(style.borderLeftWidth) + px(style.paddingLeft)) * sx;
    const top = box.top + (px(style.borderTopWidth) + px(style.paddingTop)) * sy;
    const width = box.right - left - (px(style.borderRightWidth) + px(style.paddingRight)) * sx;
    const height = box.bottom - top - (px(style.borderBottomWidth) + px(style.paddingBottom)) * sy;
    return {
      viewport: { left, top, width, height },
      inside: (x: number, y: number) => x >= left && y >= top && x < left + width && y < top + height,
      point: (x: number, y: number) => ({ x: (x - left) / sx, y: (y - top) / sy }),
      delta: (dx: number, dy: number) => ({ dx: dx / sx, dy: dy / sy }),
      rect: (r: Rect): Rect => ({ left: left + r.left * sx, top: top + r.top * sy, width: r.width * sx, height: r.height * sy }),
    };
  };
  /**
   * The containers around a picked element, innermost first, for stepping the outline out with the arrow keys.
   * A wrapper with the same box as the entry before it is skipped, so each step visibly widens the outline.
   */
  const chainOf = (element: Element): { name: string; selector: string; rect: Rect }[] => {
    const chain: { name: string; selector: string; rect: Rect }[] = [];
    let last: Rect = element.getBoundingClientRect();
    for (let node = element.parentElement; node && node !== document.body && node !== document.documentElement && chain.length < 12; node = node.parentElement) {
      const box = node.getBoundingClientRect();
      if (Math.abs(box.left - last.left) <= 1 && Math.abs(box.top - last.top) <= 1 && Math.abs(box.width - last.width) <= 1 && Math.abs(box.height - last.height) <= 1) continue;
      // A container too deep to name by selector cannot be saved, so the outline never steps to it.
      const selector = selectorOf(node);
      if (selector === null) continue;
      chain.push({ name: nameOf(node), selector, rect: rectOf(box) });
      last = box;
    }
    return chain;
  };
  const hitHere = (requestId: number, x: number, y: number, colors: boolean, selector?: string): void => {
    // A hit the viewer already named (a hover, a listed target) answers for that element, not whatever the point lands on.
    let exact: Element | null = null;
    if (selector !== undefined)
      try {
        exact = document.querySelector(selector);
      } catch {
        /* Not a selector in this document. */
      }
    // A named element hidden since it was named is not what is on screen there, so the point answers instead.
    const shown = exact && exact !== document.body && exact !== document.documentElement && exact.checkVisibility({ visibilityProperty: true });
    const element = shown ? exact : pick(document.elementFromPoint(x, y));
    const size = docSize();
    const box = element?.getBoundingClientRect();
    post({
      type: 'hit',
      requestId,
      x: (x + scrollX) / size.width,
      y: (y + scrollY) / size.height,
      name: element ? nameOf(element) : null,
      selector: element ? selectorOf(element) : null,
      color: element ? colorOf(element) : null,
      rect: box ? rectOf(box) : null,
      ...(box && box.width > 0 && box.height > 0 ? { ax: (x - box.left) / box.width, ay: (y - box.top) / box.height } : {}),
      ...(element ? { chain: chainOf(element) } : {}),
      ...(colors ? { palette: palette() } : {}),
    });
  };
  /** Named elements on screen, for Tab and Enter while selecting (D4: "Hover or Tab to an element"). */
  const targetsHere = (): void => {
    const seen = new Set<string>();
    const listed: { at: number; item: { name: string; selector: string; rect: Rect } }[] = [];
    const all = [...document.body.querySelectorAll('h1, h2, h3, h4, h5, h6, button, a, label, input, select, textarea, img, [aria-label], [role], li, article, section, nav, header, footer, aside, form, figure, table')];
    const isControl = (el: Element): boolean => el.matches(CONTROL) || /^(input|textarea|select)$/.test(el.localName);
    // Controls first, so a page of rows and sections never fills the list before its buttons; then page order again.
    for (const at of [...all.keys()].sort((a, b) => Number(!isControl(all[a]!)) - Number(!isControl(all[b]!)))) {
      if (listed.length >= 150) break;
      const el = all[at]!;
      const box = el.getBoundingClientRect();
      if (box.width < 8 || box.height < 8 || box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) continue;
      // Named as itself, with its own selector, so Enter picks exactly this element.
      const name = nameOf(el);
      const key = `${name}|${String(Math.round(box.left))}|${String(Math.round(box.top))}`;
      const selector = selectorOf(el);
      if (seen.has(key) || selector === null) continue;
      seen.add(key);
      listed.push({ at, item: { name, selector, rect: rectOf(box) } });
    }
    post({ type: 'targets', items: listed.sort((a, b) => a.at - b.at).map(({ item }) => item) });
  };
  const layoutHere = (): void => {
    layoutQueued = false;
    const size = docSize();
    post({
      type: 'layout',
      marks: tracked.map((mark) => {
        if (mark.selector !== undefined) {
          let el: Element | null = null;
          try {
            el = document.querySelector(mark.selector);
          } catch {
            /* A selector from another revision. */
          }
          const rect = el ? rectOf(el.getBoundingClientRect()) : null;
          if (rect && typeof mark.ax === 'number' && typeof mark.ay === 'number')
            return { id: mark.id, rect: { left: rect.left + mark.ax * rect.width, top: rect.top + mark.ay * rect.height, width: 0, height: 0 } };
          if (rect || mark.x === undefined) return { id: mark.id, rect };
        }
        return { id: mark.id, rect: { left: (mark.x ?? 0) * size.width - scrollX, top: (mark.y ?? 0) * size.height - scrollY, width: 0, height: 0 } };
      }),
      viewport: { left: 0, top: 0, width: innerWidth, height: innerHeight },
    });
  };
  const queueLayout = (): void => {
    const frame = presentFrame();
    if (frame) {
      frame.contentWindow?.postMessage({ wf: 1, type: 'marks', marks: tracked }, '*');
      return;
    }
    if (layoutQueued || !tracking) return;
    layoutQueued = true;
    requestAnimationFrame(layoutHere);
  };
  window.addEventListener('scroll', queueLayout, { capture: true, passive: true });
  window.addEventListener('resize', queueLayout);
  const annotate = (message: Record<string, unknown>): boolean => {
    const frame = presentFrame();
    if (message['type'] === 'hitTest' && typeof message['requestId'] === 'number' && typeof message['x'] === 'number' && typeof message['y'] === 'number') {
      const { requestId, x, y } = message as { requestId: number; x: number; y: number };
      const colors = message['palette'] === true;
      const selector = typeof message['selector'] === 'string' && message['selector'].length <= 2000 ? message['selector'] : undefined;
      if (frame) {
        const space = frameSpace(frame);
        // The canvas's own chrome (its notes, its toolbar) can sit over the option: that point is not on it.
        if (!space.inside(x, y) || document.elementFromPoint(x, y) !== frame)
          post({ type: 'hit', requestId, miss: true });
        else
          frame.contentWindow?.postMessage(
            { wf: 1, type: 'hitTest', requestId, ...space.point(x, y), palette: colors, ...(selector === undefined ? {} : { selector }) },
            '*',
          );
      } else hitHere(requestId, x, y, colors, selector);
      return true;
    }
    if (message['type'] === 'marks' && Array.isArray(message['marks'])) {
      tracking = true;
      tracked = (message['marks'] as unknown[]).filter(
        (mark): mark is Tracked => typeof mark === 'object' && mark !== null && typeof (mark as Tracked).id === 'number',
      ).slice(0, 500);
      queueLayout();
      return true;
    }
    if (message['type'] === 'targets') {
      if (frame) frame.contentWindow?.postMessage({ wf: 1, type: 'targets' }, '*');
      else targetsHere();
      return true;
    }
    if (message['type'] === 'scroll' && typeof message['dx'] === 'number' && typeof message['dy'] === 'number') {
      const { dx, dy } = message as { dx: number; dy: number };
      const x = typeof message['x'] === 'number' ? message['x'] : 0,
        y = typeof message['y'] === 'number' ? message['y'] : 0;
      if (frame && document.elementFromPoint(x, y) === frame) {
        const space = frameSpace(frame);
        frame.contentWindow?.postMessage({ wf: 1, type: 'scroll', ...space.delta(dx, dy), ...space.point(x, y) }, '*');
      } else {
        // The wheel goes to whatever would scroll under the pointer: an inner pane, or the page.
        let node: Element | null = document.elementFromPoint(x, y);
        for (; node && node !== document.documentElement && node !== document.body; node = node.parentElement) {
          const style = getComputedStyle(node);
          const overflow = `${style.overflow} ${style.overflowY} ${style.overflowX}`;
          if (/auto|scroll/.test(overflow) && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) break;
        }
        if (node && node !== document.documentElement && node !== document.body) node.scrollBy(dx, dy);
        else window.scrollBy(dx, dy);
      }
      return true;
    }
    return false;
  };
  /** Hits and layouts from the presented option, moved into this document's coordinates. */
  const relay = (message: Record<string, unknown>): void => {
    const frame = presentFrame();
    if (!frame) return;
    const space = frameSpace(frame);
    if (message['type'] === 'hit') {
      const rect = message['rect'] as Rect | null | undefined;
      const chain = Array.isArray(message['chain'])
        ? (message['chain'] as ({ name: string; selector: string; rect: Rect | null } | null)[]).map((item) =>
            // The viewer checks each entry; one without a box is passed on as it is, and drops the chain there.
            item?.rect ? { name: item.name, selector: item.selector, rect: space.rect(item.rect) } : item,
          )
        : undefined;
      post({ ...message, ...(rect ? { rect: space.rect(rect) } : {}), ...(chain ? { chain } : {}) });
    }
    if (message['type'] === 'targets' && Array.isArray(message['items'])) {
      const items = (message['items'] as { name: string; selector: string; rect: Rect }[]).map((item) => ({
        name: item.name,
        selector: item.selector,
        rect: space.rect(item.rect),
      }));
      post({ type: 'targets', items });
    }
    if (message['type'] === 'layout' && Array.isArray(message['marks'])) {
      const marks = (message['marks'] as { id: number; rect: Rect | null }[]).map((mark) => ({ id: mark.id, rect: mark.rect ? space.rect(mark.rect) : null }));
      post({ type: 'layout', marks, viewport: space.viewport });
    }
  };

  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'object' || event.data === null) return;
    const message = event.data as Record<string, unknown>;
    if (event.source === window.top && message['wf'] === 1 && message['type'] === 'focus-resume' && focusToken && message['token'] === focusToken) {
      if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
      return;
    }
    if (event.source === parent && message['wf'] === 1 && message['type'] === 'focus-config' && typeof message['token'] === 'string' && message['token'].length <= 100) {
      focusToken = message['token'];
      for (const child of document.querySelectorAll('iframe')) if (child.contentWindow) configureChild(child.contentWindow);
      return;
    }
    if (event.source === parent && message['wf'] === 1 && message['type'] === 'shortcuts') {
      const keys = message['keys'];
      if (!Array.isArray(keys) || keys.length !== 5 || !keys.every((key: unknown) => typeof key === 'string' && normalize(key) === key) || new Set(keys).size !== 5) return;
      toolKeys = keys as string[];
      toolsConfigured = true;
      for (const child of document.querySelectorAll('iframe')) if (child.contentWindow) configureChild(child.contentWindow);
      return;
    }
    if (event.source !== parent && message['wf'] === 1 && (message['type'] === 'hit' || message['type'] === 'layout' || message['type'] === 'targets')) {
      if (event.source === presentFrame()?.contentWindow) relay(message);
      return;
    }
    if (event.source === parent && message['wf'] === 1 && annotate(message)) return;
    if (event.source !== parent) {
      // Escape from an option document does not bubble through an iframe.
      const child = [...document.querySelectorAll('iframe')].some((frame) => frame.contentWindow === event.source);
      if (child && event.source && message['wf'] === 1 && message['type'] === 'ready') {
        configureChild(event.source as Window);
        return;
      }
      if (child && event.source && message['wf'] === 1 && message['type'] === 'document' && typeof message['id'] === 'string') {
        const trail = childHistory.get(event.source) ?? { ids: [], index: -1 };
        const index = trail.ids.indexOf(message['id']);
        if (index >= 0) {
          if (index < trail.index) post({ type: 'back' });
          trail.index = index;
        } else {
          trail.ids = trail.ids.slice(0, trail.index + 1);
          trail.index = trail.ids.push(message['id']) - 1;
        }
        childHistory.set(event.source, trail);
        return;
      }
      if (child && message['wf'] === 1 && message['type'] === 'back') {
        post({ type: 'back' });
        return;
      }
      if (child && message['wf'] === 1 && message['type'] === 'key' && typeof message['key'] === 'string' && toolKeys.includes(message['key'])) {
        post({ type: 'key', key: message['key'] });
        return;
      }
      if (!child || message['wf'] !== 1 || message['type'] !== 'key' || message['key'] !== 'Escape') return;
      if (document.querySelector('#present-view:not([hidden])')) location.replace('#' + location.hash.slice(1).split('/')[0]);
      else post({ type: 'key', key: 'Escape' });
      return;
    }
    if (message['wf'] !== 1 || message['type'] !== 'go' || typeof message['page'] !== 'string') return;
    const page = pages().find((candidate) => candidate.id === message['page']);
    if (!page || (message['option'] !== null && !options(page).some((item) => item.id === message['option']))) return;
    location.replace(
      '#' + encodeURIComponent(page.id) + (typeof message['option'] === 'string' ? '/' + encodeURIComponent(message['option']) : ''),
    );
  });
  window.addEventListener('hashchange', state);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) post({ type: 'document', id: documentId });
  });
  window.addEventListener('canvas:change', state);
  // Let the option clear search or close its own menu first. Only an unused Escape bubbles
  // past its document to the window. Remember open engine UI even if a handler hides it.
  const localEscapes = new WeakSet<KeyboardEvent>();
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || localEscapes.has(event)) return;
    post({ type: 'key', key: 'Escape' });
  });
  // #318: saved viewer assignments win over the engine's document-level commands.
  // Window capture runs first even when the engine registered its listener before this bridge.
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (document.querySelector('#present-view:not([hidden]), #pages-menu:not([hidden]), dialog[open]')) localEscapes.add(event);
      return;
    }
    const key = fromEvent(event, true);
    if (!toolsConfigured || !key || !toolKeys.includes(key) || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) post({ type: 'key', key });
  }, true);
  // On a canvas board, each option page repaints on every scroll step unless the compositor holds it in a layer of its own.
  const onBoard = (): void => {
    if (!document.querySelector('#stage')) return;
    const layers = document.createElement('style');
    layers.textContent = '#stage .frame { will-change: transform; } #stage.wf-zoomed-in .frame { will-change: auto; }' +
      // Wayfinder owns feedback. Keep board notes, but suppress the legacy presentation sidebar and its toggle,
      // including in canvases served from older prototype branches.
      ' #present-view #side-note, #present-view #notes { display: none !important; }';
    document.head.append(layers);
  };
  // Waiting for load also waits for every option iframe and its network requests.
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', ready);
  else ready();
  onBoard();
}

export const CANVAS_BRIDGE_SCRIPT = `;(${canvasBridge.toString()})(${normalizeShortcut.toString()}, ${shortcutFromEvent.toString()});`;

/** Board srcdoc options need focus reporting without adding history or keyboard routing. */
function canvasOptionFocusBridge(): void {
  let token: string | null = null;
  let focusTarget: HTMLElement | null = null;
  document.addEventListener('focusin', event => {
    const target = event.target as HTMLElement | null;
    if (target && target !== document.body && target !== document.documentElement && typeof target.focus === 'function') focusTarget = target;
  }, true);
  const configure = (child: Window): void => { if (token) child.postMessage({ wf: 1, type: 'focus-config', token }, '*'); };
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    if (typeof event.data !== 'object' || event.data === null) return;
    const data = event.data as Record<string, unknown>;
    if (event.source === window.top && data['wf'] === 1 && data['type'] === 'focus-resume' && token && data['token'] === token) {
      if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
      return;
    }
    if (event.source === parent && data['wf'] === 1 && data['type'] === 'focus-config' && typeof data['token'] === 'string') {
      token = data['token'];
      for (const frame of document.querySelectorAll('iframe')) if (frame.contentWindow) configure(frame.contentWindow);
    }
    if (data['wf'] === 1 && data['type'] === 'ready') {
      for (const frame of document.querySelectorAll('iframe')) if (frame.contentWindow && frame.contentWindow === event.source) configure(frame.contentWindow);
    }
  });
  document.addEventListener('load', event => { if (event.target instanceof HTMLIFrameElement && event.target.contentWindow) configure(event.target.contentWindow); }, true);
  document.addEventListener('pointerdown', event => {
    if (token && event.isTrusted) window.top?.postMessage({ wf: 1, type: 'focus-entry', token, at: Date.now() }, '*');
  }, true);
  window.addEventListener('blur', () => { if (token) window.top?.postMessage({ wf: 1, type: 'focus-leave', token }, '*'); });
  parent.postMessage({ wf: 1, type: 'ready' }, '*');
}
export const CANVAS_OPTION_FOCUS_SCRIPT = `;(${canvasOptionFocusBridge.toString()})();`;

/** Tiles are pictures, not interactive documents. Their scripts must not move keyboard focus. */
export const PREVIEW_FOCUS_GUARD = `if (window.name === 'wayfinder-preview') { HTMLElement.prototype.focus = function () {}; window.focus = function () {}; }`;

/**
 * Runs in the engine's own document, in place of its `stage.style.zoom = …`. CSS zoom lays out every embedded
 * option again on each step; a scale transform only repaints them. The transform leaves the layout box at full
 * size, so while zoomed out the margins pull the scrollable area in to the scaled size, as CSS zoom did.
 */
function stageZoom(stage: HTMLElement, zoom: number): void {
  const hold = (level: number): void => {
    stage.style.marginRight = level < 1 ? `${String((level - 1) * stage.offsetWidth)}px` : '';
    stage.style.marginBottom = level < 1 ? `${String((level - 1) * stage.offsetHeight)}px` : '';
  };
  stage.dataset['wfZoom'] = String(zoom);
  stage.style.zoom = '';
  stage.style.transformOrigin = '0 0';
  stage.style.transform = zoom === 1 ? '' : `scale(${String(zoom)})`;
  hold(zoom);
  // A layer keeps the scale it was rastered at, so zoomed in the pages would go soft. They are held in layers (for smooth panning)
  // only while zoomed out or at 100%, where a stale raster is at worst scaled down.
  stage.classList.toggle('wf-zoomed-in', zoom > 1);
  // Options report their height as they load, which changes the size the margins are taken from.
  if (stage.dataset['wfZoomWatch'] === undefined) {
    stage.dataset['wfZoomWatch'] = '';
    new ResizeObserver(() => hold(Number(stage.dataset['wfZoom']))).observe(stage);
  }
}
/** The engine line that sets the zoom is the same in every copied engine. */
const ENGINE_ZOOM = /\$\('stage'\)\.style\.zoom\s*=\s*String\(state\.zoom\);/;

/** Old copied engines assign location.hash. Replace that assignment without changing repo files. */
export function viewerPrototypeBytes(file: string, bytes: Buffer): Buffer {
  if (/(?:^|\/)canvas\.js$/.test(file)) {
    const replacementNavigation = `function loadFrame(frame, item, present) {
      if (present && frame.contentWindow) {
        if (item.kind === 'page') frame.contentWindow.location.replace(pageSrc(item));
        else {
          const html = srcdoc(item, present).replace(/<head([^>]*)>/i, '<head$1><base href="' + esc(location.href) + '">');
          const bridge = '<script>' + ${JSON.stringify(CANVAS_BRIDGE_SCRIPT)} + '<' + '/script>';
          frame.contentWindow.location.replace('data:text/html;charset=utf-8,' + encodeURIComponent(html + bridge));
        }
        return;
      }`;
    const source = bytes
      .toString('utf8')
      .replace(/\blocation\.hash\s*=\s*([^;\n]+);/g, "location.replace('#' + ($1));")
      // The nested presentation document shares the browser's joint history too.
      .replace(/function loadFrame\(frame, item, present\)\s*\{/, () => replacementNavigation)
      // Composed option documents do not pass through the HTML response wrapper.
      .replace('frame.srcdoc = srcdoc(item, present);', () => `frame.srcdoc = srcdoc(item, present) + '<script>' + ${JSON.stringify(CANVAS_OPTION_FOCUS_SCRIPT)} + '<' + '/script>';`)
      .replace(ENGINE_ZOOM, () => `stageZoom($('stage'), state.zoom);`);
    return Buffer.from(ENGINE_ZOOM.test(bytes.toString('utf8')) ? `const stageZoom = ${stageZoom.toString()};\n${source}` : source);
  }
  if (!/\.html?$/i.test(file)) return bytes;
  const script = `<script>${CANVAS_BRIDGE_SCRIPT}</script>`;
  const original = bytes.toString('utf8');
  const guard = `<script>${PREVIEW_FOCUS_GUARD}</script>`;
  const html = /<head\b[^>]*>/i.test(original)
    ? original.replace(/<head([^>]*)>/i, `<head$1>${guard}`)
    : original.replace(/^(\s*<!doctype[^>]*>)?/i, `$&${guard}`);
  return Buffer.from(/<\/body>/i.test(html) ? html.replace(/<\/body>/i, script + '</body>') : html + script);
}
