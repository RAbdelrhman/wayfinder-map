import { canvasNotesComment } from '../../../src/canvasNotes';
import { GithubError } from '../maps/github';

export type Target = { name: string; path: string[] };
/**
 * A note on one element, or on the whole option when `path` is empty. `posted` is the text last sent to GitHub,
 * so a note edited since then counts as unposted.
 */
export type Note = Target & { text: string; posted?: string };
/** The open note: the picked element (none for the whole option), its text, and the saved note it changes, if any. */
export type Draft = { target: Target | null; text: string; editing: Note | null };
/** One canvas option, and the key its notes are saved under. */
export type ReviewOption = { key: string; page: { id: string; title: string }; item: { id: string; name: string } };
export type OptionNotes = { option: ReviewOption; notes: Note[] };

export const emptyDraft: Draft = { target: null, text: '', editing: null };

function named(value: unknown): value is Target {
  if (!value || typeof value !== 'object' || !('name' in value) || !('path' in value)) return false;
  return typeof value.name === 'string' && value.name.length <= 96 && Array.isArray(value.path) && value.path.length <= 6
    && value.path.every((part: unknown) => typeof part === 'string' && !!part && part.length <= 2000)
    && value.path.join('').length <= 4000;
}
const target = (value: unknown): value is Target => named(value) && value.path.length > 0;

// Android can expose the WebView bridge to subframes. Messages are display data only.
export function stageMessage(raw: string): { kind: 'zoom'; scale: number } | { kind: 'hit'; items: Target[] } | null {
  if (raw.length > 120000) return null;
  try {
    const m = JSON.parse(raw);
    if (m.kind === 'zoom' && typeof m.scale === 'number' && m.scale > 0 && m.scale <= 3)
      return { kind: 'zoom', scale: m.scale };
    if (m.kind === 'hit' && Array.isArray(m.items) && m.items.length <= 13 && m.items.every(target))
      return { kind: 'hit', items: m.items.map(({ name, path }: Target) => ({ name, path })) };
  } catch { /* Ignore malformed board messages. */ }
  return null;
}

export function readNotes(raw: string | null): Note[] {
  const notes: unknown = JSON.parse(raw ?? '[]');
  if (!Array.isArray(notes) || !notes.every(n => named(n) && 'text' in n && typeof n.text === 'string'))
    throw new Error('Invalid stored feedback');
  return notes;
}

export const isPosted = (note: Note) => note.posted === note.text;
export const isWhole = (note: Target) => !note.path.length;

export function editDraft(note: Note): Draft {
  return { target: isWhole(note) ? null : { name: note.name, path: note.path }, text: note.text, editing: note };
}

/** Whether closing the note would lose a change. */
export function unsaved(draft: Draft): boolean {
  return draft.text.trim() !== (draft.editing?.text.trim() ?? '');
}

const sameNote = (a: Note, b: Note) =>
  a.name === b.name && a.text === b.text && JSON.stringify(a.path) === JSON.stringify(b.path);

function indexOfNote(notes: Note[], note: Note): number {
  const exact = notes.findIndex(other => sameNote(other, note) && other.posted === note.posted);
  return exact >= 0 ? exact : notes.findIndex(other => sameNote(other, note));
}

/** Updates the note being edited in place, or adds a new one. An empty note is never saved. */
export function saveDraft(notes: Note[], draft: Draft): Note[] {
  const text = draft.text.trim();
  if (!text) return notes;
  const at = draft.editing ? indexOfNote(notes, draft.editing) : -1;
  if (at < 0) return [...notes, { name: draft.target?.name ?? '', path: draft.target?.path ?? [], text }];
  return notes.map((note, i) => i === at ? { ...note, text } : note);
}

export function removeNote(notes: Note[], note: Note): Note[] {
  const at = indexOfNote(notes, note);
  return notes.filter((_, i) => i !== at);
}

export const countNotes = (groups: OptionNotes[], which: (note: Note) => boolean = () => true) =>
  groups.reduce((sum, { notes }) => sum + notes.filter(which).length, 0);

/** What Post sends: the notes not on GitHub yet, or every note `again` when all of them are. */
export function notesToPost(groups: OptionNotes[]): { groups: OptionNotes[]; again: boolean } {
  const keep = (which: (note: Note) => boolean) => groups
    .map(({ option, notes }) => ({ option, notes: notes.filter(note => note.text.trim() && which(note)) }))
    .filter(({ notes }) => notes.length);
  const fresh = keep(note => !isPosted(note));
  return fresh.length ? { groups: fresh, again: false } : { groups: keep(() => true), again: true };
}

export function markPosted(notes: Note[], sent: Note[]): Note[] {
  return notes.map(note => sent.some(other => sameNote(other, note)) ? { ...note, posted: note.text } : note);
}

/** Only a refusal from GitHub proves nothing was posted. A timeout or lost reply may have gone through. */
export const surelyNotPosted = (failure: unknown): failure is GithubError => failure instanceof GithubError && failure.status < 500;

export function markScript(select: boolean, notes: Note[], current: Target | null) {
  const marks = notes.filter(note => !isWhole(note)).map(({ path }) => ({ path, active: false }));
  if (current) marks.push({ path: current.path, active: true });
  return `window.canvasFeedback?.(${select},${JSON.stringify(marks)});true;`;
}

/** The notes as plain text, for Copy and Share. */
export function feedbackText(title: string, groups: OptionNotes[]) {
  return [title, ...groups.flatMap(({ option: { page, item }, notes }) => notes.map(note =>
    [`${page.title} · ${item.id} · ${item.name}`, ...(isWhole(note) ? [] : [note.name, note.path.join(' → ')]), note.text].join('\n')))].join('\n\n');
}

/** The one GitHub comment that holds every note given. `options` is the whole canvas, for its order. */
export function feedbackComment(canvas: { branch: string; sha: string }, options: ReviewOption[], groups: OptionNotes[]) {
  const pages = [...new Set(options.map(({ page }) => page.id))];
  return canvasNotesComment({
    branch: canvas.branch, sha: canvas.sha, source: 'engine', pages,
    options: Object.fromEntries(pages.map(id => [id, options.filter(({ page }) => page.id === id).map(({ item }) => item.id)])),
  }, groups.flatMap(({ option: { page, item }, notes }) => notes.map(note => ({
    page: page.id, pageTitle: page.title, option: item.id, optionName: item.name, note: note.text,
    ...(isWhole(note) ? { type: 'note' as const } : { type: 'element' as const, element: note.name, selector: note.path.join(' → ') }),
  }))));
}

/** The comment as GitHub shows it: without its hidden data, and with `<` readable again. */
export const visibleComment = (body: string) =>
  body.replace(/\n*<!-- wayfinder:notes v1 [\s\S]*$/, '').replace(/&lt;(?!!--)/g, '<');
