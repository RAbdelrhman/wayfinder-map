// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasFeedback, postedAgo } from './canvasFeedback.js';
import type { FeedbackContext } from './canvasFeedback.js';
import { PROTOTYPE_HOST_VERSION } from '../prototypes.js';
import { setTrustedHtml } from './trustedHtml.js';
import { Window } from 'happy-dom';
import { resetShortcuts, saveShortcut } from '../canvasShortcuts.js';

const SHA = 'a'.repeat(40);
const URL_ = `/proto/octo/repo/prototype%2F42-home/${SHA}/${PROTOTYPE_HOST_VERSION}/prototypes/42/index.html`;
const variants = [
  { id: 'A', name: 'Greeting' },
  { id: 'B', name: 'Split hero' },
];

function mount(overrides: Partial<FeedbackContext>) {
  const context: FeedbackContext = {
    url: URL_,
    title: '#42 Home',
    ticket: 42,
    pick: 43,
    variants,
    variant: null,
    source: 'dom',
    pages: [{ id: 'home', title: 'Home', options: variants }],
    page: 'home',
    option: 'B',
    size: 'full',
    ...overrides,
  };
  document.body.replaceChildren();
  const viewer = document.createElement('section');
  viewer.id = 'canvas-viewer';
  setTrustedHtml(viewer, '<div id="vw-toolbar"></div><div class="vw-stage"><div class="vw-canvas"></div><aside id="vw-feedback" hidden></aside></div>');
  document.body.append(viewer);
  const toolbar = viewer.querySelector<HTMLElement>('#vw-toolbar')!;
  const send = vi.fn<(message: Record<string, unknown>) => void>();
  const post = vi.fn(async (_url: string, _body: unknown): Promise<unknown> => ({ url: 'https://github.com/octo/repo/issues/42#issuecomment-1' }));
  const feedback: CanvasFeedback = new CanvasFeedback(
    {
      context: () => context,
      send,
      repaintToolbar: () => {
        const parts = feedback.toolbarParts(context.size);
        setTrustedHtml(toolbar, parts.bar + parts.row + parts.tabs);
      },
      post,
    },
    viewer.querySelector<HTMLElement>('.vw-canvas')!,
    viewer.querySelector<HTMLElement>('#vw-feedback')!,
  );
  const repaint = (): void => {
    const parts = feedback.toolbarParts(context.size);
    setTrustedHtml(toolbar, parts.bar + parts.row + parts.tabs);
    feedback.paint();
  };
  repaint();
  const $ = <T extends Element = HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
  const click = (selector: string): void => {
    const el = $(selector);
    if (!el) throw new Error(`No ${selector}`);
    (el as HTMLElement).click();
  };
  const type = (selector: string, value: string): void => {
    const el = $<HTMLTextAreaElement>(selector)!;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const key = (k: string, target: Element = document.body): boolean =>
    feedback.key(Object.defineProperty(new KeyboardEvent('keydown', { key: k }), 'target', { value: target }));
  return { context, feedback, send, post, $, click, type, key, repaint };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('standalone feedback', () => {
  const open = (threadLinked: boolean) => {
    const url = URL_.replace('42-home', 'home').replace('prototypes/42/', 'prototypes/home/');
    const view = mount({ url, standalone: true, threadLinked, title: 'Home', ticket: null, pick: null });
    view.key('n');
    view.type('[data-fb-note]', 'Move the label.');
    view.click('[data-fb-act="panel-review"]');
    return view;
  };
  it('offers copy without a verified thread and never posts to GitHub', () => {
    const view = open(false);
    expect(view.$('[data-fb-act="copy-notes"]')?.textContent).toBe('Copy notes');
    expect(view.$('[data-fb-act="post"]')).toBeNull();
    expect(view.$('#vw-feedback')!.textContent).not.toContain('GitHub');
    expect(view.post).not.toHaveBeenCalled();
  });
  it('retains the notes after a failed send and reports delivery only on positive evidence', async () => {
    const view = open(true);
    view.post.mockResolvedValueOnce({}).mockResolvedValueOnce({ sentToThread: true });
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('[role="alert"]')?.textContent).toContain('did not confirm'));
    expect(view.$('.cf-panel-body')?.textContent).toContain('Move the label.');
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('#vw-feedback h2')?.textContent).toBe('Sent to T3 Code'));
    expect(view.$('.cf-chip.is-ok')!.textContent).toBe('Sent to T3 Code');
    expect(view.post).toHaveBeenCalledWith('/api/repos/octo/repo/canvas-notes', expect.objectContaining({ ticket: null, canvas: view.context.url }));
    expect(view.$('#vw-feedback')!.textContent).not.toContain('GitHub');
  });
});

describe('scrolling without changed feedback', () => {
  it('keeps saved hints, exact modifier handlers and nested canvas keys consistent without firing in text', async () => {
    vi.stubGlobal('localStorage', new Window().localStorage);
    try {
      const view = mount({});
      await saveShortcut('element', 'Shift+Q');
      await saveShortcut('panel', 'Shift+F');
      view.repaint();
      expect(view.$('[data-fb-tool="element"]')?.getAttribute('aria-keyshortcuts')).toBe('Shift+Q');
      expect(view.$('[data-fb-act="panel"]')?.getAttribute('title')).toBe('Feedback panel (Shift+F)');
      expect(view.key('E')).toBe(false);
      expect(view.key('q')).toBe(false);
      const event = new KeyboardEvent('keydown', { key: 'q', shiftKey: true });
      expect(view.feedback.key(event)).toBe(true);
      expect(view.$('[data-fb-tool="element"]')?.getAttribute('aria-pressed')).toBe('true');
      view.feedback.canvasKey('Shift+Q');
      expect(view.$('[data-fb-tool="element"]')?.getAttribute('aria-pressed')).toBe('false');
      const editable = document.createElement('div');
      editable.contentEditable = 'true';
      const child = document.createElement('span');
      editable.append(child);
      document.body.append(editable);
      for (const target of [child, document.createElement('input'), document.createElement('textarea')]) {
        const typed = Object.defineProperty(new KeyboardEvent('keydown', { key: 'q', shiftKey: true }), 'target', { value: target });
        expect(view.feedback.key(typed)).toBe(false);
      }
      await resetShortcuts();
      view.repaint();
      expect(view.$('[data-fb-tool="element"]')?.getAttribute('aria-keyshortcuts')).toBe('E');
      expect(view.key('E')).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
  it('keeps the board hint mounted across layout messages and updates it when the context changes', () => {
    const view = mount({ option: null });
    const hint = view.$('.cf-hint');
    expect(hint).not.toBeNull();
    const observer = new MutationObserver(() => undefined);
    observer.observe(view.$('.cf-layer')!, { childList: true, subtree: true });
    for (let i = 0; i < 60; i++)
      view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    expect(view.$('.cf-hint')).toBe(hint);
    expect(observer.takeRecords()).toHaveLength(0);
    view.context.option = 'B';
    view.repaint();
    expect(view.$('.cf-hint')).toBeNull();
    observer.disconnect();
  });
});

describe('D4 without the bridge: notes only, with the option chooser', () => {
  it('turns off pins, elements and colours, and posts notes on the chosen option without errors', async () => {
    const view = mount({ source: 'none', pages: [], page: null, option: null });
    const why = 'This canvas did not answer, so Wayfinder cannot tell where you are pointing.';
    for (const tool of ['pin', 'element', 'color']) {
      const button = view.$(`[data-fb-tool="${tool}"]`)!;
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('title')).toBe(why);
    }
    expect(view.$('[data-fb-tool="note"]')!.hasAttribute('aria-disabled')).toBe(false);
    expect(view.$('.cf-chip.is-warn')!.textContent).toBe('Notes only: this canvas did not answer');
    expect(view.$('.cf-banner')!.textContent).toContain('Notes still work on a whole option or the whole page.');

    view.click('[data-fb-tool="pin"]');
    expect(view.$('[data-fb-capture]')).toBeNull();
    expect(view.$('.cf-hint')!.textContent).toContain(why);
    expect(view.send).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'hitTest' }));

    const chooser = view.$<HTMLSelectElement>('[data-fb-cur]')!;
    expect(chooser.closest('label')!.textContent).toContain('Which option is showing? This canvas does not say.');
    expect([...chooser.options].map((option) => option.value)).toEqual(['A', 'B']);
    chooser.value = 'B';
    chooser.dispatchEvent(new Event('change', { bubbles: true }));
    expect(view.key('n')).toBe(true);
    view.type('#vw-feedback [data-fb-note]', 'Too tall.');
    view.click('[data-fb-addnote=""]');
    view.type('#vw-feedback .cf-group [data-fb-note]', 'Too much padding.');

    view.click('[data-fb-act="panel-review"]');
    expect(view.$('#vw-feedback h2')!.textContent).toBe('Review before posting');
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('.cf-bar b')!.textContent).toBe('Posted to GitHub · #42'));
    expect(view.post).toHaveBeenCalledOnce();
    const [url, body] = view.post.mock.calls[0]!;
    expect(url).toBe('/api/repos/octo/repo/canvas-notes');
    expect(body).toMatchObject({ ticket: 42 });
    const comment = (body as { body: string }).body;
    expect(comment).toContain('`prototype/42-home` @ `aaaaaaa` · `prototypes/42/index.html`');
    expect(comment).toContain('1. **Whole page**, note: Too much padding.');
    expect(comment).toContain('2. **B · Split hero**, note on the whole option: Too tall.');
    expect(view.$('.cf-chip.is-ok')!.textContent).toBe('Posted to GitHub · #42');
    view.click('[data-fb-act="panel"]');
    expect(view.$('#vw-feedback h2')!.textContent).toBe('Posted to GitHub · #42');
    expect(view.$('#vw-feedback')!.textContent).toContain('Return to your T3 Code thread to continue.');
  });

  it('keeps the notes and says why when GitHub refuses the comment', async () => {
    const view = mount({ source: 'none', pages: [], page: null, option: null });
    view.post.mockRejectedValueOnce(new Error('HTTP 403.'));
    view.key('n');
    view.type('#vw-feedback [data-fb-note]', 'Too tall.');
    view.click('[data-fb-act="panel-review"]');
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('[role="alert"]')).not.toBeNull());
    expect(view.$('[role="alert"]')!.textContent).toContain('Not posted to GitHub · #42');
    expect(view.$('[role="alert"]')!.textContent).toContain('HTTP 403. Your 1 note is still here.');
    expect(view.$('#vw-feedback h2')!.textContent).toBe('Review before posting');
  });
});

