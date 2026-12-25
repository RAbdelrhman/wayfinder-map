import { describe, expect, it, vi } from 'vitest';
import { editDraft, emptyDraft, isPosted } from './feedback';
import { keepDraft, keptDraft, notesStore } from './notesStore';

const note = { name: 'Submit', path: ['#submit'], text: 'Larger' };
const later = { name: 'Title', path: ['h1'], text: 'Shorter' };

function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => Promise.resolve(values.get(key) ?? null),
    setItem: (key: string, value: string) => { values.set(key, value); return Promise.resolve(); },
  };
}

describe('saved canvas notes', () => {
  const sent = [{ key: 'a', notes: [note] }];

  it('remembers a post across restarts, starting from notes an older version saved', async () => {
    const storage = memory({ a: JSON.stringify([note]) });
    const send = vi.fn(() => Promise.resolve());
    await notesStore(storage).post(sent, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await notesStore(storage).load('a')).map(isPosted)).toEqual([true]);
  });

  it('sends one comment for several options and marks each of them', async () => {
    const store = notesStore(memory({ a: JSON.stringify([note]), b: JSON.stringify([later]) }));
    const send = vi.fn(() => Promise.resolve());
    const saved = await store.post([...sent, { key: 'b', notes: [later] }], send);
    expect(send).toHaveBeenCalledTimes(1);
    expect([...saved ?? []].map(([key, notes]) => [key, notes.map(isPosted)])).toEqual([['a', [true]], ['b', [true]]]);
  });

  it('makes a reopened option wait for its post and keeps notes added meanwhile', async () => {
    const store = notesStore(memory({ a: JSON.stringify([note]) }));
    let finish = () => {};
    const posting = store.post(sent, () => new Promise<void>(resolve => { finish = resolve; }));
    const reopened = store.load('a');
    const adding = store.update('a', notes => [...notes, later]);
    await new Promise(resolve => setTimeout(resolve, 0));
    finish();
    await posting;
    expect((await reopened).map(isPosted)).toEqual([true]);
    expect((await adding).map(isPosted)).toEqual([true, false]);
  });

  it('leaves notes unposted when the post fails, and carries on', async () => {
    const store = notesStore(memory({ a: JSON.stringify([note]) }));
    await expect(store.post(sent, () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect((await store.load('a')).map(isPosted)).toEqual([false]);
  });

  it('does not call a post failed when only saving the mark failed', async () => {
    const storage = { ...memory({ a: JSON.stringify([note]) }), setItem: () => Promise.reject(new Error('full')) };
    await expect(notesStore(storage).post(sent, () => Promise.resolve())).resolves.toBeNull();
  });
});

describe('half-typed notes', () => {
  it('come back when their option is reopened, and only there', () => {
    const typed = { ...editDraft(note), text: 'Larger and bl' };
    keepDraft('A', typed);
    keepDraft('B', emptyDraft);
    expect(keptDraft('A')).toEqual(typed);
    expect(keptDraft('B')).toBeUndefined();
    keepDraft('A', emptyDraft);
    expect(keptDraft('A')).toBeUndefined();
  });
});
