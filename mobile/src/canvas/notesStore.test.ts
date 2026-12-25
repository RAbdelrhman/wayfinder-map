import { describe, expect, it } from 'vitest';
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
  it('remembers a post across restarts, starting from notes an older version saved', async () => {
    const storage = memory({ a: JSON.stringify([note]) });
    const sent: unknown[] = [];
    await notesStore(storage).post('a', [note], notes => { sent.push(notes); return Promise.resolve(); });
    expect(sent).toEqual([[note]]);
    expect((await notesStore(storage).load('a')).map(isPosted)).toEqual([true]);
  });

  it('makes a reopened option wait for its post and keeps notes added meanwhile', async () => {
    const store = notesStore(memory({ a: JSON.stringify([note]) }));
    let finish = () => {};
    const posting = store.post('a', [note], () => new Promise<void>(resolve => { finish = resolve; }));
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
    await expect(store.post('a', [note], () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect((await store.load('a')).map(isPosted)).toEqual([false]);
  });

  it('does not call a post failed when only saving the mark failed', async () => {
    const storage = { ...memory({ a: JSON.stringify([note]) }), setItem: () => Promise.reject(new Error('full')) };
    await expect(notesStore(storage).post('a', [note], () => Promise.resolve())).resolves.toBeNull();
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
