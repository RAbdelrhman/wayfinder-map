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
    /** Rejects only when the post failed. `null` means it was posted, but the phone could not save that. */
    post: (key: string, sent: Note[], send: (notes: Note[]) => Promise<void>) => inOrder(key, async () => {
      await send(sent);
      return write(key, notes => markPosted(notes, sent)).catch(() => null);
    }),
  };
}

const drafts = new Map<string, Draft>();

/** Holds a half-typed note while its option is off screen. Lasts until the app closes. */
export function keepDraft(key: string, draft: Draft): void {
  if (unsaved(draft)) drafts.set(key, draft);
  else drafts.delete(key);
}

export function keptDraft(key: string): Draft | undefined {
  return drafts.get(key);
}
