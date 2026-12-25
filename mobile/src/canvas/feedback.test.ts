import { describe, expect, it } from 'vitest';
import { editDraft, emptyDraft, feedbackText, isPosted, markPosted, markScript, notesToPost, readNotes, removeNote, saveDraft,
  stageMessage, unsaved } from './feedback';

const note = { name: 'Submit', path: ['#phone', '#submit'], text: 'Make the button larger' };

describe('mobile canvas feedback', () => {
  it('accepts only display messages and strips unrelated fields', () => {
    for (const kind of ['post', 'copy', 'share', 'save', 'delete', 'open'])
      expect(stageMessage(JSON.stringify({ kind, items: [note] }))).toBeNull();
    expect(stageMessage(JSON.stringify({ kind: 'hit', items: [note] }))).toEqual({
      kind: 'hit', items: [{ name: note.name, path: note.path }],
    });
    for (const path of [[], [''], [1], ['x'.repeat(2001)], Array(7).fill('iframe')])
      expect(stageMessage(JSON.stringify({ kind: 'hit', items: [{ ...note, path }] }))).toBeNull();
    expect(stageMessage('invalid')).toBeNull();
    expect(stageMessage('{"kind":"zoom","scale":-1}')).toBeNull();
  });

  it('reopens nested selectors, exports context, and never injects note text', () => {
    const saved = readNotes(JSON.stringify([note]));
    expect(saved).toEqual([note]);
    expect(feedbackText('Board A', saved)).toContain('Board A\n\nSubmit\n#phone → #submit\nMake the button larger');
    expect(markScript(true, saved)).not.toContain(note.text);
    expect(markScript(true, saved)).toContain(JSON.stringify(note.path));
    expect(() => readNotes('[{}]')).toThrow();
  });

  it('opens a saved note with its text and updates it in place', () => {
    const other = { name: 'Title', path: ['h1'], text: 'Shorter' };
    const draft = editDraft(note);
    expect(draft.text).toBe(note.text);
    expect(saveDraft([note, other], { ...draft, text: ' Make it blue ' })).toEqual([{ ...note, text: 'Make it blue' }, other]);
    // A note that is gone by the time it is saved is added, never dropped.
    expect(saveDraft([other], { ...draft, text: 'Make it blue' })).toEqual([other, { ...note, text: 'Make it blue' }]);
  });

  it('adds a note for a tapped element and removes only the chosen one', () => {
    const added = saveDraft([note], { ...emptyDraft, chain: [{ name: note.name, path: note.path }], text: note.text });
    expect(added).toEqual([note, note]);
    expect(removeNote(added, note)).toEqual([note]);
  });

  it('counts only typed changes as unsaved, so viewing a note does not lock the bar', () => {
    expect(unsaved(emptyDraft)).toBe(false);
    expect(unsaved(editDraft(note))).toBe(false);
    expect(unsaved({ ...editDraft(note), text: 'Changed' })).toBe(true);
    expect(unsaved({ ...emptyDraft, text: 'New' })).toBe(true);
  });

  it('remembers what was posted, sends only the rest, and asks before a second copy', () => {
    const other = { name: 'Title', path: ['h1'], text: 'Shorter' };
    expect(notesToPost([note])).toEqual({ notes: [note], again: false });
    const posted = readNotes(JSON.stringify(markPosted([note, other], [note])));
    expect(posted.map(isPosted)).toEqual([true, false]);
    expect(notesToPost(posted)).toEqual({ notes: [other], again: false });
    const all = markPosted(posted, [other]);
    expect(notesToPost(all)).toEqual({ notes: all, again: true });
    const [first] = all;
    if (!first) throw new Error('Missing note');
    const edited = saveDraft(all, { ...editDraft(first), text: 'Changed' });
    expect(notesToPost(edited).notes.map(n => n.text)).toEqual(['Changed']);
  });
});
