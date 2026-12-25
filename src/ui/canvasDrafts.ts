/**
 * Unsent canvas notes in localStorage, so a reload or a restart keeps them. Posted notes live only in GitHub
 * comments. Each canvas revision has its own entry for each GitHub account, and each mark in it carries the time
 * it last changed: tabs merge mark by mark, and the newest write wins.
 */
import type { CanvasMark } from '../canvasNotes.js';
import { parsePrototypeFilePath, parsePrototypeShotPath } from '../prototypes.js';
import { routeData } from './routeData.js';

export const DRAFT_PREFIX = 'wayfinder-map:canvas-draft:v1:';
/** Past either bound the drafts untouched for longest go first. localStorage holds about 5M characters for the whole app. */
export const DRAFT_LIMIT = 30;
export const DRAFT_CHARS = 1_000_000;
const DAY_MS = 24 * 60 * 60_000;

export interface DraftMark extends CanvasMark {
  /** Pins: the element under the pin and the place inside it, for tracking only (not posted). */
  anchor?: { selector: string; ax: number; ay: number };
}
/** A mark as it was at `at`. Without `mark` it was deleted or posted, kept a day so another tab does not bring it back. */
export interface DraftRecord {
  id: string;
  at: number;
  mark?: DraftMark;
}

const HEX = /^#[0-9a-f]{6}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';
const isFraction = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

/** The fields a draft keeps, in a fixed order, or null for anything that is not a whole mark. */
export function draftMark(value: unknown): DraftMark | null {
  if (!isObject(value)) return null;
  const { type, page, pageTitle, option, optionName, note, x, y, near, anchor, element, selector, from, to } = value;
  if (!isText(page) || !isText(pageTitle) || !isTextOrNull(option) || !isTextOrNull(optionName) || !isText(note)) return null;
  const base = { page, pageTitle, option, optionName, note };
  if (type === 'note') return { type, ...base };
  if (type === 'pin') {
    if (!isFraction(x) || !isFraction(y)) return null;
    const held = isObject(anchor) && isText(anchor['selector']) && isFraction(anchor['ax']) && isFraction(anchor['ay'])
      ? { anchor: { selector: anchor['selector'], ax: anchor['ax'], ay: anchor['ay'] } }
      : {};
    return { type, ...base, x, y, near: isText(near) ? near : null, ...held };
  }
  if ((type !== 'element' && type !== 'color') || !isText(element) || !isText(selector)) return null;
  if (type === 'element') return { type, ...base, element, selector };
  return isText(from) && isText(to) && HEX.test(from) && HEX.test(to) ? { type, ...base, element, selector, from, to } : null;
}

/** Null where a draft cannot be tied to one account and revision: it then stays in memory. */
export function draftKey(account: string | null, url: string): string | null {
  const path = url.split(/[?#]/)[0] ?? '';
  if (account === null) return null;
  const file = parsePrototypeFilePath(path);
  // The viewer version in the URL is not part of the revision: an app update keeps the draft.
  if (file) return file.sha ? DRAFT_PREFIX + JSON.stringify([account, file.repo.toLowerCase(), file.branch, file.file, file.sha]) : null;
  // A stored screenshot has no revision; its file name is its identity, as it is in the posted comment.
  const shot = parsePrototypeShotPath(path);
  return shot ? DRAFT_PREFIX + JSON.stringify([account, shot.repo.toLowerCase(), 'shot', shot.file]) : null;
}

function parseRecords(raw: string | null, now = Date.now()): DraftRecord[] {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): DraftRecord[] => {
    // A time in the future would win over every later edit.
    if (!isObject(item) || !isText(item['id']) || typeof item['at'] !== 'number' || !(item['at'] > 0 && item['at'] <= now + DAY_MS)) return [];
    const { id, at } = item as { id: string; at: number };
    if (item['mark'] === undefined) return now - at < DAY_MS ? [{ id, at }] : [];
    const mark = draftMark(item['mark']);
    return mark ? [{ id, at, mark }] : [];
  });
}

