// @vitest-environment happy-dom
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOTYPE_HOST_VERSION } from '../prototypes.js';
import { DRAFT_LIMIT, DRAFT_PREFIX, draftKey, mergeDraft, readDraft, signedInDraftAccount, writeDraft } from './canvasDrafts.js';
import type { DraftAccount, DraftMark } from './canvasDrafts.js';
import { CanvasFeedback } from './canvasFeedback.js';
import type { FeedbackContext } from './canvasFeedback.js';
import { ROUTE_SCOPE_KEY } from './routeData.js';
import { setTrustedHtml } from './trustedHtml.js';

const SHA = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const url = (repo = 'octo/repo', sha = SHA, viewer = PROTOTYPE_HOST_VERSION): string => `/proto/${repo}/prototype%2F42-home/${sha}/${viewer}/prototypes/42/index.html`;
const ME = 'github.com/octo';
const account = (name: string | null = ME): DraftAccount => ({ known: () => name, read: async () => name });
const options = [{ id: 'A', name: 'Greeting' }, { id: 'B', name: 'Split hero' }];

/** One tab with the canvas open. Tabs share localStorage; `hear` delivers the storage event another tab's write sends. */
function openTab(overrides: Partial<FeedbackContext> = {}, who: DraftAccount | undefined = account()) {
  const context: FeedbackContext = {
    url: url(), title: '#42 Home', ticket: 42, pick: null, variants: options, variant: null, source: 'dom',
    pages: [{ id: 'home', title: 'Home', options }], page: 'home', option: 'B', size: 'full', ...overrides,
  };
  const viewer = document.createElement('section');
  setTrustedHtml(viewer, '<div class="vw-stage"><div class="vw-canvas"></div><aside></aside></div>');
  // Each tab's root is its own viewer.
  viewer.id = 'canvas-viewer';
  document.body.append(viewer);
  const post = vi.fn(async (): Promise<unknown> => ({ url: 'https://github.com/octo/repo/issues/42#issuecomment-1' }));
  const send = vi.fn<(message: Record<string, unknown>) => void>();
  const feedback = new CanvasFeedback(
    { context: () => context, send, repaintToolbar: () => undefined, post, ...(who ? { account: who } : {}) },
    viewer.querySelector<HTMLElement>('.vw-canvas')!,
    viewer.querySelector<HTMLElement>('aside')!,
  );
  const open = (next: Partial<FeedbackContext> = {}): void => {
    Object.assign(context, next);
    feedback.reset();
    feedback.paint();
  };
  open();
  const $ = <T extends HTMLElement = HTMLElement>(selector: string): T => {
    const found = viewer.querySelector<T>(selector);
    if (!found) throw new Error(`No ${selector}`);
    return found;
  };
  const fields = (): HTMLTextAreaElement[] => [...viewer.querySelectorAll<HTMLTextAreaElement>('aside [data-fb-note]')];
  const notes = (): string[] => fields().map((field) => field.value);
  const type = (index: number, value: string, field = fields()[index]!): void => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const note = (value: string): void => {
    feedback.useTool('note');
    type(0, value, $<HTMLTextAreaElement>('aside .is-open [data-fb-note]'));
  };
  const submit = (): void => {
    $('[data-fb-act="panel-review"]').click();
    $('[data-fb-act="post"]').click();
  };
  return { context, feedback, viewer, post, send, open, $, notes, type, note, submit };
}
const hear = (key: string | null): void => {
  const event = new Event('storage');
  Object.defineProperty(event, 'key', { value: key });
  window.dispatchEvent(event);
};
const stored = (): string[] => Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!).filter((key) => key.startsWith(DRAFT_PREFIX));
const KEY = draftKey(ME, url())!;
const mark = (note: string): DraftMark => ({ type: 'note', page: 'home', pageTitle: 'Home', option: null, optionName: null, note });

