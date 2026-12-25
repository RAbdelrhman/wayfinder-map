import { shortcutAria, shortcutAssignments, shortcutFromEvent } from '../canvasShortcuts.js';
/**
 * D4 from #210 (kept in PR #290, recorded in #211): pins, elements, colours and notes on a canvas
 * option, collected in a closable feedback panel, reviewed there and posted as one comment on the
 * prototype ticket. There is no pick here: the pick is made in the T3 Code thread for the pick ticket.
 */
import { CANVAS_NOTES_MARKER, canvasNotesComment, canvasNotesData, canvasNotesThreadMessage, markOrder, markScope, markTitle } from '../canvasNotes.js';
import type { CanvasNotesContext, CanvasNotesSource } from '../canvasNotes.js';
import { parsePrototypeFilePath, parsePrototypeShotPath, prototypeAssetRepo } from '../prototypes.js';
import { scopedApiPath } from '../repoRoutes.js';
import { BASIC_COLORS, PROJECT_COLOR_TOKENS, clamp, fromHsv, parseColor, rgbText, toHsv } from './canvasColor.js';
import type { Hsv } from './canvasColor.js';
import { DraftQueue, draftKey, draftMark, readDraft, writeDraft } from './canvasDrafts.js';
import type { DraftAccount, DraftMark, DraftRecord } from './canvasDrafts.js';
import type { CanvasSize } from './canvasPreference.js';
import { icon, CHECK, CLOSE, COPY, EXTERNAL, INFO, PLAY, PLUS, REFRESH } from './icons.js';
import { escapeHtml, renderMarkdown } from './markdown.js';
import { ROUTE_SCOPE_KEY } from './routeData.js';
import { insertTrustedHtml, setTrustedHtml } from './trustedHtml.js';

export const FEEDBACK_ICONS = {
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  note: '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.5L3 21l1.5-5.6A8.5 8.5 0 1 1 21 12z"/><path d="M9 11h6M9 14h4"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  send: '<path d="M21 3 10 14"/><path d="M21 3 14 21l-4-7-7-4z"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
};

export type FeedbackTool = 'pin' | 'element' | 'color';
type ToolId = FeedbackTool | 'note';
/** Default tool metadata; actual keys come from the saved #292 D assignments. */
export const FEEDBACK_TOOLS: readonly { id: ToolId; name: string; icon: string; key: string; mode: boolean }[] = [
  { id: 'pin', name: 'Pin', icon: FEEDBACK_ICONS.pin, key: 'P', mode: true },
  { id: 'element', name: 'Select element', icon: FEEDBACK_ICONS.cursor, key: 'E', mode: true },
  { id: 'color', name: 'Color picker', icon: FEEDBACK_ICONS.drop, key: 'C', mode: true },
  { id: 'note', name: 'Note', icon: FEEDBACK_ICONS.note, key: 'N', mode: false },
];
export const PANEL_KEY = 'F';

/** What the viewer knows about the open canvas. */
export interface FeedbackContext {
  /** A gallery canvas has a verified issue or a locally registered T3 Code thread. */
  standalone?: boolean;
  threadLinked?: boolean;
  /** The canvas route's URL, which keys its unsent feedback. */
  url: string;
  title: string;
  ticket: number | null;
  pick: number | null;
  /** The prototype's variants, for snapshots and canvases that never answer. */
  variants: readonly { id: string; name: string }[];
  /** The variant the canvas was opened from, if any. */
  variant: string | null;
  source: 'loading' | CanvasNotesSource;
  pages: readonly { id: string; title: string; options: readonly { id: string; name: string }[] }[];
  page: string | null;
  option: string | null;
  size: CanvasSize;
}

export interface FeedbackHost {
  context(): FeedbackContext | null;
  /** To the canvas frame. */
  send(message: Record<string, unknown>): void;
  /** Repaint the toolbar, which asks `toolbarParts` again. */
  repaintToolbar(): void;
  post?: (url: string, body: unknown) => Promise<unknown>;
  /** False where the page cannot select a T3 Code thread (the canvas embedded in a conversation): no Open T3 Code thread. */
  opensThreads?: boolean;
  /** Whose unsent notes are kept on this computer. Without it they stay in memory. */
  account?: DraftAccount;
}

interface Mark extends DraftMark {
  /** This page's number for it, in the DOM and to the canvas. */
  id: number;
  /** The same in every tab and after a reload. */
  uid: string;
}
/** A comment on GitHub, and the ticket's T3 Code thread when the post found one: tracked, or linked to the issue in T3 Code. */
interface Posted {
  url: string;
  body: string;
  at: number;
  handOffId: string | null;
  /** No hand-off, but exactly one T3 Code thread has this ticket's issue linked. */
  linkedThread: boolean;
}
/** Send to T3 Code, from the bar over the canvas (#322, E in #314). Only the button sends. */
type ThreadSend = { state: 'idle' } | { state: 'sending' } | { state: 'sent'; handOffId: string | null } | { state: 'failed'; reason: string };
interface Session {
  marks: Mark[];
  /** Set when the marks as they stand are exactly what was posted. */
  posted: Posted | null;
  /** The last post, kept through edits, so posting the same notes again asks first. */
  last: Posted | null;
  posting: boolean;
  /** Why the last post did not reach GitHub. */
  failed: string | null;
  /** The posted bar over the canvas, until it is dismissed. */
  bar: boolean;
  send: ThreadSend;
  copied: boolean;
  /** No bridge: the option the person says is showing. */
  chosen: string | null;
  /** Where its unsent notes are stored, or null while they stay in memory. */
  draft: string | null;
  /** Each unsent mark's content and when it changed; `json` is null once it is deleted or posted. */
  stamps: Map<string, { at: number; json: string | null }>;
  /** What was posted of each mark, so only what differs from it is still unsent. */
  sent: Map<string, string>;
  /** A write is waiting for its turn; it takes the marks as they are then. */
  saving: boolean;
}
type Rect = { left: number; top: number; width: number; height: number };
export type CanvasHit =
  | { requestId: number; miss: true }
  | {
      requestId: number;
      miss?: false;
      x: number;
      y: number;
      name: string | null;
      selector: string | null;
      color: string | null;
      rect: Rect | null;
      /** Where inside the element under the point, so a pin follows it. */
      ax?: number;
      ay?: number;
      /** The containers around the element, innermost first, that the arrow keys step the outline through. */
      chain?: CanvasPart[];
      palette?: [string, string][];
    };
/** An element on the canvas the outline can show: what it is called, how to find it again, and its box. */
export interface CanvasPart {
  name: string;
  selector: string;
  rect: Rect;
}

/** How far, in CSS px, a click may land from the last pointer move and still be the pick at that move's point, which the outline shows. */
const HOVER_SLOP = 1.5;
/** The Up and Down key caps on the element and colour hints. The caps are drawn; the sentence is for screen readers. */
const STEP_KEYS =
  '<kbd aria-hidden="true">↑</kbd><kbd aria-hidden="true">↓</kbd><span class="sr-only">Up and Down arrows widen the outline to the container around it and narrow it back.</span>';
const NO_BRIDGE = 'This canvas did not answer, so Wayfinder cannot tell where you are pointing.';
const HEX = /^#[0-9a-f]{6}$/;
const plural = (n: number, one: string): string => `${String(n)} ${one}${n === 1 ? '' : 's'}`;
const safeColor = (value: string | undefined): string => (value && HEX.test(value) ? value : '#000000');

async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const value = (await response.json().catch(() => ({}))) as { error?: string; reason?: string };
  if (!response.ok) throw Object.assign(new Error(value.error ?? 'The server did not answer.'), { reason: value.reason });
  return value;
}

