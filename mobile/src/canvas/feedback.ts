import { canvasNotesComment } from '../../../src/canvasNotes';

export type Target = { name: string; path: string[] };
/** `posted` is the text last sent to GitHub, so a note edited since then counts as unposted. */
export type Note = Target & { text: string; posted?: string };
/** The note box: the tapped element and its parents, the text, and the saved note it changes, if any. */
export type Draft = { chain: Target[]; index: number; text: string; editing: Note | null };

export const emptyDraft: Draft = { chain: [], index: 0, text: '', editing: null };

function target(value: unknown): value is Target {
  if (!value || typeof value !== 'object' || !('name' in value) || !('path' in value)) return false;
  return typeof value.name === 'string' && value.name.length <= 96 && Array.isArray(value.path)
    && value.path.length > 0 && value.path.length <= 6
    && value.path.every((part: unknown) => typeof part === 'string' && !!part && part.length <= 2000)
    && value.path.join('').length <= 4000;
}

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
  if (!Array.isArray(notes) || !notes.every(n => target(n) && 'text' in n && typeof n.text === 'string'))
    throw new Error('Invalid stored feedback');
  return notes;
}

export const isPosted = (note: Note) => note.posted === note.text;

export function editDraft(note: Note): Draft {
  return { chain: [note], index: 0, text: note.text, editing: note };
}

/** Whether leaving the note box would lose typed text. */
export function unsaved(draft: Draft): boolean {
  return !!draft.text && draft.text !== draft.editing?.text;
}

const sameNote = (a: Note, b: Note) =>
  a.name === b.name && a.text === b.text && JSON.stringify(a.path) === JSON.stringify(b.path);

function indexOfNote(notes: Note[], note: Note): number {
  const exact = notes.findIndex(other => sameNote(other, note) && other.posted === note.posted);
  return exact >= 0 ? exact : notes.findIndex(other => sameNote(other, note));
}

/** Updates the note being edited in place, or adds a new one. */
export function saveDraft(notes: Note[], draft: Draft): Note[] {
  const text = draft.text.trim();
  const target = draft.chain[draft.index];
  if (!target || !text) return notes;
  const at = draft.editing ? indexOfNote(notes, draft.editing) : -1;
  if (at < 0) return [...notes, { name: target.name, path: target.path, text }];
  return notes.map((note, i) => i === at ? { ...note, text } : note);
}

export function removeNote(notes: Note[], note: Note): Note[] {
  const at = indexOfNote(notes, note);
  return notes.filter((_, i) => i !== at);
}

/** What Post sends: the notes not on GitHub yet, or every note `again` when all of them are. */
export function notesToPost(notes: Note[]): { notes: Note[]; again: boolean } {
  const fresh = notes.filter(note => !isPosted(note));
  return fresh.length ? { notes: fresh, again: false } : { notes, again: true };
}

export function markPosted(notes: Note[], sent: Note[]): Note[] {
  return notes.map(note => sent.some(other => sameNote(other, note)) ? { ...note, posted: note.text } : note);
}

export function markScript(select: boolean, notes: Note[], current?: Target) {
  const marks = notes.map(({ path }) => ({ path, active: false }));
  if (current && select) marks.push({ path: current.path, active: true });
  return `window.canvasFeedback?.(${select},${JSON.stringify(marks)});true;`;
}

export function feedbackText(title: string, notes: Note[]) {
  return [title, ...notes.map(n => `${n.name}\n${n.path.join(' → ')}\n${n.text}`)].join('\n\n');
}

export function feedbackComment(canvas: { branch: string; sha: string },
  page: { id: string; title: string }, item: { id: string; name: string }, notes: Note[]) {
  return canvasNotesComment({
    branch: canvas.branch, sha: canvas.sha, source: 'engine',
    pages: [page.id], options: { [page.id]: [item.id] },
  }, notes.map(n => ({
    type: 'element', page: page.id, pageTitle: page.title, option: item.id, optionName: item.name,
    element: n.name, selector: n.path.join(' → '), note: n.text,
  })));
}
