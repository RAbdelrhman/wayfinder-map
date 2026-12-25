import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isCanvasNotesComment } from '../../../src/canvasNotes';
import type { Storage } from '../maps/cache';
import { countNotes, editDraft, emptyDraft, feedbackComment, notesToPost, removeNote, saveDraft, surelyNotPosted, unsaved,
  type Draft, type Note, type OptionNotes, type ReviewOption, type Target } from './feedback';
import { keepDraft, keptDraft, type NotesStore } from './notesStore';
import { joinWords, type Speech, type SpeechProblem, type SpeechSession } from './speech';

/** Set once the person has read that Android may send speech to Google. */
export const EXPLAINED = 'canvas-voice:v1:explained';
const TOO_LONG = 'These notes are too long for one comment. Shorten or delete some.';

type Dock = {
  key: string;
  view: 'idle' | 'edit' | 'listen' | 'silent' | 'denied';
  draft: Draft;
  /** Taps on the canvas choose the element the next note is on. */
  picking: boolean;
  /** The person chose to type, so the keyboard opens with the field. */
  typing: boolean;
  problem?: SpeechProblem | undefined;
};
type Talk = { key: string; draft: Draft; heard: string; session: SpeechSession | null };
type Confirm = { groups: OptionNotes[]; again: boolean; body: string };

const blank = (key: string, target: Target | null = null): Dock =>
  ({ key, view: 'idle', draft: { ...emptyDraft, target }, picking: target !== null, typing: false });
/** An option opens on the note half-typed there, if any. */
function open(key: string): Dock {
  const draft = keptDraft(key);
  return draft ? { ...blank(key), view: 'edit', draft } : blank(key);
}
const withWords = (draft: Draft, words: string): Draft => ({ ...draft, text: joinWords(draft.text, words) });
/** Where a note goes when listening or asking is over: back to its text, if it has any. */
const rest = (draft: Draft) => draft.text || draft.editing ? 'edit' as const : 'idle' as const;

type Props = {
  options: ReviewOption[];
  /** The key of the option on screen, or '' before the canvas is there. */
  current: string;
  canvas: { branch: string; sha: string } | null;
  storage: Storage;
  store: NotesStore;
  speech: Speech;
  /** Shows another option. */
  go: (option: ReviewOption) => void;
  /** Posts the comment; missing when the canvas has no issue. */
  send?: ((body: string) => Promise<void>) | undefined;
};