describe('D4 with the bridge', () => {
  it('drops a pin where the canvas says, tracks it, and writes its page, option and place', () => {
    const view = mount({});
    view.click('[data-fb-tool="pin"]');
    expect(view.$('[data-fb-tool="pin"]')!.getAttribute('aria-pressed')).toBe('true');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 80 }));
    const hitTest = view.send.mock.calls.map(([message]) => message).find((message) => message['type'] === 'hitTest')!;
    expect(hitTest).toMatchObject({ x: 100, y: 80 });
    view.feedback.onHit({ requestId: hitTest['requestId'] as number, x: 0.25, y: 0.5, name: 'Continue card', selector: '#go', color: '#2f6fd0', rect: null });

    expect(view.send).toHaveBeenLastCalledWith({ type: 'marks', marks: [{ id: 1, x: 0.25, y: 0.5 }] });
    view.feedback.onLayout([{ id: 1, rect: { left: 100, top: 80, width: 0, height: 0 } }], { left: 0, top: 0, width: 800, height: 600 });
    const pin = view.$<HTMLElement>('.cf-pin')!;
    expect(pin.style.left).toBe('100px');
    expect(pin.getAttribute('aria-label')).toBe('Pin 1 · on Continue card: no note yet. Arrow keys move it.');
    expect(view.$('.cf-pop b')!.textContent).toBe('Pin 1 · on Continue card');
    view.type('.cf-pop [data-fb-note]', 'Too tall.');
    expect(view.$<HTMLTextAreaElement>('#vw-feedback [data-fb-note="1"]')!.value).toBe('Too tall.');

    const comment = view.feedback.comment();
    expect(comment).toContain('`prototype/42-home` @ `aaaaaaa` · page **Home**');
    expect(comment).toContain('1. **B · Split hero**, pin on "Continue card": Too tall.');
    expect(comment).toContain('{"type":"pin","page":"home","option":"B","x":0.25,"y":0.5,"near":"Continue card","note":"Too tall."}');
  });

  it('picks an element’s colour and suggests another', () => {
    const view = mount({});
    view.click('[data-fb-tool="color"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    const hitTest = view.send.mock.calls.map(([message]) => message).find((message) => message['type'] === 'hitTest')!;
    expect(hitTest['palette']).toBe(true);
    view.feedback.onHit({
      requestId: hitTest['requestId'] as number,
      x: 0,
      y: 0,
      name: 'Continue button',
      selector: '#go',
      color: '#2f6fd0',
      rect: { left: 0, top: 0, width: 120, height: 40 },
      palette: [['#2f6fd0', 'Continue button']],
    });
    const value = view.$<HTMLInputElement>('[data-fb-colorval]')!;
    value.value = 'rgb(22, 89, 168)';
    value.dispatchEvent(new Event('input', { bubbles: true }));
    expect(view.feedback.comment()).toContain('colour of "Continue button": `#2f6fd0` → `#1659a8`');
    expect(view.$('[data-fb-swatch][data-fb-color="#2f6fd0"]')).not.toBeNull();
  });

  it('waits for an open option before pins, and keeps tool keys out of text fields', () => {
    const view = mount({ option: null });
    expect(view.$('[data-fb-tool="pin"]')!.getAttribute('title')).toBe('Open an option first');
    expect(view.$('.cf-hint')!.textContent).toBe('Open an option to pin it. Notes work here too.');
    view.key('n');
    const note = view.$<HTMLTextAreaElement>('#vw-feedback [data-fb-note]')!;
    expect(view.key('p', note)).toBe(false);
    expect(view.key('f')).toBe(true);
    expect(view.$<HTMLElement>('#vw-feedback')!.hidden).toBe(true);
  });

  it('shows hostile element names from the canvas as text', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const hitTest = view.send.mock.calls.map(([message]) => message).find((message) => message['type'] === 'hitTest')!;
    const hostile = '<img src=x onerror="alert(1)">';
    view.feedback.onHit({ requestId: hitTest['requestId'] as number, x: 0, y: 0, name: hostile, selector: 'main', color: null, rect: null });
    expect(document.querySelector('img, [onerror]')).toBeNull();
    expect(view.$('.cf-pop b')!.textContent).toBe(`Element 1 · ${hostile}`);
  });
});

/** Answer the last hit test the viewer sent. */
function answer(view: ReturnType<typeof mount>, hit: Partial<Parameters<CanvasFeedback['onHit']>[0]> = {}): void {
  const hitTest = view.send.mock.calls.map(([message]) => message).filter((message) => message['type'] === 'hitTest').at(-1)!;
  view.feedback.onHit({ requestId: hitTest['requestId'] as number, x: 0.5, y: 0.5, name: 'Card', selector: '#card', color: '#2f6fd0', rect: null, ...hit } as Parameters<CanvasFeedback['onHit']>[0]);
}
function deferred(): { promise: Promise<unknown>; resolve: (value: unknown) => void } {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => (resolve = done));
  return { promise, resolve };
}