beforeEach(() => { vi.stubGlobal('localStorage', new Window().localStorage); });
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('unsent notes after a reload', () => {
  it('restores half-typed notes, and pins with their place and anchor', () => {
    const before = openTab();
    before.note('Half a sent');
    before.feedback.useTool('pin');
    before.$('[data-fb-capture]').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    const asked = before.send.mock.calls.map(([message]) => message).find((message) => message['type'] === 'hitTest')!;
    before.feedback.onHit({ requestId: asked['requestId'] as number, x: 0.25, y: 0.5, name: 'Card', selector: '#card', color: null, rect: null, ax: 0.1, ay: 0.2 });
    const comment = before.feedback.comment();

    const after = openTab();
    expect(after.notes()).toEqual(['Half a sent', '']);
    expect(after.feedback.comment()).toBe(comment);
    expect(after.send).toHaveBeenLastCalledWith({ type: 'marks', marks: [{ id: 2, x: 0.25, y: 0.5, selector: '#card', ax: 0.1, ay: 0.2 }] });
  });

  it('does not bring back a deleted note', () => {
    const before = openTab();
    before.note('Keep');
    before.note('Drop');
    before.viewer.querySelectorAll<HTMLElement>('aside [data-fb-del]')[1]!.click();
    expect(openTab().notes()).toEqual(['Keep']);
    expect(localStorage.getItem(KEY)).not.toContain('Drop');
  });

  it('writes what still waits for the lock when the page goes away', () => {
    vi.stubGlobal('navigator', { locks: { request: () => new Promise(() => undefined) } });
    const before = openTab();
    before.note('Last words');
    expect(readDraft(KEY)).toEqual([]);
    window.dispatchEvent(new Event('pagehide'));
    expect(readDraft(KEY).map((record) => record.mark?.note)).toEqual(['Last words']);
  });
});

describe('unsent notes and posting', () => {
  it('forgets what was posted', async () => {
    const tab = openTab();
    tab.note('Posted text');
    tab.submit();
    await vi.waitFor(() => expect(tab.viewer.textContent).toContain('Posted to GitHub'));
    expect(localStorage.getItem(KEY)).not.toContain('Posted text');
    expect(openTab().notes()).toEqual([]);
  });

  it('keeps only the edits and notes made while the post was on its way', async () => {
    const tab = openTab();
    tab.note('First');
    tab.note('Second');
    let answer!: (value: unknown) => void;
    tab.post.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    tab.submit();
    tab.$('[data-fb-act="panel-edit"]').click();
    tab.type(1, 'Second, changed');
    tab.note('Third');
    answer({ url: 'https://github.com/octo/repo/issues/42#issuecomment-1' });
    await vi.waitFor(() => expect(readDraft(KEY).filter((record) => record.mark)).toHaveLength(2));
    expect(openTab().notes()).toEqual(['Second, changed', 'Third']);
  });

  it('keeps the draft when the post fails, and when no answer ever comes', async () => {
    const tab = openTab();
    tab.note('Still here');
    tab.post.mockRejectedValueOnce(new Error('HTTP 502.'));
    tab.submit();
    await vi.waitFor(() => expect(tab.viewer.textContent).toContain('Not posted'));
    expect(openTab().notes()).toEqual(['Still here']);
    tab.post.mockImplementationOnce(() => new Promise(() => undefined));
    tab.$('[data-fb-act="post"]').click();
    expect(openTab().notes()).toEqual(['Still here']);
  });
});