/** One review of a whole canvas: the note being talked or typed, every saved note, and posting them once. */
export function useReview({ options, current, canvas, storage, store, speech, go, send }: Props) {
  const [notes, setNotes] = useState<ReadonlyMap<string, Note[]>>(new Map());
  const [state, setState] = useState(() => open(current));
  const [heard, setHeard] = useState({ sure: '', guess: '' });
  /** The microphone is open. Until then the person must not be told to talk. */
  const [ready, setReady] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [asking, setAsking] = useState(false);
  const [page, setPage] = useState<'review' | 'confirm' | 'posted' | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [failure, setFailure] = useState('');
  const [toast, setToast] = useState<{ text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const talking = useRef<Talk | null>(null);
  /** Counts what the person does, so an answer that arrives after they moved on is dropped. */
  const turn = useRef(0);
  const onLevel = useRef<(value: number) => void>(() => {});

  const dock = state.key === current ? state : open(current);
  const groups = options.map(option => ({ option, notes: notes.get(option.key) ?? [] }));
  const update = (patch: Partial<Dock>) => setState(last => ({ ...(last.key === current ? last : open(current)), ...patch }));
  const say = (text: string) => setToast({ text });

  async function once(work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await work(); } finally { working.current = false; setBusy(false); }
  }
  async function loadAll(): Promise<OptionNotes[]> {
    const loaded = await Promise.all(options.map(async option => ({ option, notes: await store.load(option.key) })));
    setNotes(new Map(loaded.map(({ option, notes }) => [option.key, notes])));
    return loaded;
  }

  useEffect(() => {
    let live = true;
    setNotes(new Map());
    setPage(null);
    setFailure('');
    for (const { key } of options) void store.load(key)
      .then(items => { if (live) setNotes(all => new Map(all).set(key, items)); })
      .catch(() => { if (live) setToast({ text: 'Couldn’t load some saved notes.' }); });
    return () => { live = false; };
  }, [options, store]);

  useEffect(() => { if (dock.key) keepDraft(dock.key, dock.draft); }, [dock.key, dock.draft]);

  // Leaving while listening keeps the words, as a note still to check.
  useEffect(() => () => {
    turn.current += 1;
    const talk = talking.current;
    if (!talk) return;
    talking.current = null;
    talk.session?.cancel();
    keepDraft(talk.key, withWords(talk.draft, talk.heard));
    setState(last => last.key === talk.key ? open(talk.key) : last);
  }, [current]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const denied = dock.view === 'denied';
  useEffect(() => {
    const change = AppState.addEventListener('change', next => {
      const talk = talking.current;
      if (next === 'background' && talk) { talk.session?.cancel(); finish(talk); }
      if (next === 'active' && denied) void speech.permission().then(permission => {
        if (permission === 'granted') setState(last => last.view === 'denied' ? { ...last, view: rest(last.draft) } : last);
      }).catch(() => undefined);
    });
    return () => change.remove();
  }, [denied, speech]);

  function finish(talk: Talk, problem?: SpeechProblem) {
    if (talking.current !== talk) return;
    talking.current = null;
    setStopping(false);
    const missing = problem === 'unavailable' || problem === 'language';
    if (!talk.heard && missing) setToast({ text: problem === 'language'
      ? 'Voice notes aren’t available in your phone’s language. You can type.' : 'Voice notes aren’t available right now. You can type.' });
    const next: Partial<Dock> = talk.heard ? { view: 'edit', typing: false, draft: withWords(talk.draft, talk.heard) }
      : problem === 'permission' ? { view: 'denied' }
        : missing ? { view: 'edit', typing: true } : { view: 'silent', problem };
    setState(last => last.key === talk.key ? { ...last, ...next } : last);
  }
  function listen() {
    const talk: Talk = { key: current, draft: dock.draft, heard: '', session: null };
    talking.current = talk;
    setHeard({ sure: '', guess: '' });
    setReady(false);
    setStopping(false);
    update({ view: 'listen' });
    const session = speech.listen({
      ready: () => { if (talking.current === talk) setReady(true); },
      starting: () => { if (talking.current === talk) { setReady(false); onLevel.current(0); } },
      heard: (sure, guess) => {
        if (talking.current !== talk) return;
        talk.heard = joinWords(sure, guess);
        setHeard({ sure, guess });
      },
      level: value => { if (talking.current === talk) onLevel.current(value); },
      done: problem => finish(talk, problem),
    });
    talk.session = session;
  }
  async function allowed(answer: () => Promise<'granted' | 'ask' | 'blocked'>) {
    const mine = ++turn.current;
    const permission = await answer().catch(() => 'blocked' as const);
    if (turn.current !== mine) return;
    if (permission === 'granted') listen();
    else update({ view: 'denied' });
  }
  async function talk() {
    if (talking.current) return;
    const mine = ++turn.current;
    const explained = await storage.getItem(EXPLAINED).catch(() => null);
    if (turn.current !== mine) return;
    if (!explained) { setAsking(true); return; }
    await allowed(async () => {
      const permission = await speech.permission();
      return permission === 'ask' ? speech.request() : permission;
    });
  }
  function type() {
    turn.current += 1;
    setAsking(false);
    update({ view: 'edit', typing: true });
  }
  function hush() {
    talking.current?.session?.cancel();
    talking.current = null;
    setStopping(false);
  }
  /** Closes the open note before going elsewhere. False while it has words that are not saved yet. */
  function leave(): boolean {
    turn.current += 1;
    const words = talking.current?.heard ?? '';
    hush();
    const draft = withWords(dock.draft, words);
    if (words || unsaved(dock.draft)) {
      update({ view: 'edit', typing: false, draft: words ? draft : dock.draft });
      say('Save or discard this note first.');
      return false;
    }
    setState(blank(current, dock.draft.editing ? null : dock.draft.target));
    return true;
  }

  return {
    dock, notes: groups, heard, ready, stopping, asking, page, confirm, failure, toast, busy, onLevel,
    voice: speech.available(),
    talk, type, leave,
    allow: () => {
      setAsking(false);
      void storage.setItem(EXPLAINED, 'yes').catch(() => undefined);
      void allowed(() => speech.request());
    },
    /** Closes the first-time sheet without choosing. */
    notNow: () => { turn.current += 1; setAsking(false); },
    stop: () => { setStopping(true); talking.current?.session?.stop(); },
    /** Drops what was just heard and goes back to the words already there. */
    cancel: () => { turn.current += 1; hush(); update({ view: rest(dock.draft) }); },
    write: (text: string) => update({ draft: { ...dock.draft, text } }),
    discard: () => {
      keepDraft(current, emptyDraft);
      setState(blank(current, dock.draft.editing ? null : dock.draft.target));
    },
    pick: () => update({ picking: true }),
    whole: () => update({ picking: false, draft: { ...dock.draft, target: null } }),
    hit: (target: Target) => { if (dock.picking && dock.view === 'idle' && !page) update({ draft: { ...dock.draft, target } }); },
    save: () => once(async () => {
      const { draft, key } = dock;
      if (!draft.text.trim()) return;
      try {
        const saved = await store.update(key, items => saveDraft(items, draft));
        setNotes(all => new Map(all).set(key, saved));
        keepDraft(key, emptyDraft);
        setState(last => last.key === key ? blank(key) : last);
        if (draft.editing) setPage('review');
      } catch { say('Couldn’t save this note. Try again.'); }
    }),
    show: (option: ReviewOption) => { if (option.key !== current && leave()) go(option); },
    review: () => { if (leave()) setPage('review'); },
    /** Review → canvas, confirm → Review. Stays while a post is on its way. */
    back: () => { if (!working.current) setPage(page === 'confirm' ? 'review' : null); },
    edit: (option: ReviewOption, note: Note) => {
      const waiting = keptDraft(option.key);
      if (waiting) say('Save or discard this note first.');
      setState(waiting ? open(option.key) : { ...blank(option.key), view: 'edit', draft: editDraft(note) });
      setPage(null);
      if (option.key !== current) go(option);
    },
    remove: (option: ReviewOption, note: Note) => once(async () => {
      try {
        const saved = await store.update(option.key, items => removeNote(items, note));
        setNotes(all => new Map(all).set(option.key, saved));
      } catch { say('Couldn’t delete this note. Try again.'); }
    }),
    check: () => once(async () => {
      if (!canvas) return;
      try {
        const next = notesToPost(await loadAll());
        if (!next.groups.length) return;
        const body = feedbackComment(canvas, options, next.groups);
        if (!isCanvasNotesComment(body)) { setFailure(TOO_LONG); return; }
        setFailure(last => last === TOO_LONG ? '' : last);
        setConfirm({ ...next, body });
        setPage('confirm');
      } catch { say('Couldn’t load the saved notes. Try again.'); }
    }),
    post: () => once(async () => {
      if (!confirm || !send) return;
      setFailure('');
      try {
        const saved = await store.post(confirm.groups.map(({ option, notes }) => ({ key: option.key, notes })), () => send(confirm.body));
        if (saved) setNotes(all => new Map([...all, ...saved]));
        else say('Posted, but this phone could not save that these notes were posted.');
        setPage('posted');
      } catch (reason) {
        setFailure(surelyNotPosted(reason) ? `Not posted. ${reason.message}`
          : 'Couldn’t confirm the post. Check the ticket before posting again.');
      }
    }),
    say,
    posted: confirm ? countNotes(confirm.groups) : 0,
  };
}
export type Review = ReturnType<typeof useReview>;
