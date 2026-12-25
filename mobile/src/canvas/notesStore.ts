import type { Storage } from '../maps/cache';
import { markPosted, readNotes, type Draft, type Note, unsaved } from './feedback';

/**
 * Saved canvas notes, one list per canvas option. Calls for the same key run in order and each change
 * reads the stored list first, so a post that finishes after the person moved on cannot overwrite newer notes,
 * and reopening an option waits for its post to finish.
 */
export function notesStore(storage: Storage) {
  const queues = new Map<string, Promise<unknown>>();
  function inOrder<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (queues.get(key) ?? Promise.resolve()).then(work);
    queues.set(key, next.catch(() => undefined));
    return next;
  }
  const read = async (key: string) => readNotes(await storage.getItem(key));
  async function write(key: string, change: (notes: Note[]) => Note[]) {
    const notes = change(await read(key));
    await storage.setItem(key, JSON.stringify(notes));
    return notes;
  }
  return {
    load: (key: string) => inOrder(key, () => read(key)),
    update: (key: string, change: (notes: Note[]) => Note[]) => inOrder(key, () => write(key, change)),
    /**
     * Sends one comment for several options, once every one of them is free. Rejects only when sending failed.
     * `null` means it was posted, but the phone could not save that.
     */
    async post(sent: { key: string; notes: Note[] }[], send: () => Promise<void>): Promise<Map<string, Note[]> | null> {
      const free: Promise<void>[] = [];
      let start = () => {};
      const turn = new Promise<void>(resolve => { start = resolve; });
      const posted = turn.then(() => Promise.all(free)).then(send);
      const saving = sent.map(({ key, notes }) => {
        let ready = () => {};
        free.push(new Promise<void>(resolve => { ready = resolve; }));
        return inOrder(key, async () => {
          ready();
          await posted;
          return write(key, saved => markPosted(saved, notes)).then(saved => [key, saved] as const, () => null);
        });
      });
      start();
      const results = await Promise.all(saving);
      const saved = results.filter(result => result !== null);
      return saved.length === results.length ? new Map(saved) : null;
    },
  };
}

export type NotesStore = ReturnType<typeof notesStore>;

const drafts = new Map<string, Draft>();

/** Holds a half-typed note while its option is off screen. Lasts until the app closes. */
export function keepDraft(key: string, draft: Draft): void {
  if (unsaved(draft)) drafts.set(key, draft);
  else drafts.delete(key);
}

export function keptDraft(key: string): Draft | undefined {
  return drafts.get(key);
}