/** How long ago a post was, for the post-again check. */
export function postedAgo(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  return `on ${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

// randomUUID is unavailable in the insecure and opaque pages the inline canvas can run in.
const newUid = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
/** The part of a mark that reaches the comment. */
const sentForm = (mark: DraftMark): string => canvasNotesData({ branch: '', sha: null, source: 'dom', pages: [], options: {} }, [mark]);

/** How far apart changes to notes ask again for a sign-in that could not be read. */
const ACCOUNT_RETRY_MS = 5000;

const SPIN = '<span class="cf-spin" aria-hidden="true"></span>';
const T3_NEXT = 'Return to your T3 Code thread to continue.';

/** The comment as GitHub shows it: the hidden block for agents is left out of the preview. */
export function commentPreviewHtml(markdown: string): string {
  // The block is always last, and `--` inside it is escaped, so the last marker is the real one.
  const at = markdown.lastIndexOf(CANVAS_NOTES_MARKER);
  const visible = at < 0 ? markdown : markdown.slice(0, at).trimEnd();
  return renderMarkdown(visible.replace(/&lt;/g, '<'));
}

export class CanvasFeedback {
  /** By account and canvas URL. */
  private readonly sessions = new Map<string, Session>();
  /** Null until the sign-in is read; notes made meanwhile become the account's. */
  private account: string | null = null;
  /** Sign-in reads still out, and when the last one was asked. */
  private accountReads = 0;
  private accountAskedAt = 0;
  private readonly drafts = new DraftQueue();
  private nextId = 1;
  private nextRequest = 1;
  private readonly requests = new Map<
    number,
    { purpose: 'hover' | 'near' | 'step' | FeedbackTool; where: string; x: number; y: number; mark?: number }
  >();
  /**
   * A keyboard target's containers still being asked for: the newest question, the level the presses since then
   * want, and whether a press (not a canvas move) asked, which is said aloud.
   */
  private stepping: { requestId: number; target: string; level: number; announce: boolean } | null = null;
  /**
   * The newest step and pointer hover questions. The outline belongs to whichever was asked last, so an answer
   * asked before the other is dropped.
   */
  private lastStep = 0;
  private lastHover = 0;
  /** Set while a repaint puts focus back on the element it rebuilt, which is not a move to another target. */
  private refocusing = false;
  /** Keyed by the element's selector, which the canvas sends: it survives filtering and scrolling. */
  private targets: { key: string; name: string; rect: Rect }[] = [];
  /** Each moved pin's latest movement question; older answers are dropped. */
  private readonly latestNear = new Map<number, number>();
  private hoverPending = false;
  private hoverAgain: { x: number; y: number } | null = null;
  /**
   * The pointer over the capture layer, in viewport px, so the hover can be asked again when the canvas moves under
   * it. Kept on screen rather than in the canvas, whose origin can move while the pointer stays.
   */
  private pointer: { clientX: number; clientY: number } | null = null;
  private tool: FeedbackTool | null = null;
  private editing: number | null = null;
  private panelOpen = true;
  private panel: 'edit' | 'review' | 'posted' = 'edit';
  paneTab: 'canvas' | 'feedback' = 'canvas';
  private fmt: 'hex' | 'rgb' = 'hex';
  private ptab: 'canvas' | 'project' | 'basic' = 'canvas';
  private hsv: Hsv | null = null;
  private markdownView = false;
  private notice: string | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * What the outline shows: the exact part, the containers around it, and how many steps out the arrow keys have
   * widened it. `target` is the keyboard target it was stepped from; without one it follows the pointer.
   */
  private hover: {
    rect: Rect;
    name: string;
    selector: string | null;
    x: number;
    y: number;
    where: string;
    chain: CanvasPart[];
    level: number;
    target?: string;
  } | null = null;
  private layout = new Map<number, Rect | null>();
  private viewport: Rect | null = null;
  private palette: [string, string][] = [];
  private readonly marksLayer: HTMLElement;
  private marksHtml: string | null = null;
  private readonly popLayer: HTMLElement;
  private readonly live: HTMLElement;
  /** The bar over the canvas: posted, sending, sent, not sent, not posted. */
  private readonly barSlot: HTMLElement;
  private dialog: HTMLDialogElement | null = null;

  constructor(
    private readonly host: FeedbackHost,
    private readonly canvas: HTMLElement,
    private readonly aside: HTMLElement,
  ) {
    this.marksLayer = document.createElement('div');
    this.marksLayer.className = 'cf-layer';
    this.popLayer = document.createElement('div');
    this.popLayer.className = 'cf-poplayer';
    this.live = document.createElement('div');
    this.live.className = 'cf-live';
    this.live.setAttribute('role', 'status');
    this.live.setAttribute('aria-live', 'polite');
    this.barSlot = document.createElement('div');
    this.barSlot.className = 'cf-barslot';
    this.barSlot.hidden = true;
    canvas.append(this.marksLayer, this.popLayer);
    canvas.before(this.barSlot);
    // Beside the canvas, not in it: the side pane hides the canvas on the Feedback tab, where posting happens.
    (canvas.parentElement ?? canvas).append(this.live);
    this.wire();
  }

  // ---------- session and where things are ----------
  private session(): Session | null {
    const context = this.host.context();
    if (!context) return null;
    let session = this.sessions.get(this.sessionKey(context.url));
    if (!session) {
      session = {
        marks: [], posted: null, last: null, posting: false, failed: null, bar: false, send: { state: 'idle' }, copied: false, chosen: null,
        draft: draftKey(this.account, context.url), stamps: new Map(), sent: new Map(), saving: false,
      };
      this.sessions.set(this.sessionKey(context.url), session);
      this.pull(session);
    }
    return session;
  }
  private sessionKey(url: string, account = this.account): string {
    return JSON.stringify([account, url]);
  }

  // ---------- unsent notes on this computer ----------
  /** Times each unsent mark that changed, and each one deleted or posted, since the last look. */
  private stamp(session: Session): void {
    const set = (uid: string, json: string | null): void => {
      const before = session.stamps.get(uid);
      if (before ? before.json !== json : json !== null) session.stamps.set(uid, { at: Math.max(Date.now(), (before?.at ?? 0) + 1), json });
    };
    const unsent = new Set<string>();
    for (const mark of session.marks) {
      const kept = session.sent.get(mark.uid) === sentForm(mark) ? null : draftMark(mark);
      if (!kept) continue;
      unsent.add(mark.uid);
      set(mark.uid, JSON.stringify(kept));
    }
    for (const uid of session.stamps.keys()) if (!unsent.has(uid)) set(uid, null);
  }
  private records(session: Session): DraftRecord[] {
    return [...session.stamps].map(([id, { at, json }]) => ({ id, at, ...(json === null ? {} : { mark: JSON.parse(json) as DraftMark }) }));
  }
  /** Call after any change to a session's marks. */
  private save(session: Session | null): void {
    if (!session) return;
    this.stamp(session);
    if (this.account === null && this.accountReads === 0 && Date.now() - this.accountAskedAt >= ACCOUNT_RETRY_MS) this.checkAccount(false);
    if (session.draft === null || session.saving) return;
    session.saving = true;
    this.drafts.run(() => {
      session.saving = false;
      if (session.draft !== null) writeDraft(session.draft, this.records(session));
      if (this.pull(session)) this.repaint();
    });
  }
  /**
   * Takes what another tab, or this page before a reload, wrote since. It never writes, so two tabs cannot echo.
   * Returns whether the open canvas's marks changed.
   */
  private pull(session: Session): boolean {
    // What is being posted, or was, stays as it is on screen until the person moves on.
    if (session.draft === null || session.posting || session.posted) return false;
    this.stamp(session);
    let changed = false;
    for (const { id: uid, at, mark } of readDraft(session.draft)) {
      if (at <= (session.stamps.get(uid)?.at ?? 0)) continue;
      const here = session.marks.findIndex((candidate) => candidate.uid === uid);
      // This tab posted it: it stays listed here with the rest of what was posted.
      if (!mark && session.sent.has(uid)) continue;
      session.stamps.set(uid, { at, json: mark ? JSON.stringify(mark) : null });
      if (mark) {
        const id = session.marks[here]?.id ?? this.nextId++;
        session.marks.splice(here < 0 ? session.marks.length : here, here < 0 ? 0 : 1, { ...mark, id, uid });
        if (this.editing === id && mark.type === 'color') this.hsv = toHsv(safeColor(mark.to));
      } else if (here >= 0) {
        if (this.editing === session.marks[here]!.id) this.editing = null;
        session.marks.splice(here, 1);
      } else continue;
      changed = true;
    }
    return changed && this.host.context() !== null && this.session() === session;
  }
  /** Adds one session's marks to another's, keeping the newer of a mark both have. */
  private carry(from: Session, to: Session): void {
    this.stamp(from);
    this.stamp(to);
    for (const mark of from.marks) {
      const there = to.marks.findIndex((candidate) => candidate.uid === mark.uid);
      if (there < 0) to.marks.push(mark);
      else if ((from.stamps.get(mark.uid)?.at ?? 0) > (to.stamps.get(mark.uid)?.at ?? 0)) to.marks[there] = mark;
      else continue;
      const sent = from.sent.get(mark.uid);
      if (sent !== undefined) to.sent.set(mark.uid, sent);
    }
    to.posted = null;
  }
  /** Shows the notes of whoever is signed in. `opening`: show nobody's until a possibly changed sign-in is read. */
  private checkAccount(opening: boolean): void {
    const source = this.host.account;
    if (!source) return;
    const known = source.known();
    if (known !== null || opening) this.useAccount(known);
    if (known !== null) return;
    this.accountReads++;
    this.accountAskedAt = Date.now();
    void source.read().then((account) => {
      this.accountReads--;
      if (account !== null && this.useAccount(account)) this.repaint();
    });
  }
  private useAccount(account: string | null): boolean {
    const before = this.account;
    if (account === before) return false;
    this.account = account;
    if (before === null && account !== null) {
      // Typed before the sign-in was read: these are this account's.
      for (const [key, session] of [...this.sessions]) {
        const [owner, url] = JSON.parse(key) as [string | null, string];
        if (owner !== null) continue;
        this.sessions.delete(key);
        const there = this.sessions.get(this.sessionKey(url));
        if (there && session.marks.length) this.carry(session, there);
        if (!there) {
          session.draft = draftKey(account, url);
          this.sessions.set(this.sessionKey(url), session);
        }
        this.save(there ?? session);
      }
    } else {
      this.dialog?.close();
      this.panel = 'edit';
    }
    if (!this.marks.some((mark) => mark.id === this.editing)) this.editing = null;
    if (this.session()?.posted && this.panel === 'edit') this.panel = 'posted';
    return true;
  }
  private get marks(): Mark[] {
    return this.session()?.marks ?? [];
  }
  /** The file the viewer opened, for snapshots and canvases that never answered. */
  private file(context: FeedbackContext): string {
    const path = context.url.split(/[?#]/)[0] ?? '';
    return parsePrototypeFilePath(path)?.file ?? parsePrototypeShotPath(path)?.file ?? context.url;
  }
  private bridged(context: FeedbackContext): boolean {
    return context.source === 'dom' || context.source === 'engine';
  }
  private currentPage(context: FeedbackContext): { id: string; title: string; options: readonly { id: string; name: string }[] } {
    if (this.bridged(context)) {
      const page = context.pages.find((candidate) => candidate.id === context.page) ?? context.pages[0];
      if (page) return page;
    }
    const file = this.file(context);
    return { id: file, title: file, options: context.variants };
  }
  /** The option showing: from the canvas, from the tile for a snapshot, or as the person said. */
  private currentOption(context: FeedbackContext): string | null {
    if (this.bridged(context)) return context.option;
    if (context.source === 'page') return null;
    const session = this.session();
    return session?.chosen ?? context.variant ?? context.variants[0]?.id ?? null;
  }
  private optionName(context: FeedbackContext, page: string, option: string | null): string | null {
    if (option === null) return null;
    const pages = this.bridged(context) ? context.pages : [this.currentPage(context)];
    return pages.find((p) => p.id === page)?.options.find((o) => o.id === option)?.name ?? option;
  }
  private notesContext(context: FeedbackContext): CanvasNotesContext {
    const parsed = parsePrototypeFilePath(context.url.split(/[?#]/)[0] ?? '');
    const pages = this.bridged(context) ? context.pages : [this.currentPage(context)];
    return {
      branch: parsed?.branch ?? '',
      sha: parsed?.sha ?? null,
      source: context.source === 'loading' ? 'none' : context.source,
      pages: pages.map((page) => page.id),
      options: Object.fromEntries(pages.map((page) => [page.id, page.options.map((option) => option.id)])),
    };
  }
  private order(context: FeedbackContext): number[] {
    return markOrder(this.marks, this.notesContext(context));
  }
  private num(context: FeedbackContext, index: number): number {
    return this.order(context).indexOf(index) + 1;
  }
  private title(context: FeedbackContext, index: number): string {
    const source = context.source === 'loading' ? 'none' : context.source;
    return markTitle(this.marks[index]!, this.num(context, index), source);
  }
  private onCanvas(mark: Mark): boolean {
    return mark.type !== 'note';
  }
  /** Marks drawn on the canvas right now: the option showing, or the whole snapshot. */
  private shown(context: FeedbackContext): number[] {
    const page = this.currentPage(context).id;
    const option = this.currentOption(context);
    return [...this.marks.keys()].filter((index) => {
      const mark = this.marks[index]!;
      if (!this.onCanvas(mark) || mark.page !== page) return false;
      return context.source === 'page' || (this.bridged(context) && mark.option === option && option !== null);
    });
  }
  offReason(id: ToolId, context = this.host.context()): string {
    if (!context || id === 'note') return '';
    if (context.source === 'loading') return 'The canvas is still loading';
    if (context.source === 'none') return NO_BRIDGE;
    if (context.source === 'page') return id === 'pin' ? '' : 'Snapshots do not report their elements or colours';
    return context.option === null ? 'Open an option first' : '';
  }

  // ---------- the toolbar ----------
  toolbarParts(size: CanvasSize): { bar: string; row: string; tabs: string } {
    const context = this.host.context();
    const session = this.session();
    if (!context || !session) return { bar: '', row: '', tabs: '' };
    const compact = size !== 'full';
    const n = session.marks.length;
    const badge = n ? `<span class="badge cf-badge">${String(n)}</span>` : '';
    const assignments = shortcutAssignments();
    const tools = `<div class="segmented cf-toolgroup" role="group" aria-label="Feedback tools">${FEEDBACK_TOOLS.map((defaultTool) => {
      const tool = { ...defaultTool, key: assignments[defaultTool.id] };
      const off = this.offReason(tool.id, context);
      const on = tool.mode && this.tool === tool.id;
      return `<button type="button" class="seg${on ? ' is-on' : ''}" data-fb-tool="${tool.id}" aria-label="${tool.name}" aria-keyshortcuts="${shortcutAria(tool.key)}"${tool.mode ? ` aria-pressed="${String(on)}"` : ''}${off ? ` aria-disabled="true" title="${escapeHtml(off)}"` : ` title="${tool.name} (${tool.key})"`}>${icon(tool.icon)}${compact ? '' : `<span class="vw-lbl">${tool.name}</span><kbd>${tool.key}</kbd>`}</button>`;
    }).join('')}</div>`;
    const why =
      context.source === 'none'
        ? `<span class="cf-chip is-warn" title="${NO_BRIDGE}">${icon(INFO)}${compact ? 'Notes only' : 'Notes only: this canvas did not answer'}</span>`
        : '';
    const row = `<div class="cf-toolrow" role="toolbar" aria-label="Annotate">${tools}${why}<span class="topbar-spacer"></span><button type="button" class="ghost cf-shortcuts" data-canvas-shortcuts title="Change these keys in Settings &rsaquo; Keyboard shortcuts">${icon('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 15h10"/>')}Shortcuts</button></div>`;
    if (compact) {
      const tab = (id: 'canvas' | 'feedback', label: string): string =>
        `<button type="button" role="tab" class="seg${this.paneTab === id ? ' is-on' : ''}" aria-selected="${String(this.paneTab === id)}" data-fb-tab="${id}"${id === 'feedback' ? ` aria-keyshortcuts="${shortcutAria(shortcutAssignments().panel)}"` : ''}>${label}${id === 'feedback' && n ? ` ${badge}` : ''}</button>`;
      return { bar: '', row, tabs: `<div class="segmented cf-tabs" role="tablist" aria-label="Pane view">${tab('canvas', 'Canvas')}${tab('feedback', 'Feedback')}</div>` };
    }
    const chip = session.posted ? `<span class="cf-chip is-ok">${icon(CHECK)}${context.ticket === null ? 'Sent to T3 Code' : `Posted to GitHub · #${String(context.ticket)}`}</span>` : '';
    const toggle = `<button type="button" class="ghost cf-toggle${this.panelOpen ? ' is-on' : ''}" data-fb-act="panel" aria-pressed="${String(this.panelOpen)}" aria-controls="vw-feedback" aria-keyshortcuts="${shortcutAria(shortcutAssignments().panel)}" title="Feedback panel (${shortcutAssignments().panel})">${icon(FEEDBACK_ICONS.panel)}<span class="vw-lbl">Feedback</span>${badge}<kbd>${shortcutAssignments().panel}</kbd></button>`;
    return { bar: `${chip}${toggle}<span class="vw-sep"></span>`, row, tabs: '' };
  }

  // ---------- paint ----------
  /** Whether the panel and the canvas show, for the viewer's stage layout. */
  visibility(size: CanvasSize): { panel: boolean; canvas: boolean } {
    if (size === 'full') return { panel: this.panelOpen, canvas: true };
    return { panel: this.paneTab === 'feedback', canvas: this.paneTab === 'canvas' };
  }
  paint(): void {
    const context = this.host.context();
    if (!context) return;
    const focus = document.activeElement instanceof HTMLElement && [this.aside, this.popLayer, this.barSlot].some((part) => part.contains(document.activeElement))
      ? [...document.activeElement.attributes].find((attr) => attr.name.startsWith('data-fb-'))
      : undefined;
    const textField = (el: Element | null | undefined): el is HTMLTextAreaElement | HTMLInputElement =>
      el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text');
    const caret = textField(document.activeElement) ? ([document.activeElement.selectionStart, document.activeElement.selectionEnd] as const) : null;
    const { panel, canvas } = this.visibility(context.size);
    this.aside.hidden = !panel;
    this.canvas.hidden = !canvas;
    this.canvas.parentElement?.classList.toggle('has-feedback', panel && canvas);
    this.canvas.classList.toggle('is-pinning', this.tool === 'pin');
    this.canvas.classList.toggle('is-selecting', this.tool === 'element' || this.tool === 'color');
    if (panel) setTrustedHtml(this.aside, this.panelHtml(context));
    this.paintBar(context, canvas);
    this.paintMarks();
    this.paintPopover();
    this.track();
    if (focus) {
      const target = [...document.querySelectorAll<HTMLElement>(`#canvas-viewer [${focus.name}]`)].find((el) => el.getAttribute(focus.name) === focus.value);
      target?.focus({ preventScroll: true });
      if (caret && textField(target)) target.setSelectionRange(caret[0], caret[1]);
    }
  }
  private repaint(): void {
    this.host.repaintToolbar();
    this.paint();
  }

  // ---------- the bar over the canvas (#322, E in #314) ----------
  private paintBar(context: FeedbackContext, canvasShown: boolean): void {
    const html = canvasShown ? this.barHtml(context) : '';
    if (html === this.barSlot.dataset['html']) return;
    // Keyed on the markup, so a repaint for a mark or a hover leaves the bar and its focus alone.
    this.barSlot.dataset['html'] = html;
    setTrustedHtml(this.barSlot, html);
    this.barSlot.hidden = html === '';
  }
  private ticketUrl(context: FeedbackContext): string | null {
    const repo = prototypeAssetRepo(context.url.split(/[?#]/)[0] ?? '');
    return repo && context.ticket !== null ? `https://github.com/${repo}/issues/${String(context.ticket)}` : null;
  }
  private viewLink(url: string, label = 'View comment'): string {
    return `<a class="ghost cf-sm" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${icon(EXTERNAL)}${label}</a>`;
  }
  /** "Not posted" for GitHub's answer, said where the person will see it. */
  private failedText(context: FeedbackContext, session: Session, where: 'bar' | 'panel'): string {
    const ticket = `#${String(context.ticket)}`;
    const reason = session.failed ? ` ${session.failed.replace(/\.?$/, '.')}` : '';
    const notes = plural(session.marks.length, 'note');
    return where === 'bar'
      ? `GitHub did not answer.${reason} Your ${notes} ${session.marks.length === 1 ? 'is' : 'are'} still here. If the connection dropped while posting, check ${ticket} before you try again from the panel.`
      : `GitHub did not answer.${reason} Your ${notes} ${session.marks.length === 1 ? 'is' : 'are'} still here. If the connection dropped while posting, check ${ticket} before you try again so it isn’t posted twice.`;
  }
  private barHtml(context: FeedbackContext): string {
    const session = this.session();
    if (!session || context.ticket === null) return '';
    const where = `GitHub · #${String(context.ticket)}`;
    const check = this.ticketUrl(context);
    if (session.failed !== null && !session.posting)
      return `<div class="cf-bar is-warn" role="alert"><span class="cf-bar-ic">${icon(INFO)}</span><div class="cf-bar-t"><b>Not posted to ${where}</b><span>${escapeHtml(this.failedText(context, session, 'bar'))}</span></div><div class="cf-bar-row">${check ? this.viewLink(check, `Check #${String(context.ticket)}`) : ''}</div></div>`;
    const posted = session.posted;
    if (!posted || !session.bar) return '';
    const ticket = `#${String(context.ticket)}`;
    const message = canvasNotesThreadMessage(context.ticket, posted.url);
    const close = `<button type="button" class="iconbtn" data-fb-act="bar-close" aria-label="Dismiss the posted message">${icon(CLOSE)}</button>`;
    const ok = `<span class="cf-ok">${icon(CHECK)}</span>`;
    const shell = (warn: boolean, head: string, text: string, row: string): string =>
      `<div class="cf-bar${warn ? ' is-warn' : ''}" role="${warn ? 'alert' : 'status'}" aria-labelledby="cf-bar-h">${warn ? `<span class="cf-bar-ic">${icon(INFO)}</span>` : ok}<div class="cf-bar-t"><b id="cf-bar-h" tabindex="-1">${head}</b>${text}</div><div class="cf-bar-row">${row}</div>${close}</div>`;
    const view = this.viewLink(posted.url);
    const copy = `<button type="button" class="primary cf-sm" data-fb-act="bar-copy">${icon(COPY)}${session.copied ? 'Copied' : 'Copy message for T3 Code'}</button>`;
    const quote = (verb: string): string => `<span class="cf-msg">${verb}: “${escapeHtml(message)}”</span>`;
    if (posted.handOffId === null && !posted.linkedThread)
      return shell(false, `Posted to ${where}`, `<span>${T3_NEXT} Wayfinder doesn’t know this ticket’s thread, so paste the message there yourself.</span>${quote('Copies')}`, `${view}${copy}`);
    const send = session.send;
    if (send.state === 'sending')
      return shell(false, `Posted to ${where}`, `<span>Sending the link to your T3 Code thread for ${ticket}…</span>${quote('Sends')}`, `${view}<button type="button" class="primary cf-sm" data-fb-act="bar-send" disabled aria-busy="true">${SPIN}Sending…</button>`);
    if (send.state === 'sent')
      return shell(false, `Posted to ${where} · sent to T3 Code`, `<span>Your T3 Code thread for ${ticket} has the link, and the agent is reading it. Continue there.</span>`, this.host.opensThreads === false ? view : `${view}<button type="button" class="primary cf-sm" ${send.handOffId === null ? 'data-fb-act="bar-open"' : `data-open-handoff="${escapeHtml(send.handOffId)}"`}>${icon(PLAY)}Open T3 Code thread</button>`);
    if (send.state === 'failed')
      return shell(true, `Posted to ${where} · not sent to T3 Code`, `<span>${escapeHtml(send.reason)} The notes are safe on GitHub.</span>${quote('Sends')}`, `${copy}<button type="button" class="ghost cf-sm" data-fb-act="bar-send">${icon(REFRESH)}Try sending again</button>`);
    return shell(false, `Posted to ${where}`, `<span>${T3_NEXT} Send the link so the agent picks up these notes.</span>${quote('Sends')}`, `${view}<button type="button" class="primary cf-sm" data-fb-act="bar-send">${icon(FEEDBACK_ICONS.send)}Send to T3 Code</button>`);
  }
  private focusBar(selector = '#cf-bar-h'): void {
    this.barSlot.querySelector<HTMLElement>(selector)?.focus();
  }
  /** Moves marks with the canvas's scroll; cheap enough for every layout message. */
  private paintMarks(): void {
    const context = this.host.context();
    if (!context) return;
    const session = this.session();
    const posted = session?.posted ? ' is-posted' : '';
    const view = this.viewport;
    const inside = (rect: Rect): boolean =>
      !view || (rect.left + rect.width >= view.left && rect.left <= view.left + view.width && rect.top + rect.height >= view.top && rect.top <= view.top + view.height);
    const marks = this.shown(context)
      .map((index) => {
        const mark = this.marks[index]!;
        const rect = this.layout.get(mark.id);
        if (!rect || !inside(rect)) return '';
        const open = this.editing === mark.id ? ' is-open' : '';
        const label = escapeHtml(`${this.title(context, index)}: ${mark.note.trim() || 'no note yet'}`);
        const n = String(this.num(context, index));
        if (mark.type === 'pin')
          return `<button type="button" class="cf-pin${open}${posted}" style="left:${String(rect.left)}px;top:${String(rect.top)}px" data-fb-mark="${String(mark.id)}" aria-label="${label}. Arrow keys move it."><span>${n}</span></button>`;
        const chip =
          mark.type === 'color'
            ? `<span class="cf-el-colors" aria-hidden="true"><i style="background:${safeColor(mark.from)}"></i><i style="background:${safeColor(mark.to)}"></i></span>`
            : '';
        return `<button type="button" class="cf-el${open}${posted}" style="left:${String(rect.left)}px;top:${String(rect.top)}px;width:${String(rect.width)}px;height:${String(rect.height)}px" data-fb-mark="${String(mark.id)}" aria-label="${label}"><span class="cf-el-n">${n}</span>${chip}</button>`;
      })
      .join('');
    const shownPart = this.tool === 'element' || this.tool === 'color' ? this.outlined() : null;
    const hover = shownPart
      ? `<div class="cf-hover" style="left:${String(shownPart.rect.left)}px;top:${String(shownPart.rect.top)}px;width:${String(shownPart.rect.width)}px;height:${String(shownPart.rect.height)}px"><span>${escapeHtml(shownPart.name)}</span></div>`
      : '';
    const capture = this.tool && !this.offReason(this.tool, context)
      ? `<div class="cf-capture" data-fb-capture tabindex="-1" aria-hidden="true"></div>`
      : '';
    const selecting = (this.tool === 'element' || this.tool === 'color') && capture;
    const verb = this.tool === 'color' ? 'Pick the colour of' : 'Select';
    const targets = selecting
      ? this.targets
          .filter((target) => inside(target.rect))
          .map(
            (target) =>
              `<button type="button" class="cf-target" style="left:${String(target.rect.left)}px;top:${String(target.rect.top)}px;width:${String(target.rect.width)}px;height:${String(target.rect.height)}px" data-fb-target="${escapeHtml(target.key)}" aria-label="${verb} ${escapeHtml(target.name)}"><span>${escapeHtml(target.name)}</span></button>`,
          )
          .join('')
      : '';
    const hint = this.hintHtml(context);
    const focused =
      document.activeElement instanceof HTMLElement && this.marksLayer.contains(document.activeElement)
        ? [...document.activeElement.attributes].find((attr) => attr.name.startsWith('data-fb-'))
        : undefined;
    const html = `${capture}${hover}${marks}${targets}${hint}`;
    // A board scroll still reports layout with no marks. Keep the unchanged hint
    // mounted instead of rebuilding its DOM on every frame.
    if (html !== this.marksHtml) {
      // The capture layer stays mounted: Chrome fires no click when the element pressed is replaced before the
      // release, so an outline that changes mid-click would otherwise lose the pick.
      const kept = capture && this.marksLayer.firstElementChild?.matches('[data-fb-capture]') ? this.marksLayer.firstElementChild : null;
      if (kept) {
        while (kept.nextSibling) kept.nextSibling.remove();
        insertTrustedHtml(kept, 'afterend', html.slice(capture.length));
      } else setTrustedHtml(this.marksLayer, html);
      this.marksHtml = html;
      if (focused) {
        this.refocusing = true;
        [...this.marksLayer.querySelectorAll<HTMLElement>(`[${focused.name}]`)].find((el) => el.getAttribute(focused.name) === focused.value)?.focus({ preventScroll: true });
        this.refocusing = false;
      }
    }
    this.placePopover();
  }
  private hintHtml(context: FeedbackContext): string {
    if (this.notice) return `<div class="cf-hint is-soft" role="status">${icon(INFO)}${escapeHtml(this.notice)}</div>`;
    if (this.editing !== null) return '';
    if (this.tool === 'pin') return `<div class="cf-hint" role="status">${icon(FEEDBACK_ICONS.pin)}Click to drop a pin. Enter drops one in the middle; arrow keys move it. <kbd>Esc</kbd> stops.</div>`;
    if (this.tool === 'element') return `<div class="cf-hint" role="status">${icon(FEEDBACK_ICONS.cursor)}Hover or Tab to an element, then click or press Enter. <kbd>Esc</kbd> stops.${STEP_KEYS}</div>`;
    if (this.tool === 'color') return `<div class="cf-hint" role="status">${icon(FEEDBACK_ICONS.drop)}Pick an element to change its colour. <kbd>Esc</kbd> stops.${STEP_KEYS}</div>`;
    if (this.bridged(context) && context.option === null && context.source !== 'loading')
      return `<div class="cf-hint is-soft" role="status">${icon(INFO)}Open an option to pin it. Notes work here too.</div>`;
    return '';
  }
  private paintPopover(): void {
    const context = this.host.context();
    const index = this.marks.findIndex((mark) => mark.id === this.editing);
    const mark = this.marks[index];
    if (!context || !mark || !this.onCanvas(mark) || this.session()?.posted || !this.shown(context).includes(index)) {
      setTrustedHtml(this.popLayer, '');
      return;
    }
    const title = escapeHtml(this.title(context, index));
    const variants = this.currentPage(context).options;
    const optionField =
      context.source === 'page' && mark.type === 'pin' && variants.length
        ? `<label class="cf-field">Option<select class="input" data-fb-option="${String(mark.id)}">${variants.map((v) => `<option value="${escapeHtml(v.id)}"${v.id === mark.option ? ' selected' : ''}>${escapeHtml(`${v.id} · ${v.name}`)}</option>`).join('')}</select></label>`
        : '';
    const color = mark.type === 'color' ? this.colorEditor(mark) : '';
    setTrustedHtml(
      this.popLayer,
      `<div class="cf-pop${mark.type === 'color' ? ' is-color' : ''}" role="dialog" aria-label="${title}">
        <div class="cf-pop-head"><b>${title}</b><span>${escapeHtml(markScope(mark))}</span></div>
        ${optionField}${color}
        <textarea class="input" rows="2" data-fb-note="${String(mark.id)}" aria-label="Note for ${title}" placeholder="${mark.type === 'color' ? 'Why this colour? (optional)' : 'What should change here?'}">${escapeHtml(mark.note)}</textarea>
        <div class="cf-pop-foot"><button type="button" class="iconbtn" data-fb-del="${String(mark.id)}" aria-label="Delete ${title}">${icon(FEEDBACK_ICONS.trash)}</button><span class="topbar-spacer"></span><button type="button" class="primary" data-fb-act="done">Done</button></div>
      </div>`,
    );
    this.placePopover();
  }
  /** Beside its mark, inside the canvas. */
  private placePopover(): void {
    const pop = this.popLayer.querySelector<HTMLElement>('.cf-pop');
    const rect = this.editing === null ? undefined : this.layout.get(this.editing);
    if (!pop) return;
    if (!rect) {
      pop.style.left = '8px';
      pop.style.top = '8px';
      return;
    }
    const box = this.canvas.getBoundingClientRect();
    const small = rect.width < 60;
    let x = (small ? rect.left + 18 : rect.left + Math.min(rect.width, 120)) + 10;
    if (x + pop.offsetWidth > box.width - 8) x = rect.left - pop.offsetWidth - 14;
    const y = small ? rect.top - 30 : rect.top + 8;
    pop.style.left = `${String(clamp(x, 8, box.width - pop.offsetWidth - 8))}px`;
    pop.style.top = `${String(clamp(y, 8, box.height - pop.offsetHeight - 8))}px`;
  }
  private colorEditor(mark: Mark): string {
    const to = safeColor(mark.to),
      from = safeColor(mark.from);
    const hsv = this.hsv ?? toHsv(to);
    const id = String(mark.id);
    const value = this.fmt === 'hex' ? to : rgbText(to);
    const presets = this.presets();
    const tab = (key: 'canvas' | 'project' | 'basic', name: string): string =>
      `<button type="button" class="seg${this.ptab === key ? ' is-on' : ''}" role="tab" aria-selected="${String(this.ptab === key)}" data-fb-ptab="${key}">${name}</button>`;
    const group = this.ptab === 'canvas' ? 'Colours on this canvas' : this.ptab === 'project' ? 'Project colours' : 'Basic colours';
    return `<div class="cf-cmp"><span class="cf-sw" style="background:${from}" aria-hidden="true"></span><code>${from}</code><span aria-hidden="true">→</span><span class="cf-sw" data-fb-tosw style="background:${to}" aria-hidden="true"></span><code data-fb-tocode>${to}</code></div>
      <div class="cf-sv" data-fb-sv="${id}" style="background-color:hsl(${String(Math.round(hsv.h))} 100% 50%)"><span class="cf-sv-dot" tabindex="0" role="slider" aria-label="Saturation and brightness" aria-valuetext="saturation ${String(Math.round(hsv.s * 100))}%, brightness ${String(Math.round(hsv.v * 100))}%" data-fb-svdot="${id}" style="left:${String(hsv.s * 100)}%;top:${String((1 - hsv.v) * 100)}%"></span></div>
      <input type="range" class="cf-hue" min="0" max="359" value="${String(Math.round(hsv.h))}" data-fb-hue="${id}" aria-label="Hue" />
      <div class="cf-val"><div class="segmented" role="group" aria-label="Colour format"><button type="button" class="seg${this.fmt === 'hex' ? ' is-on' : ''}" aria-pressed="${String(this.fmt === 'hex')}" data-fb-fmt="hex">Hex</button><button type="button" class="seg${this.fmt === 'rgb' ? ' is-on' : ''}" aria-pressed="${String(this.fmt === 'rgb')}" data-fb-fmt="rgb">RGB</button></div><input class="input" data-fb-colorval="${id}" value="${value}" aria-label="Colour, as hex or rgb. Paste either." spellcheck="false" /></div>
      <div class="segmented cf-ptabs" role="tablist" aria-label="Preset colours">${tab('canvas', 'This canvas')}${tab('project', 'Project')}${tab('basic', 'Basic')}</div>
      <div class="cf-swatches" role="group" aria-label="${group}">${presets.map(([c, n]) => `<button type="button" class="cf-swatch${c === to ? ' is-on' : ''}" style="background:${c}" data-fb-swatch="${id}" data-fb-color="${c}" aria-pressed="${String(c === to)}" aria-label="${escapeHtml(n)}, ${c}" title="${escapeHtml(n)} · ${c}"></button>`).join('')}</div>`;
  }
  private presets(): (readonly [string, string])[] {
    if (this.ptab === 'basic') return [...BASIC_COLORS];
    if (this.ptab === 'project') {
      const style = getComputedStyle(document.body);
      return PROJECT_COLOR_TOKENS.map(([token, name]) => [parseColor(cssHex(style.getPropertyValue(token)) ?? '') ?? '', `${name} (${token})`] as const).filter(([c]) => c);
    }
    return this.palette.filter(([c]) => HEX.test(c));
  }

  // ---------- the feedback panel ----------
  private markerHtml(context: FeedbackContext, index: number): string {
    const mark = this.marks[index]!;
    const n = String(this.num(context, index));
    if (mark.type === 'pin') return `<span class="cf-mk is-pin" aria-hidden="true">${n}</span>`;
    if (mark.type === 'element') return `<span class="cf-mk is-el" aria-hidden="true">${n}</span>`;
    if (mark.type === 'color') return `<span class="cf-mk is-color" aria-hidden="true" style="--to:${safeColor(mark.to)}">${n}</span>`;
    return `<span class="cf-mk is-plain" aria-hidden="true">${icon(FEEDBACK_ICONS.note)}</span>`;
  }
  private rowHtml(context: FeedbackContext, index: number): string {
    const mark = this.marks[index]!;
    const title = escapeHtml(this.title(context, index));
    const id = String(mark.id);
    const meta =
      mark.type === 'color'
        ? `<span class="cf-row-colors"><i style="background:${safeColor(mark.from)}"></i><code>${safeColor(mark.from)}</code>→<i style="background:${safeColor(mark.to)}"></i><code>${safeColor(mark.to)}</code></span>`
        : '';
    const kind = this.onCanvas(mark)
      ? `<button type="button" class="cf-row-kind" data-fb-show="${id}" title="Show it on the canvas">${title}</button>`
      : `<span class="cf-row-kind">${title}</span>`;
    return `<div class="cf-row${this.editing === mark.id ? ' is-open' : ''}">${this.markerHtml(context, index)}<div class="cf-row-main">${kind}${meta}<textarea class="input" rows="2" data-fb-note="${id}" aria-label="Note for ${title}" placeholder="What should change?">${escapeHtml(mark.note)}</textarea></div><button type="button" class="iconbtn" data-fb-del="${id}" aria-label="Delete ${title}">${icon(FEEDBACK_ICONS.trash)}</button></div>`;
  }
  comment(context = this.host.context()): string {
    if (!context) return '';
    return canvasNotesComment(this.notesContext(context), this.marks);
  }
  private card(context: FeedbackContext, posted: boolean): string {
    const thread = context.standalone && context.ticket === null;
    const ticket = thread ? 'T3 Code' : context.ticket === null ? '' : `#${String(context.ticket)}`;
    const sent = posted ? this.session()?.posted : null;
    const md = sent ? sent.body : this.comment(context);
    const url = sent?.url ?? null;
    const open = posted && url ? `<a class="ghost cf-sm" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${icon(EXTERNAL)}Open</a>` : '';
    const heading = thread ? (posted ? 'Sent notes for' : 'Notes for') : (posted ? 'Posted on' : 'Comment on');
    return `<article class="cf-gh" aria-label="${heading} ${ticket}">
      <header class="cf-gh-head"><span>${heading} <b>${escapeHtml(context.title)}</b></span>${open}</header>
      <div class="cf-gh-tabs segmented" role="group" aria-label="Preview of the comment on ${ticket}"><button type="button" class="seg${this.markdownView ? '' : ' is-on'}" aria-pressed="${String(!this.markdownView)}" data-fb-view="rendered">Preview</button><button type="button" class="seg${this.markdownView ? ' is-on' : ''}" aria-pressed="${String(this.markdownView)}" data-fb-view="markdown">Markdown</button></div>
      ${this.markdownView ? `<pre class="cf-gh-md">${escapeHtml(md)}</pre>` : `<div class="cf-gh-body">${commentPreviewHtml(md)}</div>`}
    </article>`;
  }
  private panelHtml(context: FeedbackContext): string {
    const thread = context.standalone && context.ticket === null;
    const ticket = thread ? 'T3 Code' : context.ticket === null ? 'the prototype ticket' : `#${String(context.ticket)}`;
    const close = `<button type="button" class="iconbtn" data-fb-act="panel-close" aria-label="Close the feedback panel (${shortcutAssignments().panel})" title="Close (${shortcutAssignments().panel})">${icon(CLOSE)}</button>`;
    if (this.panel === 'review') {
      const session = this.session();
      const posting = session?.posting ?? false;
      const failed = !posting && session?.failed != null;
      if (thread) {
        const error = failed && session ? `<p role="alert">${escapeHtml(session.failed ?? '')} Your notes are still here.</p>` : '';
        const copy = session?.copied ? 'Copied' : 'Copy notes';
        const linked = context.threadLinked;
        const description = linked ? 'These notes go to the T3 Code thread that created this prototype.' : 'This prototype has no linked thread on this computer. Copy the notes into T3 Code.';
        const send = linked ? `<button type="button" class="primary" data-fb-act="post"${posting ? ' disabled aria-busy="true"' : ''}>${posting ? 'Sending…' : 'Send to T3 Code'}</button>` : '';
        return `<header class="cf-panel-head"><button type="button" class="iconbtn" data-fb-act="panel-edit" aria-label="Back to edit">${icon(FEEDBACK_ICONS.left)}</button><h2>Review before sending</h2><span class="topbar-spacer"></span>${close}</header>
          <div class="cf-panel-body"><p class="cf-muted">${description}</p>${error}${this.card(context, false)}</div>
          <footer class="cf-panel-foot"><button type="button" class="${linked ? 'ghost' : 'primary'}" data-fb-act="copy-notes">${copy}</button><span class="topbar-spacer"></span>${send}</footer>`;
      }
      const where = context.ticket === null ? 'GitHub' : `GitHub · #${String(context.ticket)}`;
      const check = this.ticketUrl(context);
      // The side pane and the floating window hide the canvas on this tab, so the bar's explanation shows here.
      const error =
        failed && session && context.size !== 'full' && context.ticket !== null
          ? `<div class="cf-banner" role="alert">${icon(INFO)}<div class="cf-banner-t"><b>Not posted to ${where}</b><span>${escapeHtml(this.failedText(context, session, 'panel'))}</span>${check ? this.viewLink(check, `Check #${String(context.ticket)}`) : ''}</div></div>`
          : '';
      const disabled = context.ticket === null ? ' disabled title="Wayfinder does not know this canvas’s ticket"' : posting ? ' disabled aria-busy="true"' : '';
      const label = posting ? `${SPIN}Posting to GitHub…` : failed ? `${icon(REFRESH)}Try again` : `${icon(FEEDBACK_ICONS.send)}Post to ${where}`;
      return `<header class="cf-panel-head"><button type="button" class="iconbtn" data-fb-act="panel-edit" aria-label="Back to edit">${icon(FEEDBACK_ICONS.left)}</button><h2>Review before posting</h2><span class="topbar-spacer"></span>${close}</header>
        <div class="cf-panel-body"><p class="cf-muted">Exactly what goes to GitHub, as a comment on ${ticket}. It does not go to your T3 Code thread. Your marks stay on the canvas while you read.</p>${this.card(context, false)}${error}</div>
        <footer class="cf-panel-foot"><button type="button" class="ghost" data-fb-act="panel-edit">Edit</button><span class="topbar-spacer"></span><button type="button" class="primary" data-fb-act="post"${disabled}>${label}</button></footer>`;
    }
    if (this.panel === 'posted' && this.session()?.posted) {
      return `<header class="cf-panel-head"><span class="cf-ok">${icon(CHECK)}</span><h2>${thread ? 'Sent to T3 Code' : `Posted to GitHub · ${ticket}`}</h2><span class="topbar-spacer"></span>${close}</header>
        <div class="cf-panel-body">${thread ? '' : `<p class="cf-muted">${T3_NEXT}</p>`}${this.card(context, true)}</div>
        <footer class="cf-panel-foot"><span class="topbar-spacer"></span><button type="button" class="ghost" data-fb-act="panel-fresh">Start new feedback</button></footer>`;
    }
    const page = this.currentPage(context);
    const current = this.currentOption(context);
    const all = [...this.marks.keys()];
    const group = (title: string, rows: number[], add: string): string =>
      `<section class="cf-group"><h3>${title}</h3>${rows.map((index) => this.rowHtml(context, index)).join('')}${add}</section>`;
    const sorted = (rows: number[]): number[] => rows.sort((a, b) => this.num(context, a) - this.num(context, b));
    const pageRows = sorted(all.filter((index) => this.marks[index]!.option === null && this.marks[index]!.page === page.id));
    const showing = (id: string): string => (id === current ? ' <span class="cf-tag">Showing</span>' : '');
    const groups = page.options
      .map((option) => {
        const rows = sorted(all.filter((index) => this.marks[index]!.option === option.id && this.marks[index]!.page === page.id));
        if (!rows.length && option.id !== current) return '';
        return group(
          `${escapeHtml(markScope({ option: option.id, optionName: option.name }))}${showing(option.id)}`,
          rows,
          `<button type="button" class="cf-add" data-fb-addnote="${escapeHtml(option.id)}">${icon(PLUS)}Note on ${escapeHtml(option.id)}</button>`,
        );
      })
      .join('');
    const elsewhere = [...new Set(this.marks.filter((mark) => mark.page !== page.id).map((mark) => mark.page))]
      .map((other) => {
        const rows = sorted(all.filter((index) => this.marks[index]!.page === other));
        return group(escapeHtml(this.marks[rows[0]!]!.pageTitle), rows, '');
      })
      .join('');
    const chooser =
      context.source === 'none' && page.options.length
        ? `<label class="cf-field">Which option is showing? This canvas does not say.<select class="input" data-fb-cur>${page.options.map((o) => `<option value="${escapeHtml(o.id)}"${o.id === current ? ' selected' : ''}>${escapeHtml(`${o.id} · ${o.name}`)}</option>`).join('')}</select></label>`
        : '';
    const warn =
      context.source === 'none'
        ? `<div class="cf-banner">${icon(INFO)}<span>This canvas did not answer, so pins, elements and colours are off. Notes still work on a whole option or the whole page.</span></div>`
        : context.source === 'page'
          ? `<div class="cf-banner is-info">${icon(INFO)}<span>Snapshot: pins mark the page. Elements and colours are off.</span></div>`
          : '';
    const n = this.marks.length;
    return `<header class="cf-panel-head"><h2>Feedback</h2>${n ? `<span class="badge">${String(n)}</span>` : ''}<span class="topbar-spacer"></span><span class="cf-muted">Notes for ${ticket}</span>${close}</header>
      <div class="cf-panel-body">${warn}${chooser}${group('Whole page', pageRows, `<button type="button" class="cf-add" data-fb-addnote="">${icon(PLUS)}Note on the whole page</button>`)}${groups}${elsewhere}</div>
      <footer class="cf-panel-foot"><span class="cf-muted">${plural(n, 'note')}</span><span class="topbar-spacer"></span><button type="button" class="primary" data-fb-act="panel-review"${n ? '' : ' disabled title="Add a note first"'}>Review</button></footer>`;
  }

  // ---------- the canvas bridge ----------
  /** Tell the canvas which marks to report positions for. */
  track(): void {
    const context = this.host.context();
    if (!context || !(context.source === 'dom' || context.source === 'engine' || context.source === 'page')) return;
    const marks = this.shown(context).map((index) => {
      const mark = this.marks[index]!;
      if (mark.type !== 'pin') return { id: mark.id, selector: mark.selector ?? '' };
      return { id: mark.id, x: mark.x ?? 0, y: mark.y ?? 0, ...(mark.anchor ?? {}) };
    });
    this.host.send({ type: 'marks', marks });
  }
  onLayout(marks: readonly { id: number; rect: Rect | null }[], viewport: Rect): void {
    this.layout = new Map(marks.map((mark) => [mark.id, mark.rect]));
    this.viewport = viewport;
    // The canvas moved: what can be selected moved with it, and a still pointer is over something else.
    this.askTargets();
    // A focused target's stepped outline was placed after the pointer's, so it is what follows the canvas.
    const at = this.pointerAt();
    if (this.stepping) this.stepFrom(this.stepping.target, this.stepping.level, false);
    else if (this.hover?.target !== undefined) this.stepFrom(this.hover.target, this.hover.level, false);
    else if (at && (this.tool === 'element' || this.tool === 'color')) this.hoverAt(at.x, at.y);
    this.paintMarks();
  }
  onTargets(items: readonly { name: string; selector: string; rect: Rect }[]): void {
    this.targets = items.map((item) => ({ key: item.selector, name: item.name, rect: item.rect }));
    if (this.tool === 'element' || this.tool === 'color') this.paintMarks();
  }
  private askTargets(): void {
    if (this.tool === 'element' || this.tool === 'color') this.host.send({ type: 'targets' });
  }
  /** A tool key pressed while focus was inside the canvas, which the canvas left alone. */
  canvasKey(key: string): void {
    const assignments = shortcutAssignments();
    const tool = FEEDBACK_TOOLS.find((candidate) => assignments[candidate.id] === key);
    if (tool) this.useTool(tool.id);
    else if (key === assignments.panel) this.togglePanel();
  }
  onHit(hit: CanvasHit): void {
    const asked = this.requests.get(hit.requestId);
    this.requests.delete(hit.requestId);
    const context = this.host.context();
    if (!asked || !context) return;
    const purpose = asked.purpose;
    if (purpose === 'hover') {
      this.hoverPending = false;
      // Outline nothing from an answer about another canvas, page or option, or for a point the pointer has left.
      const at = this.pointerAt();
      const fresh = asked.where === this.where(context) && at?.x === asked.x && at.y === asked.y;
      const was = this.hover;
      const widened = was && was.target === undefined && was.level > 0 ? was.chain[was.level - 1] : undefined;
      // A keyboard step placed since this was asked is the newer outline. A widened outline the pointer is still
      // inside stays until the answer for where the pointer is now.
      const keep = hit.requestId < this.lastStep || (!fresh && widened && at && asked.where === this.where(context) && within(widened.rect, at.x, at.y));
      if (!keep) {
        this.hover =
          fresh && !hit.miss && hit.rect && hit.name
            ? { rect: hit.rect, name: hit.name, selector: hit.selector, x: asked.x, y: asked.y, where: asked.where, chain: hit.chain ?? [], level: 0 }
            : null;
        // A widened outline holds while the pointer stays inside it, whichever part of it the pointer is over.
        if (this.hover && widened) {
          const level = this.hover.chain.findIndex((part) => part.selector === widened.selector);
          if (level >= 0 && within(this.hover.chain[level]!.rect, asked.x, asked.y)) this.hover.level = level + 1;
        }
        this.paintMarks();
      }
      if (this.hoverAgain) {
        const { x, y } = this.hoverAgain;
        this.hoverAgain = null;
        this.hoverAt(x, y);
      }
      return;
    }
    // A late answer about another canvas, page or option describes nothing on screen.
    if (asked.where !== this.where(context)) return;
    if (purpose === 'step') return this.stepped(hit, asked);
    if (hit.miss) return;
    if (hit.palette) this.palette = hit.palette;
    if (purpose === 'near') {
      // A moved pin takes the name of whatever it now sits on.
      const mark = this.marks.find((candidate) => candidate.id === asked.mark);
      if (mark && this.latestNear.get(mark.id) === hit.requestId) {
        this.latestNear.delete(mark.id);
        mark.near = hit.name;
        mark.x = clamp(hit.x, 0, 1);
        mark.y = clamp(hit.y, 0, 1);
        const anchor = anchorOf(hit);
        if (anchor) mark.anchor = anchor;
        else delete mark.anchor;
        this.save(this.session());
      }
      this.paint();
      return;
    }
    if (purpose !== this.tool) return;
    const page = this.currentPage(context);
    // A snapshot's pin starts on the option its tile opened, or the first; the popover can change it.
    const option =
      context.source === 'page' ? ((page.options.find((o) => o.id === context.variant) ?? page.options[0])?.id ?? null) : this.currentOption(context);
    const base = { page: page.id, pageTitle: page.title, option, optionName: this.optionName(context, page.id, option), note: '' };
    if (purpose === 'pin') {
      const anchor = anchorOf(hit);
      return this.add({ ...base, type: 'pin', x: clamp(hit.x, 0, 1), y: clamp(hit.y, 0, 1), near: hit.name, ...(anchor ? { anchor } : {}) });
    }
    if (!hit.selector) return this.say('Pick an element on the option, not the space around it.');
    const element = hit.name ?? 'element';
    if (purpose === 'element') return this.add({ ...base, type: 'element', element, selector: hit.selector });
    const color = hit.color && HEX.test(hit.color) ? hit.color : '#000000';
    return this.add({ ...base, type: 'color', element, selector: hit.selector, from: color, to: color });
  }
  private where(context: FeedbackContext): string {
    return JSON.stringify([context.url, this.currentPage(context).id, this.currentOption(context)]);
  }
  /** With `selector`, the canvas answers for that element, so it is what gets picked whatever lies at the point. */
  private request(
    purpose: 'hover' | 'near' | 'step' | FeedbackTool,
    x: number,
    y: number,
    { mark, selector }: { mark?: number; selector?: string } = {},
  ): number | null {
    const requestId = this.nextRequest++;
    const context = this.host.context();
    if (!context) return null;
    this.requests.set(requestId, { purpose, where: this.where(context), x, y, ...(mark === undefined ? {} : { mark }) });
    if (purpose === 'near' && mark !== undefined) this.latestNear.set(mark, requestId);
    this.host.send({ type: 'hitTest', requestId, x, y, ...(selector ? { selector } : {}), ...(purpose === 'color' ? { palette: true } : {}) });
    return requestId;
  }
  /**
   * A pointer pick asks about the point the outline is, or is about to be, asked for: the last pointer position.
   * Chrome truncates a click's coordinates to whole pixels while pointer moves keep fractions, so the click's own
   * point can be another element near an edge. The outline's element is sent too once its answer is in and is
   * for that position, page and option; until then the bridge answers the same point the hover asks. A pin drops
   * at the click.
   */
  private pick(tool: FeedbackTool, x: number, y: number): void {
    const context = this.host.context();
    const at = this.pointerAt();
    const settled = tool === 'pin' || !context ? null : this.settledHover();
    // An outline widened with the arrow keys is what a click inside it saves, once it is answered for this point.
    const widened = settled && settled.level > 0 ? this.outlined() : null;
    if (widened && within(widened.rect, x, y)) this.request(tool, x, y, { selector: widened.selector });
    else if (tool === 'pin' || !context || !at || Math.hypot(at.x - x, at.y - y) > HOVER_SLOP) this.request(tool, x, y);
    else this.request(tool, at.x, at.y, settled?.selector ? { selector: settled.selector } : {});
  }
  /** The pointer's outline, when its answer is in and is for the pointer's current point, page and option. */
  private settledHover(): NonNullable<CanvasFeedback['hover']> | null {
    const context = this.host.context();
    const at = this.pointerAt();
    const hover = this.hover;
    if (!context || !at || !hover || hover.target !== undefined || this.hoverPending || this.hoverAgain) return null;
    return hover.x === at.x && hover.y === at.y && hover.where === this.where(context) ? hover : null;
  }
  /** The pointer's point in the canvas as it is now placed. */
  private pointerAt(): { x: number; y: number } | null {
    if (!this.pointer) return null;
    const box = this.canvas.getBoundingClientRect();
    return { x: this.pointer.clientX - box.left, y: this.pointer.clientY - box.top };
  }
  /** The pointer left the capture layer: its outline and any answer still coming describe nothing it points at. */
  private leave(): void {
    this.pointer = null;
    this.hoverAgain = null;
    if (!this.hover) return;
    this.hover = null;
    this.paintMarks();
  }
  private hoverAt(x: number, y: number): void {
    if (this.hoverPending) {
      this.hoverAgain = { x, y };
      return;
    }
    this.hoverPending = true;
    this.lastHover = this.request('hover', x, y) ?? this.lastHover;
  }
  /** The part the outline shows: the exact part, or the container the arrow keys widened it to. */
  private outlined(): CanvasPart | null {
    const hover = this.hover;
    if (!hover) return null;
    const part = hover.level > 0 ? hover.chain[hover.level - 1] : undefined;
    return part ?? (hover.selector === null ? { name: hover.name, selector: '', rect: hover.rect } : { name: hover.name, selector: hover.selector, rect: hover.rect });
  }
  /**
   * Asks for a keyboard target's containers, to outline the one `level` steps out from it. A question still
   * unanswered is dropped: only the newest answer is applied.
   */
  private stepFrom(key: string, level: number, announce: boolean): void {
    const target = this.targets.find((candidate) => candidate.key === key);
    const rect = target?.rect ?? this.hover?.rect;
    if (!rect) return;
    const pending = this.stepping;
    if (pending) this.requests.delete(pending.requestId);
    this.stepping = null;
    const requestId = this.request('step', rect.left + rect.width / 2, rect.top + rect.height / 2, { selector: key });
    if (requestId === null) return;
    this.lastStep = requestId;
    this.stepping = { requestId, target: key, level, announce: announce || (pending?.target === key && pending.announce) };
  }
  private stepped(hit: CanvasHit, asked: { x: number; y: number }): void {
    const stepping = this.stepping;
    if (stepping?.requestId !== hit.requestId) return;
    // Answered, even by a miss: the next press asks again.
    this.stepping = null;
    // A miss outlines nothing, and a pointer hover asked since the step is the newer outline.
    if (hit.miss || hit.requestId < this.lastHover) return;
    // Focus moved on before the answer: the outline belongs to the target focused now. An answer for another
    // element came from the point because the target's selector no longer finds it: it says nothing about the target.
    if (this.focusedTarget() !== stepping.target || hit.selector !== stepping.target || !hit.rect || !hit.name) return;
    const context = this.host.context();
    if (!context) return;
    const chain = hit.chain ?? [];
    const level = clamp(stepping.level, 0, chain.length);
    this.hover = { rect: hit.rect, name: hit.name, selector: hit.selector, x: asked.x, y: asked.y, where: this.where(context), chain, level, target: stepping.target };
    // A repeat for a canvas that moved keeps the outline quietly; a press says where it went.
    if (stepping.announce) this.announceStep(level === stepping.level, stepping.level > 0);
    this.paintMarks();
  }
  /** Says what the outline now shows, or that it is already at the end the key moves towards. */
  private announceStep(moved: boolean, up: boolean): void {
    const hover = this.hover;
    if (!hover) return;
    if (!moved) return this.say(up ? 'Already the outermost container.' : 'Already the exact part.');
    const name = this.outlined()?.name ?? '';
    this.say(hover.level > 0 ? `${name}, ${plural(hover.level, 'step')} out` : name);
  }
  private focusedTarget(): string | null {
    const active = document.activeElement;
    return active instanceof HTMLElement && this.marksLayer.contains(active) ? (active.dataset['fbTarget'] ?? null) : null;
  }
  /** Up widens the outline one container out, Down narrows it back, each stopping at its end. */
  private step(by: 1 | -1): void {
    const focused = this.focusedTarget();
    const hover = this.hover;
    // The outline shown is the one asked for last: the pointer's, or a keyboard target's while it keeps focus.
    if (hover && (hover.target === undefined ? this.pointer !== null : hover.target === focused)) {
      const level = clamp(hover.level + by, 0, hover.chain.length);
      const moved = level !== hover.level;
      hover.level = level;
      this.announceStep(moved, by > 0);
      if (moved) this.paintMarks();
      // A canvas move is re-asking this target's containers: its answer keeps the level just chosen.
      const stepping = this.stepping;
      if (stepping && hover.target !== undefined && stepping.target === hover.target) stepping.level = level;
      return;
    }
    if (focused === null) return;
    // Presses while the target's containers are still being asked add up; the answer applies them all.
    if (this.stepping?.target === focused) {
      this.stepping.level = Math.max(0, this.stepping.level + by);
      this.stepping.announce = true;
      return;
    }
    if (by < 0) {
      this.say('Already the exact part.');
      return;
    }
    this.stepFrom(focused, 1, true);
  }

  // ---------- actions ----------
  private say(text: string): void {
    this.live.textContent = text;
  }
  private flash(text: string): void {
    this.notice = text;
    this.say(text);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.notice = null;
      this.paintMarks();
    }, 3000);
    this.paintMarks();
  }
  private add(mark: DraftMark): void {
    const session = this.session();
    const context = this.host.context();
    if (!session || !context) return;
    const added: Mark = { ...mark, id: this.nextId++, uid: newUid() };
    session.marks.push(added);
    this.say(`${this.title(context, session.marks.length - 1)} added.`);
    session.posted = null;
    this.save(session);
    this.edit(added.id);
  }
  private edit(id: number, focusNote = true): void {
    const session = this.session();
    const context = this.host.context();
    if (!session || !context) return;
    this.editing = id;
    session.posted = null;
    // Editing from Review or Posted goes back to the list, so Review never shows a stale comment.
    this.panel = 'edit';
    const mark = session.marks.find((candidate) => candidate.id === id);
    this.hsv = mark?.type === 'color' ? toHsv(safeColor(mark.to)) : null;
    if (mark && !this.onCanvas(mark)) {
      if (context.size === 'full') this.panelOpen = true;
      else this.paneTab = 'feedback';
    }
    this.repaint();
    if (focusNote && mark)
      (this.onCanvas(mark) ? this.popLayer : this.aside).querySelector<HTMLElement>(`[data-fb-note="${String(id)}"]`)?.focus();
  }
  private remove(id: number): void {
    const session = this.session();
    if (!session) return;
    session.marks = session.marks.filter((mark) => mark.id !== id);
    if (this.editing === id) this.editing = null;
    this.save(session);
    this.say('Deleted.');
    this.repaint();
  }
  useTool(id: ToolId): void {
    const context = this.host.context();
    if (!context) return;
    const off = this.offReason(id, context);
    if (off) return this.flash(off);
    if (context.size !== 'full') this.paneTab = id === 'note' ? 'feedback' : 'canvas';
    if (id === 'note') {
      const page = this.currentPage(context);
      const option = context.source === 'page' ? null : this.currentOption(context);
      return this.add({ type: 'note', page: page.id, pageTitle: page.title, option, optionName: this.optionName(context, page.id, option), note: '' });
    }
    this.tool = this.tool === id ? null : id;
    this.hover = null;
    // The pointer is on the tool button, not the canvas, until it moves there.
    this.pointer = null;
    this.hoverAgain = null;
    this.editing = null;
    this.targets = [];
    this.askTargets();
    this.repaint();
    this.marksLayer.querySelector<HTMLElement>('[data-fb-capture]')?.focus({ preventScroll: true });
  }
  togglePanel(): void {
    const context = this.host.context();
    if (!context) return;
    if (context.size === 'full') this.panelOpen = !this.panelOpen;
    else this.paneTab = this.paneTab === 'feedback' ? 'canvas' : 'feedback';
    this.repaint();
  }
  /** Esc stops a tool or closes a popover before the viewer uses it. */
  escape(): boolean {
    if (this.editing === null && this.tool === null) return false;
    this.editing = null;
    this.tool = null;
    this.hover = null;
    this.repaint();
    return true;
  }
  /** The canvas moved to another page or option: drop what belonged to the old one. */
  stateChanged(): void {
    const context = this.host.context();
    if (context && this.tool && this.offReason(this.tool, context)) this.tool = null;
    this.hover = null;
    this.hoverPending = false;
    this.hoverAgain = null;
    this.requests.clear();
    this.stepping = null;
    this.targets = [];
    this.askTargets();
    this.layout.clear();
    this.palette = [];
    if (context && this.editing !== null) {
      const index = this.marks.findIndex((mark) => mark.id === this.editing);
      const mark = this.marks[index];
      if (mark && this.onCanvas(mark) && !this.shown(context).includes(index)) this.editing = null;
    }
  }
  /** A new canvas opened in the viewer. */
  /** The canvas moved to a newer round: notes not yet posted go with it, so a refresh never drops a draft. */
  moveDrafts(from: string, to: string): void {
    const session = this.sessions.get(this.sessionKey(from));
    if (from === to || !session || session.posted || session.marks.length === 0) return;
    const there = this.sessions.get(this.sessionKey(to));
    this.sessions.delete(this.sessionKey(from));
    this.stamp(session);
    const left: Session = { ...session, marks: [], stamps: new Map(session.stamps), saving: false };
    if (there) {
      // The newer round already has a session: add these notes to it, and keep what it last posted.
      this.carry(session, there);
    } else {
      this.sessions.set(this.sessionKey(to), session);
      session.draft = draftKey(this.account, to);
      session.stamps.clear();
    }
    const moved = there ?? session;
    this.stamp(moved);
    this.stamp(left);
    this.drafts.run(() => {
      // The old round's copy goes only once the new round's is stored.
      if (moved.draft !== null && writeDraft(moved.draft, this.records(moved)) && left.draft !== null) writeDraft(left.draft, this.records(left));
      if (this.pull(moved)) this.repaint();
    });
  }
  reset(): void {
    this.tool = null;
    this.editing = null;
    this.hover = null;
    this.checkAccount(true);
    const session = this.session();
    if (session) this.pull(session);
    this.panel = session?.posted ? 'posted' : 'edit';
    this.dialog?.close();
    this.layout.clear();
    this.viewport = null;
  }
  /** Post, or ask first when these exact notes are already on GitHub. */
  private requestPost(): void {
    const context = this.host.context();
    const session = this.session();
    if (!context || !session || session.posting) return;
    if (session.last && session.last.body === this.comment(context)) return this.openPostAgain(context, session.last);
    void this.post();
  }
  private async post(): Promise<void> {
    const context = this.host.context();
    const session = this.session();
    if (!context || !session || (context.ticket === null && !(context.standalone && context.threadLinked)) || session.posting || !session.marks.length) return;
    const repo = prototypeAssetRepo(context.url.split(/[?#]/)[0] ?? '');
    if (!repo) return;
    const ticket = context.ticket;
    const body = this.comment(context);
    this.stamp(session);
    const started = Date.now();
    const sending = new Map(session.marks.map((mark) => [mark.uid, { form: sentForm(mark), at: session.stamps.get(mark.uid)?.at }]));
    session.posting = true;
    session.failed = null;
    this.say(ticket === null ? 'Sending to T3 Code…' : `Posting to GitHub, #${String(ticket)}…`);
    this.repaint();
    // The person may edit, or open another canvas, while GitHub answers: only the sent body counts.
    const here = (): boolean => this.session() === session;
    let focus: 'bar' | 'post' | null = null;
    try {
      const input = { ticket, body, ...(context.standalone ? { canvas: context.url } : {}) };
      const result = (await (this.host.post ?? postJson)(scopedApiPath(repo, 'canvas-notes'), input)) as { url?: unknown; handOffId?: unknown; linkedThread?: unknown; sentToThread?: unknown };
      if (ticket === null && result.sentToThread !== true) throw new Error('T3 Code did not confirm delivery.');
      const url = ticket === null ? '' : typeof result.url === 'string' && result.url.startsWith('https://github.com/') ? result.url : `https://github.com/${repo}/issues/${String(ticket)}`;
      const sent: Posted = { url, body, at: Date.now(), handOffId: typeof result.handOffId === 'string' ? result.handOffId : null, linkedThread: result.linkedThread === true };
      if (ticket !== null) session.last = sent;
      // The notes may have moved to a newer round or a just-read account meanwhile. Later edits stay unsent.
      for (const holder of this.sessions.values()) {
        const posted = holder.marks.filter((mark) => sending.has(mark.uid));
        for (const mark of posted) {
          const { form, at } = sending.get(mark.uid)!;
          holder.sent.set(mark.uid, form);
          // Posted as of when the post started, not of the answer: an edit another tab made in between is newer, and stays.
          if (at !== undefined && holder.stamps.get(mark.uid)?.at === at && sentForm(mark) === form) holder.stamps.set(mark.uid, { at: Math.max(started, at + 1), json: null });
        }
        if (posted.length) this.save(holder);
      }
      const current = here() ? this.host.context() : null;
      if (current && this.comment(current) === body) {
        session.posted = sent;
        session.bar = true;
        session.send = { state: 'idle' };
        session.copied = false;
        if (this.panel === 'review') this.panel = 'posted';
        this.editing = null;
        this.tool = null;
        if (ticket === null) {
          this.say('Sent to T3 Code.');
          return;
        }
        // E: the panel closes and the bar over the canvas says where the notes went.
        if (current.size === 'full') this.panelOpen = false;
        else this.paneTab = 'canvas';
        focus = 'bar';
        this.say(`Posted to GitHub, #${String(ticket)}. ${T3_NEXT}`);
      } else if (here()) this.say(`${ticket === null ? 'Sent to T3 Code' : `Posted to GitHub, #${String(ticket)}`}. Your later edits are not in it yet.`);
    } catch (error) {
      if (here()) {
        session.failed = (error as Error).message;
        focus = 'post';
        this.say(ticket === null ? 'Could not send to T3 Code. Your notes are still here.' : `Not posted to #${String(ticket)}. Your notes are still here.`);
      }
    } finally {
      session.posting = false;
      this.pull(session);
      this.repaint();
    }
    if (focus === 'bar') this.focusBar();
    if (focus === 'post') this.aside.querySelector<HTMLElement>('[data-fb-act="post"]')?.focus();
  }

  /** The post-again check: a modal with Cancel focused. Closing it returns focus to Post. */
  private openPostAgain(context: FeedbackContext, last: Posted): void {
    this.dialog?.close();
    const dialog = document.createElement('dialog');
    dialog.className = 'cf-dialog';
    dialog.setAttribute('aria-labelledby', 'cf-dialog-h');
    dialog.setAttribute('aria-describedby', 'cf-dialog-d');
    const where = `GitHub · #${String(context.ticket)}`;
    setTrustedHtml(
      dialog,
      `<h2 id="cf-dialog-h">Post these notes again?</h2>
      <p id="cf-dialog-d">These exact notes are already a comment on ${where}, posted ${escapeHtml(postedAgo(last.at))}. Posting again adds a second copy. Nothing goes to your T3 Code thread either way.</p>
      <div class="cf-dialog-row">${this.viewLink(last.url)}<span class="topbar-spacer"></span><button type="button" class="ghost" data-fb-act="dialog-cancel" autofocus>Cancel</button><button type="button" class="ghost cf-danger" data-fb-act="dialog-post">Post a second copy</button></div>`,
    );
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (this.dialog === dialog) this.dialog = null;
      if (dialog.returnValue !== 'post') this.aside.querySelector<HTMLElement>('[data-fb-act="post"]')?.focus();
    });
    (this.canvas.closest('#canvas-viewer') ?? document.body).append(dialog);
    this.dialog = dialog;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-fb-act="dialog-cancel"]')?.focus();
  }

  /** Send to T3 Code: the comment link into the prototype ticket's tracked thread, queued behind any running turn. */
  private async sendToThread(): Promise<void> {
    const context = this.host.context();
    const session = this.session();
    const posted = session?.posted;
    const repo = context ? prototypeAssetRepo(context.url.split(/[?#]/)[0] ?? '') : undefined;
    if (!context || !session || !posted || !repo || context.ticket === null || session.send.state === 'sending') return;
    const ticket = `#${String(context.ticket)}`;
    session.send = { state: 'sending' };
    this.say(`Sending to your T3 Code thread for ${ticket}…`);
    this.paint();
    this.focusBar();
    try {
      const result = (await (this.host.post ?? postJson)(scopedApiPath(repo, 'canvas-thread'), { ticket: context.ticket, url: posted.url })) as { handOffId?: unknown };
      session.send = { state: 'sent', handOffId: typeof result.handOffId === 'string' ? result.handOffId : posted.handOffId };
      this.say(`Sent to your T3 Code thread for ${ticket}.`);
    } catch (error) {
      const { message, reason } = error as Error & { reason?: unknown };
      if (reason === 'no-thread') {
        // The thread was forgotten since the post: offer the copy instead.
        posted.handOffId = null;
        posted.linkedThread = false;
        session.send = { state: 'idle' };
        this.say('Wayfinder doesn’t know this ticket’s thread. Copy the message instead.');
      } else {
        session.send = {
          state: 'failed',
          reason: reason === 'not-running' ? 'T3 Code isn’t running, so the message didn’t reach the thread.' : `T3 Code didn’t take the message (${message.replace(/\.$/, '')}).`,
        };
        this.say('Not sent to T3 Code. The notes are safe on GitHub.');
      }
    }
    if (this.session() !== session) return;
    this.paint();
    this.focusBar();
  }

  private async copyNotes(): Promise<void> {
    const session = this.session();
    if (!session) return;
    const body = this.comment();
    try {
      await navigator.clipboard.writeText(body);
      if (this.session() !== session || body !== this.comment()) return;
      session.copied = true;
      this.say('Notes copied.');
    } catch {
      if (this.session() !== session) return;
      this.markdownView = true;
      session.failed = 'Clipboard unavailable. Select the Markdown below to copy your notes.';
    }
    this.paint();
  }

  private async copyMessage(): Promise<void> {
    const context = this.host.context();
    const session = this.session();
    if (!context || !session?.posted || context.ticket === null) return;
    try {
      await navigator.clipboard.writeText(canvasNotesThreadMessage(context.ticket, session.posted.url));
      session.copied = true;
      this.say('Copied. Paste it in your T3 Code thread.');
    } catch {
      this.say('Could not copy. Select the message and copy it yourself.');
    }
    this.paint();
    this.focusBar('[data-fb-act="bar-copy"]');
  }

  /** Open T3 Code thread: the same hand-off control Home uses, which selects that thread in T3 Code. */
  private async openThread(id: string): Promise<void> {
    try {
      await (this.host.post ?? postJson)('/api/hand-offs/focus', { id });
      this.say('Opened your T3 Code thread.');
    } catch (error) {
      this.flash((error as Error).message);
    }
  }

  /** Open T3 Code thread for a thread found by its linked issue: the server finds it again, then selects it. */
  private async openLinkedThread(): Promise<void> {
    const context = this.host.context();
    const posted = this.session()?.posted;
    const repo = context ? prototypeAssetRepo(context.url.split(/[?#]/)[0] ?? '') : undefined;
    if (!context || !posted || !repo || context.ticket === null) return;
    try {
      await (this.host.post ?? postJson)(scopedApiPath(repo, 'canvas-thread-open'), { ticket: context.ticket, url: posted.url });
      this.say('Opened your T3 Code thread.');
    } catch (error) {
      this.flash((error as Error).message);
    }
  }

  private moveSelected(mark: Mark): void {
    // Ask the canvas what the pin now sits on, once the arrow keys settle. A question already out
    // describes where the pin was, so its answer must not move it back.
    this.latestNear.delete(mark.id);
    clearTimeout(this.nearTimer);
    this.nearTimer = setTimeout(() => {
      const rect = this.layout.get(mark.id);
      if (!rect) return;
      this.request('near', rect.left, rect.top, { mark: mark.id });
    }, 200);
  }
  private nearTimer: ReturnType<typeof setTimeout> | undefined;
  private setColor(id: number, hex: string, hsv: Hsv = toHsv(hex), repaint = true): void {
    const mark = this.marks.find((candidate) => candidate.id === id);
    if (!mark) return;
    mark.to = hex;
    this.hsv = hsv;
    this.save(this.session());
    if (repaint) return this.repaintKeepingPopover();
    // Light update while dragging, so the pointer keeps its capture.
    const pop = this.popLayer.querySelector<HTMLElement>('.cf-pop');
    if (!pop) return;
    pop.querySelector<HTMLElement>('[data-fb-sv]')!.style.backgroundColor = `hsl(${String(Math.round(hsv.h))} 100% 50%)`;
    const dot = pop.querySelector<HTMLElement>('[data-fb-svdot]')!;
    dot.style.left = `${String(hsv.s * 100)}%`;
    dot.style.top = `${String((1 - hsv.v) * 100)}%`;
    pop.querySelector<HTMLElement>('[data-fb-tosw]')!.style.background = hex;
    pop.querySelector<HTMLElement>('[data-fb-tocode]')!.textContent = hex;
    const value = pop.querySelector<HTMLInputElement>('[data-fb-colorval]')!;
    if (document.activeElement !== value) value.value = this.fmt === 'hex' ? hex : rgbText(hex);
    const chip = this.marksLayer.querySelector<HTMLElement>(`[data-fb-mark="${String(id)}"] .cf-el-colors i:last-child`);
    if (chip) chip.style.background = hex;
  }
  private repaintKeepingPopover(): void {
    this.paint();
  }

  /** Keys the viewer hands over while the canvas is open. Returns true when it used the key. */
  key(event: KeyboardEvent): boolean {
    const context = this.host.context();
    if (!context) return false;
    const target = event.target instanceof Element ? event.target : null;
    if (this.dialog?.open) return this.dialogKey(event, this.dialog);
    if (event.key === 'Escape') return this.escape();
    const dot = target?.closest<HTMLElement>('[data-fb-svdot]');
    if (dot && event.key.startsWith('Arrow')) {
      const step = event.shiftKey ? 0.1 : 0.02;
      const hsv = { ...(this.hsv ?? { h: 0, s: 0, v: 0 }) };
      if (event.key === 'ArrowLeft') hsv.s = clamp(hsv.s - step, 0, 1);
      if (event.key === 'ArrowRight') hsv.s = clamp(hsv.s + step, 0, 1);
      if (event.key === 'ArrowUp') hsv.v = clamp(hsv.v + step, 0, 1);
      if (event.key === 'ArrowDown') hsv.v = clamp(hsv.v - step, 0, 1);
      this.setColor(Number(dot.dataset['fbSvdot']), fromHsv(hsv), hsv);
      return true;
    }
    const typing = target?.closest('textarea, input:not([type=range]), select, [contenteditable]') !== null && target !== null;
    if (typing || event.defaultPrevented || event.isComposing) return false;
    const selecting = (this.tool === 'element' || this.tool === 'color') && this.editing === null;
    if (selecting && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !target?.closest('[data-fb-mark]')) {
      // The side panel keeps its arrows. Elsewhere they are taken even with nothing to step, so the page never
      // scrolls under the tool.
      if (this.aside.contains(target)) return false;
      this.step(event.key === 'ArrowUp' ? 1 : -1);
      return true;
    }
    if (event.repeat) return false;
    const letter = shortcutFromEvent(event);
    const assignments = shortcutAssignments();
    const tool = FEEDBACK_TOOLS.find((candidate) => assignments[candidate.id] === letter);
    if (tool) {
      this.useTool(tool.id);
      return true;
    }
    if (letter === assignments.panel) {
      this.togglePanel();
      return true;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === 'Enter' && (this.tool === 'element' || this.tool === 'color') && this.hover?.target === undefined && this.pointer && !target?.matches('button, a')) {
      const part = this.outlined();
      const at = this.pointerAt();
      if (!part || !at) return false;
      // Until the outline is answered for where the pointer is now, the canvas answers for that point.
      if (!this.settledHover()) this.request(this.tool, at.x, at.y);
      else if (part.selector) this.request(this.tool, at.x, at.y, { selector: part.selector });
      else this.say('Pick an element on the option, not the space around it.');
      return true;
    }
    if (event.key === 'Enter' && this.tool === 'pin' && !target?.matches('button, a')) {
      const box = this.canvas.getBoundingClientRect();
      this.request('pin', box.width / 2, box.height / 2);
      return true;
    }
    const markEl = target?.closest<HTMLElement>('[data-fb-mark]');
    const mark = markEl ? this.marks.find((candidate) => candidate.id === Number(markEl.dataset['fbMark'])) : undefined;
    if (mark?.type === 'pin' && event.key.startsWith('Arrow')) {
      const step = event.shiftKey ? 0.05 : 0.01;
      if (event.key === 'ArrowLeft') mark.x = clamp((mark.x ?? 0) - step, 0, 1);
      if (event.key === 'ArrowRight') mark.x = clamp((mark.x ?? 0) + step, 0, 1);
      if (event.key === 'ArrowUp') mark.y = clamp((mark.y ?? 0) - step, 0, 1);
      if (event.key === 'ArrowDown') mark.y = clamp((mark.y ?? 0) + step, 0, 1);
      this.session()!.posted = null;
      delete mark.anchor;
      this.save(this.session());
      this.track();
      this.moveSelected(mark);
      return true;
    }
    return false;
  }

  /** The post-again dialog keeps Esc and Tab to itself; Enter and Space still press its buttons. */
  private dialogKey(event: KeyboardEvent, dialog: HTMLDialogElement): boolean {
    if (event.key === 'Escape') {
      dialog.close();
      return true;
    }
    if (event.key === 'Tab') {
      const items = [...dialog.querySelectorAll<HTMLElement>('a[href], button')];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (event.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      return true;
    }
    return event.key !== 'Enter' && event.key !== ' ';
  }

  private wire(): void {
    if (this.host.account) {
      window.addEventListener('storage', (event) => {
        if (event.key === ROUTE_SCOPE_KEY && this.host.context()) this.checkAccount(false);
        // Not `some`: every session of that canvas is read, and the open one is repainted.
        const changed = [...this.sessions.values()].filter((session) => session.draft !== null && session.draft === event.key && this.pull(session));
        if (changed.length) this.repaint();
      });
      window.addEventListener('pagehide', () => this.drafts.flush());
    }
    const root = this.canvas.closest<HTMLElement>('#canvas-viewer') ?? document.body;
    root.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const capture = target?.closest('[data-fb-capture]');
      if (capture && this.tool) {
        const box = this.canvas.getBoundingClientRect();
        this.pick(this.tool, (event as MouseEvent).clientX - box.left, (event as MouseEvent).clientY - box.top);
        return;
      }
      const button = target?.closest<HTMLElement>('button');
      if (!button) return;
      const d = button.dataset;
      if (d['openHandoff'] !== undefined && this.barSlot.contains(button)) return void this.openThread(d['openHandoff']);
      if (d['fbTarget'] !== undefined && (this.tool === 'element' || this.tool === 'color')) {
        // A pointer picks what is under it. Enter or Space on a focused target picks that target by its selector:
        // a target can be a whole section, and its centre is usually some other element.
        const pointer = event as MouseEvent;
        if (pointer.detail > 0) {
          const box = this.canvas.getBoundingClientRect();
          this.pick(this.tool, pointer.clientX - box.left, pointer.clientY - box.top);
          return;
        }
        const picked = this.targets.find((candidate) => candidate.key === d['fbTarget']);
        const widened = this.hover?.target === d['fbTarget'] && this.hover.level > 0 ? this.outlined() : null;
        if (picked && widened) return this.request(this.tool, picked.rect.left + picked.rect.width / 2, picked.rect.top + picked.rect.height / 2, { selector: widened.selector });
        if (picked) this.request(this.tool, picked.rect.left + picked.rect.width / 2, picked.rect.top + picked.rect.height / 2, { selector: picked.key });
        return;
      }
      if (d['fbTool']) return this.useTool(d['fbTool'] as ToolId);
      if (d['fbTab']) {
        this.paneTab = d['fbTab'] === 'feedback' ? 'feedback' : 'canvas';
        return this.repaint();
      }
      if (d['fbMark']) {
        const id = Number(d['fbMark']);
        if (this.editing === id) {
          this.editing = null;
          return this.repaint();
        }
        return this.edit(id, false);
      }
      if (d['fbShow']) {
        const mark = this.marks.find((candidate) => candidate.id === Number(d['fbShow']));
        const context = this.host.context();
        if (!mark || !context) return;
        if (this.bridged(context) && (mark.option !== context.option || mark.page !== context.page))
          this.host.send({ type: 'go', page: mark.page, option: mark.option });
        if (context.size !== 'full') this.paneTab = 'canvas';
        return this.edit(mark.id, false);
      }
      if (d['fbDel']) return this.remove(Number(d['fbDel']));
      if (d['fbAddnote'] !== undefined) {
        const context = this.host.context();
        if (!context) return;
        const page = this.currentPage(context);
        const option = d['fbAddnote'] || null;
        return this.add({ type: 'note', page: page.id, pageTitle: page.title, option, optionName: this.optionName(context, page.id, option), note: '' });
      }
      if (d['fbSwatch'] && d['fbColor'] && HEX.test(d['fbColor'])) return this.setColor(Number(d['fbSwatch']), d['fbColor']);
      if (d['fbFmt']) {
        this.fmt = d['fbFmt'] === 'rgb' ? 'rgb' : 'hex';
        return this.paint();
      }
      if (d['fbPtab']) {
        this.ptab = d['fbPtab'] === 'project' ? 'project' : d['fbPtab'] === 'basic' ? 'basic' : 'canvas';
        return this.paint();
      }
      if (d['fbView']) {
        this.markdownView = d['fbView'] === 'markdown';
        return this.paint();
      }
      switch (d['fbAct']) {
        case 'done':
          this.editing = null;
          return this.repaint();
        case 'panel':
          return this.togglePanel();
        case 'panel-close': {
          const context = this.host.context();
          if (context?.size === 'full') this.panelOpen = false;
          else this.paneTab = 'canvas';
          return this.repaint();
        }
        case 'panel-review': {
          this.panel = 'review';
          this.tool = null;
          this.editing = null;
          const session = this.session();
          if (session) {
            session.failed = null;
            session.copied = false;
          }
          return this.repaint();
        }
        case 'panel-edit':
          this.panel = 'edit';
          return this.repaint();
        case 'post':
          return this.requestPost();
        case 'dialog-cancel':
          return this.dialog?.close();
        case 'dialog-post':
          this.dialog?.close('post');
          return void this.post();
        case 'bar-close': {
          const session = this.session();
          if (session) session.bar = false;
          this.paint();
          // The chip in the toolbar still says it posted.
          const size = this.host.context()?.size;
          document.querySelector<HTMLElement>(size === 'full' ? '#canvas-viewer .cf-toggle' : '#canvas-viewer [data-fb-tab="feedback"]')?.focus();
          return;
        }
        case 'bar-send':
          return void this.sendToThread();
        case 'bar-open':
          return void this.openLinkedThread();
        case 'bar-copy':
          return void this.copyMessage();
        case 'copy-notes':
          return void this.copyNotes();
        case 'panel-fresh': {
          const session = this.session();
          if (session) {
            session.marks = [];
            session.posted = null;
            session.last = null;
            this.save(session);
          }
          this.panel = 'edit';
          return this.repaint();
        }
      }
    });
    root.addEventListener('pointermove', (event) => {
      if (!(this.tool === 'element' || this.tool === 'color') || !(event.target instanceof Element) || !event.target.closest('[data-fb-capture], [data-fb-target]')) return;
      const box = this.canvas.getBoundingClientRect();
      // A move event where the pointer already is (a click sends one) asks nothing: the outline is for this point.
      if (this.pointer?.clientX === event.clientX && this.pointer.clientY === event.clientY) return;
      this.pointer = { clientX: event.clientX, clientY: event.clientY };
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      // Leaving a widened outline goes back to the exact part.
      const hover = this.hover;
      const widened = hover && hover.level > 0 && hover.target === undefined ? this.outlined() : null;
      if (hover && widened && !within(widened.rect, x, y)) {
        hover.level = 0;
        this.paintMarks();
      }
      this.hoverAt(x, y);
    });
    // Tab to another target, or off the targets, leaves the outline stepped from the last one behind. Tab to a
    // target while the pointer's outline shows: the arrows now step from the target.
    root.addEventListener('focusin', (event) => {
      const hover = this.hover;
      if (!hover || this.refocusing || !(event.target instanceof HTMLElement)) return;
      // Off the canvas (the toolbar, the panel) a target's stepped outline no longer belongs to anything focused.
      if (!this.marksLayer.contains(event.target)) {
        if (hover.target === undefined) return;
        this.hover = null;
        this.stepping = null;
        this.paintMarks();
        return;
      }
      const key = event.target.dataset['fbTarget'];
      if (hover.target === undefined ? key === undefined : hover.target === key) return;
      this.hover = null;
      this.paintMarks();
    });
    root.addEventListener('pointerout', (event) => {
      const over = (el: EventTarget | null): boolean => el instanceof Element && el.closest('[data-fb-capture], [data-fb-target]') !== null;
      // Onto another capture layer or target is not leaving.
      if (over(event.target) && !over(event.relatedTarget)) this.leave();
    });
    root.addEventListener(
      'wheel',
      (event) => {
        if (!(event.target instanceof Element) || !event.target.closest('[data-fb-capture], [data-fb-target]')) return;
        event.preventDefault();
        const box = this.canvas.getBoundingClientRect();
        this.host.send({ type: 'scroll', dx: event.deltaX, dy: event.deltaY, x: event.clientX - box.left, y: event.clientY - box.top });
      },
      { passive: false },
    );
    // The saturation and brightness square: drag or click.
    root.addEventListener('pointerdown', (event) => {
      const sv = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-fb-sv]') : null;
      if (!sv) return;
      event.preventDefault();
      const id = Number(sv.dataset['fbSv']);
      const move = (ev: PointerEvent): void => {
        const r = sv.getBoundingClientRect();
        const hsv = { h: this.hsv?.h ?? 0, s: clamp((ev.clientX - r.left) / r.width, 0, 1), v: 1 - clamp((ev.clientY - r.top) / r.height, 0, 1) };
        this.setColor(id, fromHsv(hsv), hsv, false);
      };
      move(event);
      sv.setPointerCapture(event.pointerId);
      sv.addEventListener('pointermove', move);
      sv.addEventListener('pointerup', () => {
        sv.removeEventListener('pointermove', move);
        this.repaintKeepingPopover();
      }, { once: true });
    });
    root.addEventListener('input', (event) => {
      const t = event.target;
      if (!(t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement)) return;
      const d = t.dataset;
      if (d['fbNote']) {
        const mark = this.marks.find((candidate) => candidate.id === Number(d['fbNote']));
        if (mark) {
          mark.note = t.value;
          // The popover and the panel row edit the same note.
          for (const other of root.querySelectorAll<HTMLTextAreaElement>(`textarea[data-fb-note="${String(mark.id)}"]`)) if (other !== t) other.value = t.value;
          const session = this.session();
          if (session?.posted) {
            session.posted = null;
            this.host.repaintToolbar();
          }
          this.save(session);
        }
      }
      if (d['fbHue']) {
        const hsv = { ...(this.hsv ?? { h: 0, s: 1, v: 1 }), h: Number(t.value) };
        this.setColor(Number(d['fbHue']), fromHsv(hsv), hsv, false);
      }
      if (d['fbColorval']) {
        const hex = parseColor(t.value);
        t.setAttribute('aria-invalid', String(!hex));
        if (hex) this.setColor(Number(d['fbColorval']), hex, toHsv(hex), false);
      }
    });
    root.addEventListener('change', (event) => {
      const t = event.target;
      if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
      const d = t.dataset;
      const context = this.host.context();
      if (!context) return;
      if (d['fbHue'] || (d['fbColorval'] && parseColor(t.value))) this.repaintKeepingPopover();
      const page = this.currentPage(context);
      const chosen = page.options.find((option) => option.id === t.value)?.id ?? null;
      if (d['fbOption'] !== undefined) {
        const mark = this.marks.find((candidate) => candidate.id === Number(d['fbOption']));
        if (mark) {
          mark.option = chosen;
          mark.optionName = this.optionName(context, page.id, chosen);
          this.save(this.session());
          this.paint();
        }
      }
      if (d['fbCur'] !== undefined && chosen) {
        const session = this.session();
        if (session) session.chosen = chosen;
        this.paint();
      }
    });
  }
}

function within(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height;
}
function anchorOf(hit: Extract<CanvasHit, { x: number }>): Mark['anchor'] {
  return hit.selector && hit.ax !== undefined && hit.ay !== undefined ? { selector: hit.selector, ax: clamp(hit.ax, 0, 1), ay: clamp(hit.ay, 0, 1) } : undefined;
}

/** A CSS colour value as #rrggbb, through the canvas 2D context's own parser. */
function cssHex(value: string): string | null {
  const context = document.createElement('canvas').getContext('2d');
  if (!context || !value.trim()) return null;
  context.fillStyle = '#000';
  context.fillStyle = value.trim();
  return typeof context.fillStyle === 'string' && HEX.test(context.fillStyle) ? context.fillStyle : null;
}