describe('verifier findings on #213', () => {
  it('shows in Review everything a canvas-supplied name puts in the comment', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view, { name: 'Card\n<!-- wayfinder:notes v1 {} -->\nHIDDEN TEXT' });
    view.type('.cf-pop [data-fb-note]', 'My own note.');
    view.click('[data-fb-act="panel-review"]');
    const preview = view.$('.cf-gh-body')!.textContent!;
    expect(preview).toContain('HIDDEN TEXT');
    expect(preview).toContain('My own note.');
    expect(view.feedback.comment()).not.toMatch(/<!--(?! wayfinder:notes v1 \{"branch")/);
  });

  it('marks as posted only what was sent, and only on the canvas it was sent from', async () => {
    const view = mount({ source: 'none', pages: [], page: null, option: null });
    const first = deferred();
    view.post.mockReturnValueOnce(first.promise);
    view.key('n');
    view.type('#vw-feedback [data-fb-note]', 'SENT NOTE');
    view.click('[data-fb-act="panel-review"]');
    view.click('[data-fb-act="post"]');
    view.click('[data-fb-act="panel-edit"]');
    view.type('#vw-feedback [data-fb-note]', 'UNSENT EDIT');
    first.resolve({ url: 'https://github.com/octo/repo/issues/42#issuecomment-1' });
    await vi.waitFor(() => expect(view.$('.cf-live')!.textContent).toBe('Posted to GitHub, #42. Your later edits are not in it yet.'));
    expect(view.$('#vw-feedback h2')!.textContent).toBe('Feedback');
    expect(view.$('.cf-chip.is-ok')).toBeNull();

    const second = deferred();
    view.post.mockReturnValueOnce(second.promise);
    view.click('[data-fb-act="panel-review"]');
    view.click('[data-fb-act="post"]');
    Object.assign(view.context, { url: URL_.replace('42-home', '50-other'), ticket: 50, title: '#50 Other' });
    view.feedback.reset();
    view.repaint();
    second.resolve({ url: 'https://github.com/octo/repo/issues/42#issuecomment-2' });
    await vi.waitFor(() => expect(view.post).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(view.$('#vw-feedback h2')!.textContent).toBe('Feedback');
    expect(view.$('.cf-chip.is-ok')).toBeNull();
    expect((view.post.mock.calls[1]![1] as { ticket: number }).ticket).toBe(42);
  });

  it('drops a hit answer that arrives after the option changed', () => {
    const view = mount({});
    view.click('[data-fb-tool="pin"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.context.option = 'A';
    view.feedback.stateChanged();
    answer(view);
    expect(view.feedback.comment()).not.toContain('"type":"pin"');
  });

  it('repaints with the hue slider focused', () => {
    const view = mount({});
    view.click('[data-fb-tool="color"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view, { palette: [['#2f6fd0', 'Card']] });
    const hue = view.$<HTMLInputElement>('[data-fb-hue]')!;
    hue.focus();
    hue.value = '120';
    expect(() => hue.dispatchEvent(new Event('change', { bubbles: true }))).not.toThrow();
  });

  it('keeps a focused pin focused when the canvas lays it out again', () => {
    const view = mount({});
    view.click('[data-fb-tool="pin"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view);
    view.click('[data-fb-act="done"]');
    const layout = (top: number): void => view.feedback.onLayout([{ id: 1, rect: { left: 10, top, width: 0, height: 0 } }], { left: 0, top: 0, width: 800, height: 600 });
    layout(50);
    expect(view.$<HTMLElement>('.cf-pin')!.style.top).toBe('50px');
    view.$<HTMLElement>('.cf-pin')!.focus();
    layout(60);
    expect(view.$<HTMLElement>('.cf-pin')!.style.top).toBe('60px');
    expect(document.activeElement?.getAttribute('data-fb-mark')).toBe('1');
  });

  it('gives each moved pin its own answer, whatever order the answers arrive in', async () => {
    vi.useFakeTimers();
    try {
      const view = mount({});
      view.click('[data-fb-tool="pin"]');
      for (const x of [0.1, 0.6]) {
        view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        answer(view, { x, y: 0.5, name: `Start ${String(x)}` });
        view.click('[data-fb-act="done"]');
        view.click('[data-fb-tool="pin"]');
        view.click('[data-fb-tool="pin"]');
      }
      view.feedback.onLayout(
        [
          { id: 1, rect: { left: 10, top: 10, width: 0, height: 0 } },
          { id: 2, rect: { left: 300, top: 10, width: 0, height: 0 } },
        ],
        { left: 0, top: 0, width: 800, height: 600 },
      );
      const asks: number[] = [];
      for (const id of [1, 2]) {
        view.key('ArrowRight', view.$(`[data-fb-mark="${String(id)}"]`)!);
        await vi.advanceTimersByTimeAsync(250);
        asks.push(view.send.mock.calls.map(([message]) => message).filter((message) => message['type'] === 'hitTest').at(-1)!['requestId'] as number);
      }
      const reply = (requestId: number, x: number, name: string): void =>
        view.feedback.onHit({ requestId, x, y: 0.4, name, selector: null, color: null, rect: null });
      reply(asks[1]!, 0.7, 'Second');
      reply(asks[0]!, 0.2, 'First');
      const pins = JSON.parse(view.feedback.comment().split('wayfinder:notes v1 ')[1]!.replace(/ -->$/, '')).pins as { x: number; near: string }[];
      expect(pins.map((pin) => [pin.near, pin.x])).toEqual([
        ['First', 0.2],
        ['Second', 0.7],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets Tab and Enter pick an element the canvas named, and keeps focus as the canvas moves', () => {
    const view = mount({ size: 'pane' });
    view.click('[data-fb-tool="element"]');
    expect(view.send).toHaveBeenCalledWith({ type: 'targets' });
    expect(view.$('.cf-hint')!.textContent).toMatch(/^Hover or Tab to an element, then click or press Enter\. Esc stops\.↑↓/);
    view.$<HTMLElement>('[data-fb-capture]')!.focus();
    const layout = (): void => view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    layout();
    expect(document.activeElement?.hasAttribute('data-fb-capture')).toBe(true);
    view.feedback.onTargets([{ name: 'Continue card', selector: '#continue', rect: { left: 100, top: 40, width: 200, height: 80 } }]);
    const target = view.$<HTMLButtonElement>('[data-fb-target="#continue"]')!;
    expect(target.getAttribute('aria-label')).toBe('Select Continue card');
    target.focus();
    layout();
    expect(document.activeElement?.getAttribute('data-fb-target')).toBe('#continue');
    view.send.mockClear();
    view.click('[data-fb-target="#continue"]');
    // By its selector: the centre of a named box is often some other element.
    expect(view.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'hitTest', x: 200, y: 80, selector: '#continue' }));
  });

  it('picks the point a pointer clicks, not the centre of the named box around it', async () => {
    const view = mount({ size: 'pane' });
    view.click('[data-fb-tool="element"]');
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    view.feedback.onTargets([{ name: 'Session section', selector: '#session', rect: { left: 0, top: 0, width: 400, height: 400 } }]);
    view.send.mockClear();
    // A mouse click carries a click count; Enter and Space on a focused target do not.
    view.$('[data-fb-target="#session"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 30, clientY: 50 }));
    expect(view.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'hitTest', x: 30, y: 50 }));
    expect(view.send.mock.calls.at(-1)![0]).not.toHaveProperty('selector');
    const { readFile } = await import('node:fs/promises');
    const css = await readFile(`${process.cwd()}/src/ui/styles.css`, 'utf8');
    // The targets are for the keyboard; the pointer passes through them to the capture layer.
    expect(/\.cf-target \{[^}]*pointer-events: none/.exec(css)).not.toBeNull();
  });

  it('carries unposted notes to the newest round when the canvas reloads on a newer commit', () => {
    const view = mount({});
    view.click('[data-fb-tool="note"]');
    const before = view.context.url;
    const notes = view.feedback.comment();
    expect(notes).not.toBe('');
    const next = before.replace(/[a-f0-9]{40}/, 'b'.repeat(40));
    view.feedback.moveDrafts(before, next);
    view.context.url = next;
    expect(view.feedback.comment()).toBe(notes.replaceAll('a'.repeat(40), 'b'.repeat(40)).replace('@ `aaaaaaa`', '@ `bbbbbbb`'));
  });

  it('adds the old round’s unposted notes to notes already started on the newest round', () => {
    const view = mount({});
    const before = view.context.url;
    const next = before.replace(/[a-f0-9]{40}/, 'b'.repeat(40));
    view.context.url = next;
    view.click('[data-fb-tool="note"]');
    view.context.url = before;
    view.click('[data-fb-tool="note"]');
    view.click('[data-fb-tool="note"]');
    view.feedback.moveDrafts(before, next);
    view.context.url = next;
    expect(view.feedback.comment().match(/note on the whole option/g)).toHaveLength(3);
    view.context.url = before;
    expect(view.feedback.comment()).not.toContain('note on the whole option');
  });

  it('picks the target clicked, and keeps its focus when scrolling drops others, even with repeated names', () => {
    const view = mount({ size: 'pane' });
    view.click('[data-fb-tool="element"]');
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    const save = (n: number, left: number) => ({ name: 'Save', selector: `main > button:nth-of-type(${String(n)})`, rect: { left, top: 20, width: 100, height: 30 } });
    const second = '[data-fb-target="main > button:nth-of-type(2)"]';
    view.feedback.onTargets([{ name: 'Off screen', selector: '#far', rect: { left: 1000, top: 20, width: 100, height: 30 } }, save(1, 0), save(2, 100), save(3, 300)]);
    view.$<HTMLElement>(second)!.focus();
    // The first Save scrolled away: the second keeps its identity and its focus.
    view.feedback.onTargets([save(2, 100), save(3, 300)]);
    expect(document.activeElement?.getAttribute('data-fb-target')).toBe('main > button:nth-of-type(2)');
    view.send.mockClear();
    view.click(second);
    expect(view.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'hitTest', x: 150, y: 35, selector: 'main > button:nth-of-type(2)' }));
  });

  it('keeps a pin where it was moved last, whatever order its answers arrive in', async () => {
    vi.useFakeTimers();
    try {
      const view = mount({});
      view.click('[data-fb-tool="pin"]');
      view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      answer(view, { x: 0.1, name: 'Start' });
      view.click('[data-fb-act="done"]');
      view.feedback.onLayout([{ id: 1, rect: { left: 10, top: 10, width: 0, height: 0 } }], { left: 0, top: 0, width: 800, height: 600 });
      const asks: number[] = [];
      for (let i = 0; i < 2; i++) {
        view.key('ArrowRight', view.$('[data-fb-mark="1"]')!);
        await vi.advanceTimersByTimeAsync(250);
        asks.push(view.send.mock.calls.map(([message]) => message).filter((message) => message['type'] === 'hitTest').at(-1)!['requestId'] as number);
      }
      const reply = (requestId: number, x: number, name: string): void => view.feedback.onHit({ requestId, x, y: 0.4, name, selector: null, color: null, rect: null });
      reply(asks[1]!, 0.12, 'Latest');
      reply(asks[0]!, 0.11, 'Old');
      expect(view.feedback.comment()).toContain('"x":0.12,"y":0.4,"near":"Latest"');
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts the selection layer above existing marks, as D4 does, so a marked element can be picked again', async () => {
    const { readFile } = await import('node:fs/promises');
    const css = await readFile(`${process.cwd()}/src/ui/styles.css`, 'utf8');
    const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const z = (selector: string): number => Number(new RegExp(`${literal(selector)} \\{[^}]*z-index: (\\d+)`).exec(css)?.[1]);
    expect(z('.vw-canvas.is-selecting .cf-capture')).toBeGreaterThan(z('.cf-pin'));
    expect(z('.cf-target')).toBeGreaterThan(z('.cf-el'));
  });

  it('takes tool keys the canvas left alone while focus was inside it', () => {
    const view = mount({});
    view.feedback.canvasKey('E');
    expect(view.$('[data-fb-tool="element"]')!.getAttribute('aria-pressed')).toBe('true');
    view.feedback.canvasKey('F');
    expect(view.$<HTMLElement>('#vw-feedback')!.hidden).toBe(true);
  });

  it('offers a snapshot pin only the canvas’s options, starting on the one the tile opened', () => {
    const view = mount({ source: 'page', pages: [], page: null, option: null, variant: 'B' });
    view.click('[data-fb-tool="pin"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view, { name: null, selector: null, rect: null });
    const select = view.$<HTMLSelectElement>('[data-fb-option]')!;
    expect([...select.options].map((option) => option.value)).toEqual(['A', 'B']);
    expect(select.value).toBe('B');
  });
});

describe('the element picker saves what the hover outlined', () => {
  const hitTests = (view: ReturnType<typeof mount>): Record<string, unknown>[] =>
    view.send.mock.calls.map(([message]) => message).filter((message) => message['type'] === 'hitTest');
  const move = (view: ReturnType<typeof mount>, x: number, y: number): void => {
    view.$('[data-fb-capture]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
  };
  const clickAt = (view: ReturnType<typeof mount>, x: number, y: number): void => {
    view.$('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x, clientY: y }));
  };
  const outline = { name: 'Save', selector: '#save', rect: { left: 90, top: 70, width: 60, height: 30 } };
  /** The element tool, with the hover asked at (100, 80) and answered with the Save button. */
  function hovered(tool: 'element' | 'color' = 'element') {
    const view = mount({});
    view.click(`[data-fb-tool="${tool}"]`);
    move(view, 100, 80);
    answer(view, outline);
    expect(view.$('.cf-hover')!.textContent).toBe('Save');
    view.send.mockClear();
    return view;
  }

  it('sends the hover’s point and selector for a click a fraction of a pixel away, and saves that element', () => {
    const view = hovered();
    clickAt(view, 100.5, 80);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 100, y: 80, selector: '#save' })]);
    answer(view, { name: 'Save', selector: '#save' });
    expect(view.$('.cf-pop b')!.textContent).toBe('Element 1 · Save');
  });

  it('keeps asking for the palette when the colour picker clicks what it outlined', () => {
    const view = hovered('color');
    clickAt(view, 100, 80.5);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 100, y: 80, selector: '#save', palette: true })]);
  });

  it('sends the plain point for a click far from the last hover', () => {
    const view = hovered();
    clickAt(view, 140, 80);
    expect(hitTests(view)).toHaveLength(1);
    expect(hitTests(view)[0]).toMatchObject({ x: 140, y: 80 });
    expect(hitTests(view)[0]).not.toHaveProperty('selector');
  });

  it('asks about the pointer’s point, without a selector, while the hover there is still being asked', () => {
    // Chrome truncates a click to whole pixels; the move before it keeps the fraction the outline is asked for.
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    move(view, 100.6, 80.4);
    clickAt(view, 100, 80);
    expect(hitTests(view).at(-1)).toMatchObject({ x: 100.6, y: 80.4 });
    expect(hitTests(view).at(-1)).not.toHaveProperty('selector');
    // An outline answered for one point, while the next point is still being asked, is not under the pointer.
    const again = hovered();
    move(again, 100.4, 80);
    clickAt(again, 100, 80);
    expect(hitTests(again).at(-1)).toMatchObject({ x: 100.4, y: 80 });
    expect(hitTests(again).at(-1)).not.toHaveProperty('selector');
    // Nor is one waiting behind a question for an earlier point.
    const queued = hovered();
    move(queued, 100.4, 80);
    move(queued, 100.8, 80);
    clickAt(queued, 100, 80);
    expect(hitTests(queued).at(-1)).toMatchObject({ x: 100.8, y: 80 });
    expect(hitTests(queued).at(-1)).not.toHaveProperty('selector');
  });

  it('sends the outline’s selector once the hover for the pointer’s point is answered', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    move(view, 100.6, 80.4);
    answer(view, outline);
    view.send.mockClear();
    clickAt(view, 100, 80);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 100.6, y: 80.4, selector: '#save' })]);
  });

  it('keeps the capture layer mounted and focused when the outline changes mid-click, so the click still picks', () => {
    const view = hovered();
    const capture = view.$('[data-fb-capture]')!;
    capture.focus();
    // Pointer down on Save, then the pointer moves onto Cancel and its outline arrives before the release.
    move(view, 100, 120);
    answer(view, { name: 'Cancel', selector: '#cancel', rect: { left: 90, top: 110, width: 60, height: 30 } });
    expect(view.$('.cf-hover')!.textContent).toBe('Cancel');
    expect(view.$('[data-fb-capture]')).toBe(capture);
    expect(capture.isConnected).toBe(true);
    expect(document.activeElement).toBe(capture);
    expect(view.$('.cf-layer')!.firstElementChild).toBe(capture);
    view.send.mockClear();
    clickAt(view, 100, 120);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 100, y: 120, selector: '#cancel' })]);
    answer(view, { name: 'Cancel', selector: '#cancel' });
    expect(view.$('.cf-pop b')!.textContent).toBe('Element 1 · Cancel');
  });

  it('drops the capture layer with the tool and mounts a fresh one with the next', () => {
    const view = hovered();
    const capture = view.$('[data-fb-capture]')!;
    view.click('[data-fb-tool="element"]');
    expect(view.$('[data-fb-capture]')).toBeNull();
    expect(view.$('.cf-hover')).toBeNull();
    view.click('[data-fb-tool="element"]');
    expect(view.$('[data-fb-capture]')).not.toBe(capture);
    expect(view.$('.cf-layer')!.querySelectorAll('[data-fb-capture]')).toHaveLength(1);
  });

  it('keeps the outline when the pointer passes over a replaced node without leaving the layer', () => {
    // Chrome fires only pointerover on a node replaced under a still pointer; that is not leaving.
    const view = hovered();
    view.$('[data-fb-capture]')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: view.$('.cf-layer') }));
    expect(view.$('.cf-hover')!.textContent).toBe('Save');
  });

  it('sends the plain point after the page or option changed', () => {
    const view = hovered();
    view.context.option = 'A';
    clickAt(view, 100.5, 80);
    expect(hitTests(view).at(-1)).not.toHaveProperty('selector');
    const changed = hovered();
    changed.context.option = 'A';
    changed.feedback.stateChanged();
    clickAt(changed, 100.5, 80);
    expect(hitTests(changed).at(-1)).not.toHaveProperty('selector');
  });

  it('never sends a selector for a pin', () => {
    const view = mount({});
    view.click('[data-fb-tool="pin"]');
    move(view, 100, 80);
    clickAt(view, 100.5, 80);
    expect(hitTests(view)).toHaveLength(1);
    expect(hitTests(view)[0]).toMatchObject({ x: 100.5, y: 80 });
    expect(hitTests(view)[0]).not.toHaveProperty('selector');
  });

  it('clears the outline when the pointer leaves, and outlines nothing from an answer that arrives after', () => {
    const view = hovered();
    view.$('[data-fb-capture]')!.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null }));
    expect(view.$('.cf-hover')).toBeNull();
    move(view, 100, 80);
    view.$('[data-fb-capture]')!.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null }));
    answer(view, outline);
    expect(view.$('.cf-hover')).toBeNull();
    clickAt(view, 100, 80);
    expect(hitTests(view).at(-1)).not.toHaveProperty('selector');
    // Nothing left to re-ask when the canvas moves.
    view.send.mockClear();
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    expect(hitTests(view)).toHaveLength(0);
  });

  it('outlines nothing from an answer for a point the pointer has since left', () => {
    const view = hovered();
    move(view, 110, 80);
    move(view, 140, 80);
    // The answer for (110, 80) arrives with the pointer already at (140, 80), whose question is queued.
    answer(view, { ...outline, name: 'Old', selector: '#old' });
    expect(view.$('.cf-hover')).toBeNull();
    expect(hitTests(view).at(-1)).toMatchObject({ x: 140, y: 80 });
    answer(view, { ...outline, name: 'Cancel', selector: '#cancel' });
    expect(view.$('.cf-hover')!.textContent).toBe('Cancel');
  });

  it('asks the hover again where the still pointer is when the canvas itself moves on the page', () => {
    const view = mount({});
    const canvas = view.$('.vw-canvas')!;
    const at = (left: number, top: number): void => {
      canvas.getBoundingClientRect = () => ({ left, top, width: 800, height: 600, right: left + 800, bottom: top + 600, x: left, y: top, toJSON: () => ({}) });
    };
    at(0, 0);
    view.click('[data-fb-tool="element"]');
    move(view, 100, 80);
    answer(view, outline);
    view.send.mockClear();
    // The pane shifts 20px right under a pointer that stays at (100, 80) on screen.
    at(20, 0);
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 80, y: 80 })]);
  });

  it('asks the hover again at the still pointer when the canvas moves, one question at a time', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    move(view, 100, 80);
    expect(hitTests(view)).toHaveLength(1);
    const layout = (): void => view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    layout();
    layout();
    expect(hitTests(view)).toHaveLength(1);
    answer(view, outline);
    expect(hitTests(view)).toHaveLength(2);
    expect(hitTests(view)[1]).toMatchObject({ x: 100, y: 80 });
    // The outline from before the move is not what a click there saves.
    const reasked = hitTests(view)[1]!['requestId'] as number;
    clickAt(view, 100, 80);
    expect(hitTests(view).at(-1)).not.toHaveProperty('selector');
    view.feedback.onHit({ requestId: reasked, x: 0.5, y: 0.5, color: null, ...outline, name: 'Cancel', selector: '#cancel' });
    expect(view.$('.cf-hover')!.textContent).toBe('Cancel');
    view.send.mockClear();
    layout();
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 100, y: 80 })]);
    answer(view, { ...outline, name: 'Cancel', selector: '#cancel' });
    expect(view.$('.cf-hover')!.textContent).toBe('Cancel');
    clickAt(view, 100, 80);
    expect(hitTests(view).at(-1)).toMatchObject({ x: 100, y: 80, selector: '#cancel' });
  });
});