describe('whose draft, and of what', () => {
  it('separates accounts, repositories and revisions, but not viewer versions', () => {
    openTab().note('Mine');
    expect(openTab({}, account('github.com/other')).notes()).toEqual([]);
    expect(openTab({ url: url('octo/other') }).notes()).toEqual([]);
    expect(openTab({ url: url('octo/repo', NEXT) }).notes()).toEqual([]);
    expect(openTab({ url: url('octo/repo', SHA, 'viewer-1') }).notes()).toEqual(['Mine']);
    expect(draftKey(ME, `/proto/octo/repo/prototype%2F42-home/prototypes/42/index.html`)).toBeNull();
  });

  it('swaps the notes when the account changes, and back', () => {
    let name: string | null = ME;
    const tab = openTab({}, { known: () => name, read: async () => name });
    tab.note('Octo’s');
    name = 'github.com/other';
    tab.open();
    expect(tab.notes()).toEqual([]);
    tab.note('Other’s');
    name = ME;
    tab.open();
    expect(tab.notes()).toEqual(['Octo’s']);
  });

  it('keeps notes typed before the sign-in is read, beside the stored ones', async () => {
    openTab().note('Stored');
    let answer!: (name: string) => void;
    const tab = openTab({}, { known: () => null, read: () => new Promise((resolve) => { answer = resolve; }) });
    expect(tab.notes()).toEqual([]);
    tab.note('Typed early');
    answer(ME);
    await vi.waitFor(() => expect(tab.notes()).toEqual(['Typed early', 'Stored']));
    expect(openTab().notes().sort()).toEqual(['Stored', 'Typed early']);
  });

  it('asks for the sign-in again as notes change after a failed read, but not at every keystroke', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const read = vi.fn(async (): Promise<string | null> => null);
    const tab = openTab({}, { known: () => null, read });
    await Promise.resolve();
    tab.note('T');
    tab.type(0, 'Ty');
    expect(read).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 5000);
    let answer!: (name: string) => void;
    read.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    tab.type(0, 'Typ');
    vi.setSystemTime(Date.now() + 5000);
    tab.type(0, 'Typed');
    expect(read).toHaveBeenCalledTimes(2);
    answer(ME);
    await vi.waitFor(() => expect(readDraft(KEY).map((record) => record.mark?.note)).toEqual(['Typed']));
    expect(openTab().notes()).toEqual(['Typed']);
  });

  it('stays in memory without an account', async () => {
    const tab = openTab({}, account(null));
    tab.note('Memory only');
    await Promise.resolve();
    expect(tab.notes()).toEqual(['Memory only']);
    expect(stored()).toEqual([]);
  });

  it('moves unsent notes to the newer round with the canvas, and leaves none behind', () => {
    const tab = openTab();
    tab.note('Carry me');
    tab.feedback.moveDrafts(tab.context.url, url('octo/repo', NEXT));
    tab.open({ url: url('octo/repo', NEXT) });
    expect(tab.notes()).toEqual(['Carry me']);
    expect(openTab({ url: url('octo/repo', NEXT) }).notes()).toEqual(['Carry me']);
    expect(openTab().notes()).toEqual([]);
  });

  it('does not carry posted notes into a newer round', async () => {
    const tab = openTab();
    tab.note('Posted');
    tab.submit();
    await vi.waitFor(() => expect(tab.viewer.textContent).toContain('Posted to GitHub'));
    tab.feedback.moveDrafts(tab.context.url, url('octo/repo', NEXT));
    tab.open({ url: url('octo/repo', NEXT) });
    expect(tab.notes()).toEqual([]);
  });
});

describe('storage that cannot be trusted', () => {
  it('ignores broken entries and broken marks, and keeps the good ones', () => {
    for (const raw of ['{', 'null', '{"id":"x"}', '"text"']) {
      localStorage.setItem(KEY, raw);
      expect(openTab().notes()).toEqual([]);
    }
    const at = Date.now();
    localStorage.setItem(KEY, JSON.stringify([
      7, null, { id: 'a' }, { id: 'b', at: 'now', mark: mark('no time') }, { id: 'c', at: at * 2, mark: mark('from the future') },
      { id: 'd', at, mark: { ...mark('odd type'), type: 'script' } }, { id: 'e', at, mark: { ...mark('no place'), type: 'pin' } },
      { id: 'f', at, mark: { ...mark('bad colour'), type: 'color', element: 'x', selector: 'x', from: 'red;', to: '#000000' } },
      { id: 'g', at, mark: { ...mark('Good'), extra: true } },
    ]));
    const tab = openTab();
    expect(tab.notes()).toEqual(['Good']);
    tab.note('New');
    expect(openTab().notes()).toEqual(['Good', 'New']);
  });

  it('carries on in memory when storage is full or blocked, and saves once it can', () => {
    const real = localStorage;
    const refuse = (): never => { throw new DOMException('full', 'QuotaExceededError'); };
    const tab = openTab();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: refuse, removeItem: refuse, key: () => null, length: 0 });
    tab.note('One');
    tab.feedback.moveDrafts(tab.context.url, url('octo/repo', NEXT));
    tab.open({ url: url('octo/repo', NEXT) });
    expect(tab.notes()).toEqual(['One']);
    vi.stubGlobal('localStorage', { get getItem() { return refuse(); }, get setItem() { return refuse(); } });
    tab.note('Two');
    expect(tab.notes()).toEqual(['One', 'Two']);
    vi.stubGlobal('localStorage', real);
    tab.note('Three');
    expect(openTab({ url: url('octo/repo', NEXT) }).notes()).toEqual(['One', 'Two', 'Three']);
  });

  it('drops the oldest drafts past the count and size bounds, never the one being written or other data', () => {
    const now = Date.now();
    localStorage.setItem('other', 'x');
    const write = (n: number, note = 'n'): boolean => writeDraft(`${DRAFT_PREFIX}${String(n)}`, [{ id: 'm', at: now - 10_000 + n, mark: mark(note) }]);
    for (let n = 1; n <= DRAFT_LIMIT + 2; n++) write(n);
    expect(stored()).toHaveLength(DRAFT_LIMIT);
    expect(stored()).not.toContain(`${DRAFT_PREFIX}1`);
    expect(stored()).toContain(`${DRAFT_PREFIX}3`);
    write(100, 'x'.repeat(600_000));
    write(101, 'x'.repeat(600_000));
    expect(stored()).toEqual([`${DRAFT_PREFIX}101`]);
    expect(localStorage.getItem('other')).toBe('x');
  });
});

