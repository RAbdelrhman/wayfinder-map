import { describe, expect, it } from 'vitest';
import { GithubError, GithubNetworkError } from '../maps/github';
import { editDraft, emptyDraft, feedbackComment, feedbackText, isPosted, markPosted, markScript, notesToPost, readNotes, removeNote, saveDraft,
  stageMessage, surelyNotPosted, unsaved, visibleComment, type Note, type ReviewOption } from './feedback';

const note = { name: 'Submit', path: ['#phone', '#submit'], text: 'Make the button larger' };
const option = (page: string, id: string): ReviewOption => ({ key: page + id, page: { id: page, title: `Page ${page}` }, item: { id, name: `Name ${id}` } });
const r1 = option('one', 'R1'), r2 = option('two', 'R2');
const whole: Note = { name: '', path: [], text: 'Too many screens' };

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
    expect(feedbackText('Board A', [{ option: r1, notes: saved }])).toContain('Board A\n\nPage one · R1 · Name R1\nSubmit\n#phone → #submit\nMake the button larger');
    expect(markScript(true, saved, null)).not.toContain(note.text);
    expect(markScript(true, saved, null)).toContain(JSON.stringify(note.path));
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
    const added = saveDraft([note], { ...emptyDraft, target: { name: note.name, path: note.path }, text: note.text });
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
    const all = (notes: Note[]) => notesToPost([{ option: r1, notes }]);
    expect(all([note])).toEqual({ groups: [{ option: r1, notes: [note] }], again: false });
    const posted = readNotes(JSON.stringify(markPosted([note, other], [note])));
    expect(posted.map(isPosted)).toEqual([true, false]);
    expect(all(posted)).toEqual({ groups: [{ option: r1, notes: [other] }], again: false });
    const both = markPosted(posted, [other]);
    expect(all(both)).toEqual({ groups: [{ option: r1, notes: both }], again: true });
    const edited = saveDraft(both, { ...editDraft(both[0]!), text: 'Changed' });
    expect(all(edited).groups[0]?.notes.map(n => n.text)).toEqual(['Changed']);
  });

  it('never saves or posts an empty note', () => {
    expect(saveDraft([], { ...emptyDraft, text: ' \n ' })).toEqual([]);
    expect(saveDraft([note], { ...editDraft(note), text: ' ' })).toEqual([note]);
    expect(notesToPost([{ option: r1, notes: [{ ...whole, text: ' ' }] }]).groups).toEqual([]);
    expect(unsaved({ ...editDraft(note), text: '' })).toBe(true);
  });

  it('keeps a note on the whole option, without marking an element', () => {
    const saved = readNotes(JSON.stringify(saveDraft([], { ...emptyDraft, text: whole.text })));
    expect(saved).toEqual([whole]);
    expect(editDraft(whole).target).toBeNull();
    expect(markScript(false, saved, null)).toContain('(false,[])');
    // A hit from the page still has to name an element.
    expect(stageMessage(JSON.stringify({ kind: 'hit', items: [{ name: '', path: [] }] }))).toBeNull();
  });

  it('puts notes from several pages in one comment, in the canvas order', () => {
    const body = feedbackComment({ branch: 'prototype/366', sha: 'a'.repeat(40) }, [r1, r2],
      [{ option: r2, notes: [whole] }, { option: r1, notes: [{ ...note, text: 'a < b' }] }]);
    const shown = visibleComment(body);
    expect(shown).not.toContain('<!--');
    expect(shown.split('\n').slice(-2)).toEqual([
      '1. **Page one · R1 · Name R1**, element "Submit": a < b',
      '2. **Page two · R2 · Name R2**, note on the whole option: Too many screens',
    ]);
    expect(visibleComment(feedbackComment({ branch: 'b', sha: 'a' }, [r1], [{ option: r1, notes: [{ ...whole, text: 'x <!-- y' }] }])))
      .toContain('x &lt;!-- y');
  });

  it('knows a post failed only when GitHub refused it', () => {
    expect(surelyNotPosted(new GithubError(403, 'No'))).toBe(true);
    for (const failure of [new GithubError(502, 'Bad gateway'), new GithubNetworkError('Timed out'), new Error('No id')])
      expect(surelyNotPosted(failure)).toBe(false);
  });
});