export function readDraft(key: string): DraftRecord[] {
  try {
    return parseRecords(localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** Per mark, the newer record; the stored one on a tie. */
export function mergeDraft(stored: readonly DraftRecord[], mine: readonly DraftRecord[], now = Date.now()): DraftRecord[] {
  const merged = new Map(stored.map((record) => [record.id, record]));
  for (const record of mine) {
    if (!record.mark && now - record.at >= DAY_MS) continue;
    if (record.at > (merged.get(record.id)?.at ?? 0)) merged.set(record.id, record);
  }
  return [...merged.values()];
}

/** Read, merge, write; call it under `DraftQueue`. False when storage is full or blocked, and nothing changed there. */
export function writeDraft(key: string, mine: readonly DraftRecord[]): boolean {
  try {
    const before = localStorage.getItem(key);
    const merged = mergeDraft(parseRecords(before), mine);
    const after = merged.length ? JSON.stringify(merged) : null;
    if (after === before) return true;
    if (after === null) localStorage.removeItem(key);
    else localStorage.setItem(key, after);
    if (before === null) dropOldest(key);
    return true;
  } catch {
    return false;
  }
}

function dropOldest(current: string): void {
  const drafts: { key: string; at: number; size: number }[] = [];
  for (const key of Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))) {
    if (!key?.startsWith(DRAFT_PREFIX)) continue;
    const raw = localStorage.getItem(key) ?? '';
    const records = parseRecords(raw);
    if (records.length === 0) localStorage.removeItem(key);
    // Entries that hold only deletions are tiny and expire by themselves; they never push out a draft.
    else if (records.some((record) => record.mark)) drafts.push({ key, at: key === current ? Infinity : Math.max(...records.map((record) => record.at)), size: raw.length });
  }
  drafts.sort((a, b) => b.at - a.at);
  let size = 0;
  for (const [index, draft] of drafts.entries()) {
    size += draft.size;
    if (draft.key !== current && (index >= DRAFT_LIMIT || size > DRAFT_CHARS)) localStorage.removeItem(draft.key);
  }
}

/** Runs storage writes one tab at a time. A write still waiting for its turn when the page goes away runs then. */
export class DraftQueue {
  private readonly waiting = new Set<() => void>();
  run(write: () => void): void {
    this.waiting.add(write);
    const turn = (): void => {
      if (this.waiting.delete(write)) write();
    };
    // Missing outside secure pages, whatever the DOM types say.
    const locks = typeof navigator === 'undefined' ? null : (navigator.locks as LockManager | null | undefined);
    if (!locks) return turn();
    locks.request('wayfinder-map:canvas-drafts', turn).catch(turn);
  }
  flush(): void {
    for (const write of [...this.waiting]) {
      this.waiting.delete(write);
      write();
    }
  }
}

/** Who drafts belong to. */
export interface DraftAccount {
  /** The signed-in account, or null until it is read, or after the sign-in may have changed. */
  known(): string | null;
  /** Asks the server. Null when it cannot say. */
  read(): Promise<string | null>;
}

export function signedInDraftAccount(): DraftAccount {
  let learned: { account: string; scope: string } | null = null;
  const known = (): string | null => (learned?.scope === routeData().accountScope() ? learned.account : null);
  return {
    known,
    read: async () => {
      try {
        const response = await fetch('/api/auth/status', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
        if (!response.ok) return null;
        const value = (await response.json()) as { host?: unknown; login?: unknown } | null;
        routeData().adoptScope(response);
        const scope = response.headers.get('x-wayfinder-cache-scope');
        if (scope === null || !isText(value?.host) || !isText(value.login) || value.login === '') return null;
        learned = { account: `${value.host}/${value.login}`.toLowerCase(), scope };
        return known();
      } catch {
        return null;
      }
    },
  };
}