describe('two tabs on one canvas', () => {
  it('keep each other’s notes, and the newest edit of the same one', () => {
    const a = openTab();
    const b = openTab();
    a.note('From A');
    b.note('From B');
    expect(b.notes()).toEqual(['From B', 'From A']);
    expect(a.notes()).toEqual(['From A']);
    hear(KEY);
    expect(a.notes()).toEqual(['From A', 'From B']);
    b.type(1, 'From A, edited in B');
    hear(KEY);
    expect(a.notes()).toEqual(['From A, edited in B', 'From B']);
    a.type(0, 'A again');
    expect(openTab().notes()).toEqual(['A again', 'From B']);
  });

  it('write nothing in answer to the other tab’s write', () => {
    const a = openTab();
    openTab();
    a.note('Once');
    const before = localStorage.getItem(KEY);
    const set = vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, 'setItem');
    hear(KEY);
    hear(KEY);
    expect(set).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBe(before);
  });

  it('drop a note the other tab posted, so it is not posted twice or written back', async () => {
    const a = openTab();
    a.note('Shared');
    const b = openTab();
    b.note('B only');
    hear(KEY);
    // A has both; it posts both.
    a.submit();
    await vi.waitFor(() => expect(a.viewer.textContent).toContain('Posted to GitHub'));
    hear(KEY);
    expect(b.notes()).toEqual([]);
    b.note('After');
    // A still shows what it posted; the new note waits for its next change.
    hear(KEY);
    expect(a.viewer.textContent).toContain('Posted to GitHub');
    expect(openTab().notes()).toEqual(['After']);
  });

  it('keep an edit one tab makes while the other’s post is on its way, and clear the notes nobody edited', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const a = openTab();
    a.note('Edited');
    a.note('Untouched');
    const b = openTab();
    let answer!: (value: unknown) => void;
    b.post.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    vi.setSystemTime(Date.now() + 1000);
    b.submit();
    vi.setSystemTime(Date.now() + 1000);
    a.type(0, 'Edited in A');
    hear(KEY);
    vi.setSystemTime(Date.now() + 1000);
    answer({ url: 'https://github.com/octo/repo/issues/42#issuecomment-1' });
    await vi.waitFor(() => expect(b.viewer.textContent).toContain('Posted to GitHub'));
    hear(KEY);
    expect(a.notes()).toEqual(['Edited in A']);
    expect(openTab().notes()).toEqual(['Edited in A']);
  });

  it('merges by mark: newer wins, ties keep the stored one, and old deletions expire', () => {
    const now = Date.now();
    const old = now - 25 * 60 * 60_000;
    expect(mergeDraft([{ id: 'a', at: 5, mark: mark('stored') }, { id: 'b', at: 5, mark: mark('stored') }], [{ id: 'a', at: 5, mark: mark('mine') }, { id: 'b', at: 6 }, { id: 'c', at: old }], 10)).toEqual([
      { id: 'a', at: 5, mark: mark('stored') }, { id: 'b', at: 6 }, { id: 'c', at: old },
    ]);
    localStorage.setItem(KEY, JSON.stringify([{ id: 'x', at: old }]));
    expect(writeDraft(KEY, [{ id: 'y', at: old }])).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('signedInDraftAccount', () => {
  it('knows the account until the server’s sign-in changes, and says nothing when the read fails', async () => {
    const answer = (body: unknown, scope: string, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'x-wayfinder-cache-scope': scope } });
    const fetch = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(answer({ host: 'github.com', login: 'Octo' }, '1700000000001-a'));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('sessionStorage', new Window().sessionStorage);
    const source = signedInDraftAccount();
    expect(source.known()).toBeNull();
    expect(await source.read()).toBe(ME);
    expect(source.known()).toBe(ME);
    localStorage.setItem(ROUTE_SCOPE_KEY, '1700000000002-b');
    expect(source.known()).toBeNull();
    fetch.mockResolvedValueOnce(answer({}, '1700000000002-b', 502));
    expect(await source.read()).toBeNull();
    fetch.mockResolvedValueOnce(answer({ host: 'github.com', login: null }, '1700000000002-b'));
    expect(await source.read()).toBeNull();
    fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await source.read()).toBeNull();
  });
});