describe('arrow keys step the outline out to its containers and back (#393)', () => {
  const hitTests = (view: ReturnType<typeof mount>): Record<string, unknown>[] =>
    view.send.mock.calls.map(([message]) => message).filter((message) => message['type'] === 'hitTest');
  const move = (view: ReturnType<typeof mount>, x: number, y: number): void => {
    view.$('[data-fb-capture]')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
  };
  const clickAt = (view: ReturnType<typeof mount>, x: number, y: number): void => {
    view.$('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x, clientY: y }));
  };
  const title = { name: 'Alpha map', selector: '#row1-title', rect: { left: 90, top: 70, width: 60, height: 20 } };
  const row = { name: 'Alpha map 3 tickets', selector: '#row1', rect: { left: 80, top: 60, width: 200, height: 50 } };
  const list = { name: 'Recent maps', selector: '#rows', rect: { left: 70, top: 50, width: 300, height: 200 } };
  const shown = (view: ReturnType<typeof mount>): string | null => view.$('.cf-hover')?.textContent ?? null;
  function hovered(tool: 'element' | 'color' = 'element') {
    const view = mount({});
    view.click(`[data-fb-tool="${tool}"]`);
    view.$<HTMLElement>('[data-fb-capture]')!.focus();
    move(view, 100, 80);
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map');
    view.send.mockClear();
    return view;
  }
  const press = (view: ReturnType<typeof mount>, key: string): boolean => view.key(key, document.activeElement ?? document.body);

  it('widens with Up and narrows with Down, one container a step, stopping at each end', () => {
    const view = hovered();
    expect(press(view, 'ArrowUp')).toBe(true);
    expect(shown(view)).toBe('Alpha map 3 tickets');
    expect(view.$<HTMLElement>('.cf-hover')!.style.width).toBe('200px');
    expect(press(view, 'ArrowUp')).toBe(true);
    expect(shown(view)).toBe('Recent maps');
    // At the outermost container Up is still taken, so the page never scrolls, and says so.
    expect(press(view, 'ArrowUp')).toBe(true);
    expect(shown(view)).toBe('Recent maps');
    expect(view.$('.cf-live')!.textContent).toBe('Already the outermost container.');
    expect(press(view, 'ArrowDown')).toBe(true);
    expect(shown(view)).toBe('Alpha map 3 tickets');
    expect(press(view, 'ArrowDown')).toBe(true);
    expect(press(view, 'ArrowDown')).toBe(true);
    expect(shown(view)).toBe('Alpha map');
    expect(view.$('.cf-live')!.textContent).toBe('Already the exact part.');
    // Stepping only repaints: it asks the canvas nothing.
    expect(hitTests(view)).toHaveLength(0);
  });

  it('saves the widened container by its selector, with a click inside it or Enter', () => {
    const view = hovered();
    press(view, 'ArrowUp');
    clickAt(view, 250, 100);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 250, y: 100, selector: '#row1' })]);
    answer(view, { ...row, chain: [list] });
    expect(view.$('.cf-pop b')!.textContent).toBe('Element 1 · Alpha map 3 tickets');

    const keyed = hovered();
    press(keyed, 'ArrowUp');
    press(keyed, 'ArrowUp');
    expect(press(keyed, 'Enter')).toBe(true);
    expect(hitTests(keyed)).toEqual([expect.objectContaining({ x: 100, y: 80, selector: '#rows' })]);
  });

  it('reads the colour of the container the colour picker saves', () => {
    const view = hovered('color');
    press(view, 'ArrowUp');
    clickAt(view, 100, 80);
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#row1', palette: true })]);
  });

  it('holds the widened outline while the pointer stays inside it, over any part of it, and resets outside it', () => {
    const view = hovered();
    press(view, 'ArrowUp');
    move(view, 101, 81);
    expect(shown(view)).toBe('Alpha map 3 tickets');
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    // Over another part of the row the row stays outlined, and Down narrows to the part now under the pointer.
    move(view, 100, 100);
    answer(view, { name: '3 tickets', selector: '#row1-meta', rect: { left: 90, top: 92, width: 60, height: 16 }, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    press(view, 'ArrowDown');
    expect(shown(view)).toBe('3 tickets');
    // Out of the widened outline: straight back to the exact part, before the canvas answers.
    press(view, 'ArrowUp');
    expect(shown(view)).toBe('Alpha map 3 tickets');
    move(view, 400, 400);
    expect(shown(view)).toBe('3 tickets');
  });

  it('steps from a keyboard target by asking for its containers, and Enter saves the outlined one', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.feedback.onTargets([{ name: 'Alpha map', selector: '#row1-title', rect: title.rect }]);
    view.$<HTMLElement>('[data-fb-target="#row1-title"]')!.focus();
    view.send.mockClear();
    // Down at the exact part has nowhere to go and asks nothing.
    expect(press(view, 'ArrowDown')).toBe(true);
    expect(hitTests(view)).toHaveLength(0);
    expect(press(view, 'ArrowUp')).toBe(true);
    expect(hitTests(view)).toEqual([expect.objectContaining({ x: 120, y: 80, selector: '#row1-title' })]);
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    expect(document.activeElement?.getAttribute('data-fb-target')).toBe('#row1-title');
    press(view, 'ArrowUp');
    expect(shown(view)).toBe('Recent maps');
    view.send.mockClear();
    // Enter presses the focused target; it saves what is outlined.
    view.click('[data-fb-target="#row1-title"]');
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#rows' })]);
  });

  it('drops a target’s stepped outline when focus moves on', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.feedback.onTargets([
      { name: 'Alpha map', selector: '#row1-title', rect: title.rect },
      { name: 'Recent maps', selector: '#rows', rect: list.rect },
    ]);
    view.$<HTMLElement>('[data-fb-target="#row1-title"]')!.focus();
    press(view, 'ArrowUp');
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    view.$<HTMLElement>('[data-fb-target="#rows"]')!.focus();
    expect(shown(view)).toBeNull();
  });

  /** The element tool with one keyboard target, the Alpha map title, focused. */
  function targeted() {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.feedback.onTargets([{ name: 'Alpha map', selector: '#row1-title', rect: title.rect }]);
    view.$<HTMLElement>('[data-fb-target="#row1-title"]')!.focus();
    view.send.mockClear();
    return view;
  }
  const answerTo = (view: ReturnType<typeof mount>, request: Record<string, unknown>, hit: Record<string, unknown>): void => {
    view.feedback.onHit({ requestId: request['requestId'] as number, x: 0.5, y: 0.5, color: null, ...hit } as Parameters<CanvasFeedback['onHit']>[0]);
  };

  it('outlines nothing from a step answer for an element other than the target', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    // The target's selector no longer finds it, so the canvas answered for whatever is at its old centre.
    answer(view, { name: 'Banner', selector: '#banner', rect: { left: 0, top: 0, width: 800, height: 120 }, chain: [list] });
    expect(shown(view)).toBeNull();
    view.send.mockClear();
    view.click('[data-fb-target="#row1-title"]');
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#row1-title' })]);
  });

  it('asks nothing for a move event where the pointer already is, so a click keeps the widened outline', () => {
    const view = hovered();
    press(view, 'ArrowUp');
    move(view, 100, 80);
    expect(hitTests(view)).toHaveLength(0);
    clickAt(view, 100, 80);
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#row1' })]);
  });

  it('saves the pointer’s point, not a widened outline, while the hover for where it now is is unanswered', () => {
    const view = hovered();
    press(view, 'ArrowUp');
    move(view, 250, 100);
    clickAt(view, 250, 100);
    expect(hitTests(view).at(-1)).toMatchObject({ x: 250, y: 100 });
    expect(hitTests(view).at(-1)).not.toHaveProperty('selector');

    const keyed = hovered();
    press(keyed, 'ArrowUp');
    move(keyed, 250, 100);
    expect(press(keyed, 'Enter')).toBe(true);
    expect(hitTests(keyed).at(-1)).toMatchObject({ x: 250, y: 100 });
    expect(hitTests(keyed).at(-1)).not.toHaveProperty('selector');
  });

  it('adds up presses made while a target’s containers are asked, and applies only the newest answer', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    press(view, 'ArrowUp');
    expect(hitTests(view)).toHaveLength(1);
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Recent maps');

    const moved = targeted();
    press(moved, 'ArrowUp');
    const first = hitTests(moved)[0]!;
    // The canvas moves before the answer: the question is asked again, and the first answer is stale.
    moved.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    const steps = hitTests(moved).filter((message) => message['selector'] === '#row1-title');
    expect(steps).toHaveLength(2);
    answerTo(moved, first, { ...title, rect: { left: 0, top: 0, width: 10, height: 10 }, chain: [row, list] });
    expect(shown(moved)).toBeNull();
    answerTo(moved, steps[1]!, { ...title, chain: [row, list] });
    expect(shown(moved)).toBe('Alpha map 3 tickets');
  });

  it('keeps a target’s stepped outline over a pointer hover asked before the step', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.feedback.onTargets([{ name: 'Alpha map', selector: '#row1-title', rect: title.rect }]);
    move(view, 300, 300);
    const hoverAsked = hitTests(view).at(-1)!;
    view.$<HTMLElement>('[data-fb-target="#row1-title"]')!.focus();
    press(view, 'ArrowUp');
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    answerTo(view, hoverAsked, { name: 'Footer', selector: '#footer', rect: { left: 0, top: 280, width: 800, height: 40 } });
    expect(shown(view)).toBe('Alpha map 3 tickets');
  });

  it('outlines the pointer’s part, not a target step asked before the pointer moved, whichever answer comes first', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    const stepAsked = hitTests(view).at(-1)!;
    move(view, 300, 300);
    answer(view, { name: 'Footer', selector: '#footer', rect: { left: 0, top: 280, width: 800, height: 40 } });
    expect(shown(view)).toBe('Footer');
    answerTo(view, stepAsked, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Footer');
  });

  it('asks a target’s containers again after a step answer misses', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    view.feedback.onHit({ requestId: hitTests(view).at(-1)!['requestId'] as number, miss: true });
    view.send.mockClear();
    press(view, 'ArrowUp');
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#row1-title' })]);
  });

  it('drops a target step still being asked when the page or option changes', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    view.context.option = 'A';
    view.feedback.stateChanged();
    view.feedback.onTargets([{ name: 'Alpha map', selector: '#row1-title', rect: title.rect }]);
    view.send.mockClear();
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    expect(hitTests(view).filter((message) => message['selector'] === '#row1-title')).toHaveLength(0);
  });

  it('re-asks a focused target’s steps, not the remembered pointer, when the canvas moves', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    view.feedback.onTargets([{ name: 'Alpha map', selector: '#row1-title', rect: title.rect }]);
    move(view, 300, 300);
    answer(view, { name: 'Footer', selector: '#footer', rect: { left: 0, top: 280, width: 800, height: 40 } });
    view.$<HTMLElement>('[data-fb-target="#row1-title"]')!.focus();
    press(view, 'ArrowUp');
    answer(view, { ...title, chain: [row, list] });
    view.send.mockClear();
    view.feedback.onLayout([], { left: 0, top: 0, width: 800, height: 600 });
    expect(hitTests(view)).toEqual([expect.objectContaining({ selector: '#row1-title' })]);
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
  });

  it('drops a target’s stepped outline when focus leaves the targets', () => {
    const view = targeted();
    press(view, 'ArrowUp');
    answer(view, { ...title, chain: [row, list] });
    expect(shown(view)).toBe('Alpha map 3 tickets');
    view.$<HTMLElement>('[data-fb-tool="pin"]')!.focus();
    expect(shown(view)).toBeNull();
  });

  it('takes Up and Down while selecting with nothing outlined, so the page never scrolls, but not in the side panel', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    expect(view.key('ArrowUp')).toBe(true);
    expect(view.key('ArrowDown')).toBe(true);
    expect(hitTests(view)).toHaveLength(0);
    expect(view.key('ArrowDown', view.$('#vw-feedback')!)).toBe(false);
  });

  it('leaves the side panel its arrows while a pointer outline shows', () => {
    const view = hovered();
    expect(view.key('ArrowUp', view.$('#vw-feedback')!)).toBe(false);
    expect(shown(view)).toBe('Alpha map');
  });

  it('leaves arrows alone with no element or colour tool, and still moves a focused pin', () => {
    const off = mount({});
    expect(off.key('ArrowUp')).toBe(false);
    expect(off.key('ArrowDown')).toBe(false);

    const view = mount({});
    view.click('[data-fb-tool="pin"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view, { x: 0.5, y: 0.5 });
    view.click('[data-fb-act="done"]');
    view.feedback.onLayout([{ id: 1, rect: { left: 10, top: 50, width: 0, height: 0 } }], { left: 0, top: 0, width: 800, height: 600 });
    const pin = view.$<HTMLElement>('.cf-pin')!;
    view.send.mockClear();
    expect(view.key('ArrowUp', pin)).toBe(true);
    expect(view.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'marks', marks: [expect.objectContaining({ id: 1, y: 0.49 })] }));
  });

  it('shows the Up and Down key caps on the hint, named for screen readers, with no new sentence', () => {
    const view = mount({});
    view.click('[data-fb-tool="element"]');
    const hint = view.$('.cf-hint')!;
    expect([...hint.querySelectorAll('kbd')].map((kbd) => kbd.textContent)).toEqual(['Esc', '↑', '↓']);
    expect(hint.querySelector('.sr-only')!.textContent).toBe('Up and Down arrows widen the outline to the container around it and narrow it back.');
    view.click('[data-fb-tool="color"]');
    expect([...view.$('.cf-hint')!.querySelectorAll('kbd')].map((kbd) => kbd.textContent)).toEqual(['Esc', '↑', '↓']);
  });
});

