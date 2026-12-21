import { describe, expect, it } from 'vitest';
import { feedbackText, markScript, readNotes, stageMessage } from './feedback';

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
});
