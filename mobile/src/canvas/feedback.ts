import { canvasNotesComment } from '../../../src/canvasNotes';

export type Target = { name: string; path: string[] };
export type Note = Target & { text: string };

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