describe('E from #314: the confirmation after posting (#322)', () => {
  const COMMENT = 'https://github.com/octo/repo/issues/42#issuecomment-1';
  const MESSAGE = `Canvas notes are posted on #42: ${COMMENT}`;
  type Answer = (url: string, body: unknown) => Promise<unknown>;
  /** Mount, add one note, and open Review. `answers` reply to each POST in order. */
  function reviewed(overrides: Partial<FeedbackContext>, answers: Answer[] = []) {
    const view = mount({ source: 'none', pages: [], page: null, option: null, ...overrides });
    view.post.mockImplementation(async (url: string, body: unknown) => {
      const next = answers.shift();
      if (next) return next(url, body);
      return url.endsWith('/canvas-notes') ? { url: COMMENT, handOffId: 'h-42' } : { sent: true, handOffId: 'h-42' };
    });
    if (overrides.size && overrides.size !== 'full') view.click('[data-fb-tab="feedback"]');
    view.key('n');
    view.type('#vw-feedback [data-fb-note]', 'Too tall.');
    view.click('[data-fb-act="panel-review"]');
    return view;
  }
  const failure = (message: string, reason?: string): Answer => async () => {
    throw Object.assign(new Error(message), { reason });
  };
  const posted: Answer = async () => ({ url: COMMENT, handOffId: 'h-42' });
  async function postAndWait(view: ReturnType<typeof reviewed>): Promise<void> {
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('.cf-bar')).not.toBeNull());
  }

  it('names GitHub in Review and on Post, and says it does not go to the thread', () => {
    const view = reviewed({});
    expect(view.$('#vw-feedback .cf-panel-body > p')!.textContent).toContain(
      'Exactly what goes to GitHub, as a comment on #42. It does not go to your T3 Code thread.',
    );
    expect(view.$('[data-fb-act="post"]')!.textContent).toBe('Post to GitHub · #42');
  });

  it('shows Posting to GitHub… busy and announced, then closes the panel for the green bar with focus on its heading', async () => {
    const pending = deferred();
    const view = reviewed({}, [async () => pending.promise]);
    view.click('[data-fb-act="post"]');
    const post = view.$<HTMLButtonElement>('[data-fb-act="post"]')!;
    expect(post.textContent).toBe('Posting to GitHub…');
    expect(post.disabled).toBe(true);
    expect(post.getAttribute('aria-busy')).toBe('true');
    expect(view.$('.cf-live')!.getAttribute('aria-live')).toBe('polite');
    expect(view.$('.cf-live')!.textContent).toBe('Posting to GitHub, #42…');

    pending.resolve({ url: COMMENT, handOffId: 'h-42' });
    await vi.waitFor(() => expect(view.$('.cf-bar')).not.toBeNull());
    expect(view.$<HTMLElement>('#vw-feedback')!.hidden).toBe(true);
    const bar = view.$('.cf-bar')!;
    expect(bar.getAttribute('role')).toBe('status');
    expect(bar.querySelector('b')!.textContent).toBe('Posted to GitHub · #42');
    expect(bar.textContent).toContain('Return to your T3 Code thread to continue. Send the link so the agent picks up these notes.');
    expect(bar.querySelector('.cf-msg')!.textContent).toBe(`Sends: “${MESSAGE}”`);
    expect(bar.querySelector<HTMLAnchorElement>('a')!.href).toBe(COMMENT);
    expect(bar.querySelector('a')!.textContent).toBe('View comment');
    expect(bar.querySelector('[data-fb-act="bar-send"]')!.textContent).toBe('Send to T3 Code');
    expect(bar.querySelector('[data-fb-act="bar-send"]')!.className).toContain('primary');
    expect(bar.querySelector('[data-fb-act="bar-close"]')!.getAttribute('aria-label')).toBe('Dismiss the posted message');
    expect(document.activeElement).toBe(bar.querySelector('#cf-bar-h'));
    expect(view.$('.cf-chip.is-ok')!.textContent).toBe('Posted to GitHub · #42');
    expect(view.$('.cf-live')!.textContent).toBe('Posted to GitHub, #42. Return to your T3 Code thread to continue.');
  });

  it('shows the bar on the side pane’s Canvas tab', async () => {
    const view = reviewed({ size: 'pane' });
    await postAndWait(view);
    expect(view.feedback.paneTab).toBe('canvas');
    expect(view.$<HTMLElement>('.vw-canvas')!.hidden).toBe(false);
    expect(view.$<HTMLElement>('.cf-barslot')!.hidden).toBe(false);
    expect(document.activeElement).toBe(view.$('#cf-bar-h'));
    view.click('[data-fb-tab="feedback"]');
    expect(view.$<HTMLElement>('.cf-barslot')!.hidden).toBe(true);
  });

  it('keeps the toolbar chip after the bar is dismissed', async () => {
    const view = reviewed({});
    await postAndWait(view);
    view.click('[data-fb-act="bar-close"]');
    expect(view.$('.cf-bar')).toBeNull();
    expect(view.$<HTMLElement>('.cf-barslot')!.hidden).toBe(true);
    expect(view.$('.cf-chip.is-ok')!.textContent).toBe('Posted to GitHub · #42');
  });

  it('sends nothing to T3 Code until the button, then sends the link into the tracked thread', async () => {
    const sending = deferred();
    const view = reviewed({}, [posted, async () => sending.promise]);
    await postAndWait(view);
    expect(view.post).toHaveBeenCalledTimes(1);

    view.click('[data-fb-act="bar-send"]');
    expect(view.post).toHaveBeenLastCalledWith('/api/repos/octo/repo/canvas-thread', { ticket: 42, url: COMMENT });
    const busy = view.$<HTMLButtonElement>('[data-fb-act="bar-send"]')!;
    expect(busy.textContent).toBe('Sending…');
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');

    sending.resolve({ sent: true, handOffId: 'h-42' });
    await vi.waitFor(() => expect(view.$('.cf-bar b')!.textContent).toBe('Posted to GitHub · #42 · sent to T3 Code'));
    expect(view.$('.cf-bar')!.textContent).toContain('Your T3 Code thread for #42 has the link, and the agent is reading it. Continue there.');
    const open = view.$<HTMLButtonElement>('[data-open-handoff]')!;
    expect(open.textContent).toBe('Open T3 Code thread');
    expect(open.dataset['openHandoff']).toBe('h-42');
    expect(view.$('.cf-bar a')!.textContent).toBe('View comment');
    expect(document.activeElement).toBe(view.$('#cf-bar-h'));

    open.click();
    expect(view.post).toHaveBeenLastCalledWith('/api/hand-offs/focus', { id: 'h-42' });
  });

  it('turns amber with Copy message and Try sending again when T3 Code is not running', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const view = reviewed({}, [posted, failure('T3 Code is not running', 'not-running')]);
    await postAndWait(view);
    view.click('[data-fb-act="bar-send"]');
    await vi.waitFor(() => expect(view.$('.cf-bar.is-warn')).not.toBeNull());
    const bar = view.$('.cf-bar')!;
    expect(bar.getAttribute('role')).toBe('alert');
    expect(bar.querySelector('b')!.textContent).toBe('Posted to GitHub · #42 · not sent to T3 Code');
    expect(bar.textContent).toContain('T3 Code isn’t running, so the message didn’t reach the thread. The notes are safe on GitHub.');
    expect(bar.querySelector('[data-fb-act="bar-copy"]')!.textContent).toBe('Copy message for T3 Code');
    expect(bar.querySelector('[data-fb-act="bar-send"]')!.textContent).toBe('Try sending again');

    view.click('[data-fb-act="bar-copy"]');
    await vi.waitFor(() => expect(view.$('[data-fb-act="bar-copy"]')!.textContent).toBe('Copied'));
    expect(writeText).toHaveBeenCalledWith(MESSAGE);

    view.click('[data-fb-act="bar-send"]');
    await vi.waitFor(() => expect(view.$('.cf-bar b')!.textContent).toBe('Posted to GitHub · #42 · sent to T3 Code'));
  });

  it('reports a refused copy and keeps the Copy button offered', async () => {
    // The desktop app once denied the clipboard permission, so writeText rejected on every click.
    const writeText = vi.fn(async (_text: string) => { throw new DOMException('Write permission denied.', 'NotAllowedError'); });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const view = reviewed({}, [async () => ({ url: COMMENT, handOffId: null })]);
    await postAndWait(view);
    view.click('[data-fb-act="bar-copy"]');
    await vi.waitFor(() => expect(view.$('.cf-live')!.textContent).toBe('Could not copy. Select the message and copy it yourself.'));
    expect(writeText).toHaveBeenCalledWith(MESSAGE);
    expect(view.$('[data-fb-act="bar-copy"]')!.textContent).toBe('Copy message for T3 Code');
  });

  it('says why when T3 Code refuses the message', async () => {
    const view = reviewed({}, [posted, failure('T3 Code no longer has this thread', 'failed')]);
    await postAndWait(view);
    view.click('[data-fb-act="bar-send"]');
    await vi.waitFor(() => expect(view.$('.cf-bar.is-warn')).not.toBeNull());
    expect(view.$('.cf-bar')!.textContent).toContain('T3 Code didn’t take the message (T3 Code no longer has this thread).');
  });

  it('offers only Copy message when Wayfinder does not know the ticket’s thread', async () => {
    const view = reviewed({}, [async () => ({ url: COMMENT, handOffId: null })]);
    await postAndWait(view);
    expect(view.$('[data-fb-act="bar-send"]')).toBeNull();
    expect(view.$('.cf-bar')!.textContent).toContain('Wayfinder doesn’t know this ticket’s thread, so paste the message there yourself.');
    expect(view.$('[data-fb-act="bar-copy"]')!.textContent).toBe('Copy message for T3 Code');
    expect(view.$('.cf-msg')!.textContent).toBe(`Copies: “${MESSAGE}”`);
  });

  it('offers Send to T3 Code for a thread found by its linked issue, and opens the thread that comment went to', async () => {
    const view = reviewed({}, [async () => ({ url: COMMENT, handOffId: null, linkedThread: true }), async () => ({ sent: true, handOffId: null })]);
    await postAndWait(view);
    expect(view.$('.cf-bar')!.textContent).toContain('Send the link so the agent picks up these notes.');
    expect(view.$('.cf-msg')!.textContent).toBe(`Sends: “${MESSAGE}”`);
    view.click('[data-fb-act="bar-send"]');
    expect(view.post).toHaveBeenLastCalledWith('/api/repos/octo/repo/canvas-thread', { ticket: 42, url: COMMENT });
    await vi.waitFor(() => expect(view.$('.cf-bar b')!.textContent).toBe('Posted to GitHub · #42 · sent to T3 Code'));
    expect(view.$('[data-open-handoff]')).toBeNull();
    const open = view.$<HTMLButtonElement>('[data-fb-act="bar-open"]')!;
    expect(open.textContent).toBe('Open T3 Code thread');
    expect(open.className).toContain('primary');
    open.click();
    expect(view.post).toHaveBeenLastCalledWith('/api/repos/octo/repo/canvas-thread-open', { ticket: 42, url: COMMENT });
  });

  it('falls back to Copy message when a linked thread is gone before the send', async () => {
    const view = reviewed({}, [async () => ({ url: COMMENT, handOffId: null, linkedThread: true }), failure('Wayfinder doesn’t know this ticket’s thread.', 'no-thread')]);
    await postAndWait(view);
    view.click('[data-fb-act="bar-send"]');
    await vi.waitFor(() => expect(view.$('[data-fb-act="bar-copy"]')).not.toBeNull());
    expect(view.$('[data-fb-act="bar-send"]')).toBeNull();
  });

  it('falls back to Copy message when the thread is forgotten before the send', async () => {
    const view = reviewed({}, [posted, failure('Wayfinder doesn’t know this ticket’s thread.', 'no-thread')]);
    await postAndWait(view);
    view.click('[data-fb-act="bar-send"]');
    await vi.waitFor(() => expect(view.$('[data-fb-act="bar-copy"]')).not.toBeNull());
    expect(view.$('[data-fb-act="bar-send"]')).toBeNull();
  });

  it('explains a failed post on an amber bar, with Check #N there and Try again only in the panel', async () => {
    const view = reviewed({}, [failure('HTTP 502.')]);
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('.cf-bar.is-warn')).not.toBeNull());
    const bar = view.$('.cf-bar')!;
    expect(bar.getAttribute('role')).toBe('alert');
    expect(bar.querySelector('b')!.textContent).toBe('Not posted to GitHub · #42');
    expect(bar.textContent).toContain('GitHub did not answer. HTTP 502. Your 1 note is still here. If the connection dropped while posting, check #42 before you try again from the panel.');
    expect(bar.querySelector('a')!.textContent).toBe('Check #42');
    expect(bar.querySelector<HTMLAnchorElement>('a')!.href).toBe('https://github.com/octo/repo/issues/42');
    expect(document.querySelectorAll('[data-fb-act="post"]')).toHaveLength(1);
    expect(view.$('[data-fb-act="post"]')!.textContent).toBe('Try again');
    expect(view.$('#vw-feedback [role="alert"]')).toBeNull();
    expect(view.$('.cf-live')!.textContent).toBe('Not posted to #42. Your notes are still here.');
    expect(document.activeElement).toBe(view.$('[data-fb-act="post"]'));
  });

  it('shows the failure above Try again on the side pane’s Feedback tab, where the bar is hidden', async () => {
    const view = reviewed({ size: 'pane' }, [failure('HTTP 502.')]);
    view.click('[data-fb-act="post"]');
    await vi.waitFor(() => expect(view.$('#vw-feedback [role="alert"]')).not.toBeNull());
    expect(view.$<HTMLElement>('.cf-barslot')!.hidden).toBe(true);
    const banner = view.$('#vw-feedback [role="alert"]')!;
    expect(banner.textContent).toContain('Not posted to GitHub · #42');
    expect(banner.textContent).toContain('check #42 before you try again so it isn’t posted twice.');
    expect(banner.querySelector('a')!.textContent).toBe('Check #42');
    expect(view.$('[data-fb-act="post"]')!.textContent).toBe('Try again');
    expect(document.querySelectorAll('[data-fb-act="post"]')).toHaveLength(1);
  });

  it('asks before posting identical notes again, with Cancel focused and Esc back to Post', async () => {
    const view = mount({});
    view.post.mockImplementation(async () => ({ url: COMMENT, handOffId: 'h-42' }));
    view.click('[data-fb-tool="pin"]');
    view.$<HTMLElement>('[data-fb-capture]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    answer(view);
    view.feedback.onLayout([{ id: 1, rect: { left: 100, top: 80, width: 0, height: 0 } }], { left: 0, top: 0, width: 800, height: 600 });
    view.type('.cf-pop [data-fb-note]', 'Too tall.');
    view.click('[data-fb-act="panel-review"]');
    await postAndWait(view);
    // Open the pin, change its note and change it back: these exact notes are already on GitHub.
    view.click('.cf-pin');
    view.type('.cf-pop [data-fb-note]', 'Too tall!');
    view.type('.cf-pop [data-fb-note]', 'Too tall.');
    view.click('[data-fb-act="panel"]');
    view.click('[data-fb-act="panel-review"]');
    view.click('[data-fb-act="post"]');
    const dialog = view.$<HTMLDialogElement>('dialog.cf-dialog')!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('h2')!.textContent).toBe('Post these notes again?');
    expect(dialog.textContent).toContain('These exact notes are already a comment on GitHub · #42, posted just now. Posting again adds a second copy.');
    expect(document.activeElement).toBe(dialog.querySelector('[data-fb-act="dialog-cancel"]'));
    expect(dialog.querySelector('a')!.textContent).toBe('View comment');
    expect(dialog.querySelector('[data-fb-act="dialog-post"]')!.textContent).toBe('Post a second copy');
    expect(view.post).toHaveBeenCalledTimes(1);

    expect(view.key('Escape', dialog.querySelector('[data-fb-act="dialog-cancel"]')!)).toBe(true);
    expect(view.$('dialog.cf-dialog')).toBeNull();
    expect(document.activeElement).toBe(view.$('[data-fb-act="post"]'));

    view.click('[data-fb-act="post"]');
    view.click('[data-fb-act="dialog-post"]');
    await vi.waitFor(() => expect(view.post).toHaveBeenCalledTimes(2));
    // The second copy is the same comment, posted to GitHub again.
    expect(view.post.mock.calls[1]).toEqual(view.post.mock.calls[0]);
    expect(view.post.mock.calls[1]![0]).toBe('/api/repos/octo/repo/canvas-notes');
  });
});

describe('postedAgo', () => {
  it('says how long ago in words', () => {
    const now = Date.UTC(2026, 9, 24, 12);
    expect(postedAgo(now - 10_000, now)).toBe('just now');
    expect(postedAgo(now - 4 * 60_000, now)).toBe('4 minutes ago');
    expect(postedAgo(now - 60 * 60_000, now)).toBe('1 hour ago');
  });
});
