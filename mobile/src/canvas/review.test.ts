import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useState } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { Speech, SpeechEvents } from './speech';

const phone = vi.hoisted(() => ({ listeners: new Set<(state: string) => void>(), alert: vi.fn(), settings: vi.fn(async () => undefined), copy: vi.fn(async (_text: string) => true) }));
vi.mock('react-native', () => ({
  Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View',
  Modal: ({ visible, children }: { visible: boolean; children: unknown }) => visible ? children : null,
  StyleSheet: { create: (styles: unknown) => styles },
  AccessibilityInfo: { isReduceMotionEnabled: async () => false },
  Alert: { alert: phone.alert }, Linking: { openSettings: phone.settings }, Share: { share: vi.fn() },
  AppState: { addEventListener: (_event: string, listener: (state: string) => void) => {
    phone.listeners.add(listener);
    return { remove: () => phone.listeners.delete(listener) };
  } },
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('expo-clipboard', () => ({ setStringAsync: phone.copy }));
vi.mock('../auth/Icon', () => ({ Icon: 'Icon' }));
vi.mock('../maps/components', () => ({ Card: 'Card', Header: 'Header', useTheme: () => ({}), openExternal: vi.fn() }));
vi.mock('../maps/TicketImage', () => ({ TicketImage: 'TicketImage' }));
vi.mock('../maps/TicketTable', () => ({ TicketTable: 'TicketTable' }));
import { GithubError, GithubNetworkError } from '../maps/github';
import type { ReviewOption } from './feedback';
import { emptyDraft } from './feedback';
import { keepDraft, notesStore } from './notesStore';
import { ReviewDock, ReviewToast, VoiceSheet } from './ReviewDock';
import { ReviewPages } from './ReviewPages';
import { EXPLAINED, useReview, type Review } from './useReview';

const options: ReviewOption[] = [
  { key: 'R1', page: { id: 'o', title: 'Overview' }, item: { id: 'R1', name: 'Reply bar' } },
  { key: 'R2', page: { id: 'o', title: 'Overview' }, item: { id: 'R2', name: 'Reply page' } },
  { key: 'F', page: { id: 'f', title: 'Failures' }, item: { id: 'F', name: 'Not sent' } },
];
const canvas = { branch: 'prototype/366', sha: 'a'.repeat(40) };
const send = { name: 'Send', path: ['#send'] };

let values: Map<string, string>;
let post: ReturnType<typeof vi.fn<(body: string) => Promise<void>>>;
let voice: { on: SpeechEvents | null; stop: ReturnType<typeof vi.fn<() => void>>; cancel: ReturnType<typeof vi.fn<() => void>>; permission: 'granted' | 'ask' | 'blocked'; answer: 'granted' | 'blocked'; available: boolean; opens: boolean };
let review: Review;
let tree: ReactTestRenderer;

const speech: Speech = {
  available: () => voice.available,
  permission: async () => voice.permission,
  request: async () => { voice.permission = voice.answer; return voice.answer; },
  listen: on => { voice.on = on; if (voice.opens) on.ready(); return { stop: voice.stop, cancel: voice.cancel }; },
};
function Screen({ issue }: { issue: number | null }) {
  const [current, setCurrent] = useState('R1');
  const [parts] = useState(() => {
    const storage = { getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => { values.set(key, value); } };
    return { storage, store: notesStore(storage) };
  });
  review = useReview({ ...parts, options, current, canvas, speech, go: option => setCurrent(option.key), send: issue === null ? undefined : post });
  const option = options.find(({ key }) => key === current)!;
  return createElement('Screen', null,
    review.page ? createElement(ReviewPages, { review, title: 'me/app', repo: 'me/app', login: 'octocat', issue }) : createElement(ReviewDock, { review, option }),
    createElement(VoiceSheet, { review }), createElement(ReviewToast, { review }));
}

const text = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(text).join('');
const screen = () => text(tree.root);
const find = (label: string) => tree.root.findAll(node => String(node.type) === 'Pressable'
  && (node.props.accessibilityLabel === label || (!node.props.accessibilityLabel && text(node) === label)));
const tap = async (label: string) => {
  const [button] = find(label);
  if (!button) throw new Error(`No "${label}" in: ${screen()}`);
  if (button.props.disabled) throw new Error(`"${label}" is disabled`);
  await act(async () => { button.props.onPress(); });
};
const run = (work: () => void) => act(async () => { work(); });
const field = () => tree.root.find(node => String(node.type) === 'TextInput');
const write = (value: string) => run(() => field().props.onChangeText(value));
const hear = (sure: string, guess = '') => run(() => voice.on!.heard(sure, guess));
const saved = (key: string) => JSON.parse(values.get(key) ?? '[]');
const mount = async (issue: number | null = 366) => { await act(async () => { tree = create(createElement(Screen, { issue })); }); };
const typeNote = async (value: string) => { await tap('Type a note…'); await write(value); await tap('Save note'); };

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  values = new Map([[EXPLAINED, 'yes']]);
  post = vi.fn(async () => undefined);
  voice = { on: null, stop: vi.fn<() => void>(), cancel: vi.fn<() => void>(), permission: 'granted', answer: 'granted', available: true, opens: true };
  phone.alert.mockClear();
  for (const { key } of options) keepDraft(key, emptyDraft);
});
afterEach(async () => {
  await act(async () => tree.unmount());
  expect(phone.listeners.size).toBe(0);
  vi.unstubAllGlobals();
});

describe('talking', () => {
  it('turns speech into text to check, adds more, and saves only when asked', async () => {
    await mount();
    await tap('Talk');
    await hear('Too many', 'screens');
    expect(screen()).toContain('Too many screens');
    await tap('Stop and check the text');
    expect(voice.stop).toHaveBeenCalledTimes(1);
    await hear('Too many screens.');
    await run(() => voice.on!.done());
    expect(field().props).toMatchObject({ value: 'Too many screens.', autoFocus: false });
    expect(values.has('R1')).toBe(false);
    await tap('Say more');
    await hear('Before I send.');
    await run(() => voice.on!.done());
    expect(field().props.value).toBe('Too many screens. Before I send.');
    await tap('Save note');
    expect(saved('R1')).toEqual([{ name: '', path: [], text: 'Too many screens. Before I send.' }]);
    expect(post).not.toHaveBeenCalled();
  });

  it('asks for words only once the microphone is open', async () => {
    voice.opens = false;
    await mount();
    await tap('Talk');
    expect(screen()).toContain('Starting…');
    expect(screen()).not.toContain('Listening');
    expect(screen()).not.toContain('Go ahead');
    expect(find('Stop and check the text')[0]!.props.disabled).toBe(true);
    await run(() => voice.on!.ready());
    expect(screen()).toContain('Listening');
    expect(screen()).toContain('Go ahead, I’m listening…');
    await run(() => voice.on!.starting());
    expect(screen()).toContain('Starting…');
    expect(screen()).not.toContain('Go ahead');
    await run(() => voice.on!.done('network'));
    expect(screen()).toContain('Couldn’t reach the speech service');
    await tap('Type instead');
    expect(field().props.autoFocus).toBe(true);
  });

  it('cancels while starting, and ignores a microphone that opens late', async () => {
    voice.opens = false;
    await mount();
    await tap('Talk');
    const late = voice.on!;
    await tap('Cancel');
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    await run(() => late.ready());
    expect(screen()).toContain('Type a note…');
    await tap('Talk');
    await run(() => late.ready());
    expect(screen()).toContain('Starting…');
    expect(screen()).not.toContain('Listening');
  });

  it('cancels back to the words already there and ignores what arrives late', async () => {
    await mount();
    await tap('Type a note…');
    await write('Typed');
    await tap('Say more');
    const late = voice.on!;
    await hear('spoken');
    await tap('Cancel');
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    await run(() => { late.heard('spoken late', ''); late.done(); });
    expect(field().props.value).toBe('Typed');
  });

  it('says when nothing was heard, saves nothing, and keeps a note that was already there', async () => {
    await mount();
    await tap('Talk');
    await run(() => voice.on!.done());
    expect(screen()).toContain('Didn’t catch that');
    expect(screen()).toContain('No note was saved.');
    await tap('Try again');
    await run(() => voice.on!.done('network'));
    expect(screen()).toContain('Couldn’t reach the speech service');
    await tap('Type instead');
    await write('Typed');
    await tap('Say more');
    await run(() => voice.on!.done('microphone'));
    await tap('Type instead');
    expect(field().props).toMatchObject({ value: 'Typed', autoFocus: true });
    expect(values.has('R1')).toBe(false);
  });

  it('keeps the words when the app goes to the background or the microphone is taken', async () => {
    await mount();
    await tap('Talk');
    await hear('Half a', 'thought');
    await run(() => { for (const listener of [...phone.listeners]) listener('background'); });
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    expect(field().props.value).toBe('Half a thought');
    await tap('Say more');
    await hear('and more');
    await run(() => voice.on!.done('microphone'));
    expect(field().props.value).toBe('Half a thought and more');
  });

  it('keeps the words when another option is tapped, and just switches when there are none', async () => {
    await mount();
    await tap('Talk');
    await run(() => review.show(options[1]!));
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    expect(screen()).toContain('R2 · Reply page');
    await tap('Talk');
    await hear('', 'About this');
    await run(() => review.show(options[0]!));
    expect(screen()).toContain('R2 · Reply page');
    expect(screen()).toContain('Save or discard this note first.');
    expect(field().props.value).toBe('About this');
  });

  it('keeps the words as an unsaved note when the canvas is left', async () => {
    await mount();
    await tap('Talk');
    await hear('Do not lose', 'this');
    await act(async () => tree.unmount());
    expect(voice.cancel).toHaveBeenCalledTimes(1);
    await mount();
    expect(field().props.value).toBe('Do not lose this');
  });

  it('types without a microphone button when the phone has no recogniser', async () => {
    voice.available = false;
    await mount();
    expect(find('Talk')).toEqual([]);
    await typeNote('Typed only');
    expect(saved('R1')).toHaveLength(1);
  });

  it('turns to typing when the phone language has no recogniser', async () => {
    await mount();
    await tap('Talk');
    await run(() => voice.on!.done('language'));
    expect(screen()).toContain('Voice notes aren’t available in your phone’s language.');
    expect(field().props.autoFocus).toBe(true);
  });
});

describe('the microphone permission', () => {
  it('explains once, before the phone asks', async () => {
    values.clear();
    voice.permission = 'ask';
    await mount();
    await tap('Talk');
    expect(screen()).toContain('On Android, speech may go to Google unless an offline model is installed.');
    expect(voice.on).toBeNull();
    await tap('Continue');
    expect(screen()).toContain('Listening');
    await tap('Cancel');
    await tap('Talk');
    expect(screen()).not.toContain('Google');
    expect(screen()).toContain('Listening');
  });

  it('lets typing take over when refused, also when it is removed later', async () => {
    voice.permission = 'ask';
    voice.answer = 'blocked';
    await mount();
    await tap('Talk');
    expect(screen()).toContain('The microphone is off for Wayfinder');
    await tap('Open settings');
    expect(phone.settings).toHaveBeenCalledTimes(1);
    voice.permission = 'granted';
    await run(() => { for (const listener of [...phone.listeners]) listener('active'); });
    await tap('Talk');
    await run(() => voice.on!.done('permission'));
    expect(screen()).toContain('The microphone is off for Wayfinder');
    await tap('Type a note');
    expect(field().props.autoFocus).toBe(true);
  });
});

describe('notes', () => {
  it('goes on the picked element, and back on the whole option', async () => {
    await mount();
    await run(() => review.hit(send));
    expect(review.dock.draft.target).toBeNull();
    await tap('Pick an element');
    await run(() => review.hit(send));
    expect(screen()).toContain('Note on Send, in R1');
    await tap('Whole option');
    expect(screen()).toContain('Note on R1 · Reply bar');
    await tap('Pick an element');
    await run(() => review.hit(send));
    await typeNote('Bigger');
    expect(saved('R1')).toEqual([{ ...send, text: 'Bigger' }]);
    expect(screen()).toContain('Note on R1 · Reply bar');
  });

  it('never saves an empty note', async () => {
    await mount();
    await typeNote('   ');
    expect(values.has('R1')).toBe(false);
    expect(field()).toBeTruthy();
  });

  it('closes an unchanged edit, but keeps changed text until it is saved or discarded', async () => {
    values.set('R1', JSON.stringify([{ ...send, text: 'Bigger' }]));
    await mount();
    await run(() => review.review());
    await tap('Edit note: Bigger');
    await run(() => review.show(options[1]!));
    expect(screen()).toContain('Note on R2');
    await run(() => review.review());
    await tap('Edit note: Bigger');
    expect(screen()).toContain('Note on Send, in R1');
    await write('');
    await run(() => review.review());
    expect(screen()).toContain('Save or discard this note first.');
    expect(review.page).toBeNull();
    await write('Smaller');
    await tap('Save note');
    expect(review.page).toBe('review');
    expect(saved('R1')).toEqual([{ ...send, text: 'Smaller' }]);
  });
});

describe('posting', () => {
  // The first note was saved by an older version, which knew nothing of whole options.
  const old = [{ ...send, text: 'Bigger' }];
  const start = async () => {
    values.set('R1', JSON.stringify(old));
    values.set('F', JSON.stringify([{ name: '', path: [], text: 'Say why' }]));
    await mount();
    await run(() => review.review());
  };

  it('shows the whole comment, then posts exactly that, once', async () => {
    await start();
    expect(screen()).toContain('2 notes on 2 options. Nothing is posted yet.');
    await tap('Post to #366');
    expect(post).not.toHaveBeenCalled();
    expect(screen()).toContain('as one comment from @octocat');
    expect(screen()).toContain('1. Overview · R1 · Reply bar, element "Send": Bigger');
    expect(screen()).toContain('2. Failures · F · Not sent, note on the whole option: Say why');
    await tap('Post comment');
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen()).toContain('Posted on #366');
    expect(screen()).toContain('2 notes in one comment.');
    await tap('Back to canvas');
    await typeNote('One more');
    await run(() => review.review());
    expect(screen()).toContain('3 notes on 2 options. 2 already posted.');
    await tap('Post to #366');
    await tap('Post comment');
    expect(post.mock.lastCall?.[0]).toContain('One more');
    expect(post.mock.lastCall?.[0]).not.toContain('Bigger');
    await tap('Back to canvas');
    await run(() => review.review());
    await tap('Post to #366 again');
    expect(screen()).toContain('Posting again adds a second copy.');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it.each([
    [new GithubNetworkError('Timed out'), 'Couldn’t confirm the post. Check the ticket before posting again.'],
    [new GithubError(403, 'GitHub did not allow access.'), 'Not posted. GitHub did not allow access.'],
  ])('says what is known when a post fails: %s', async (failure, message) => {
    await start();
    post.mockRejectedValue(failure);
    await tap('Post to #366');
    await tap('Post comment');
    expect(screen()).toContain(message);
    await tap('Keep editing');
    expect(screen()).toContain(message);
    expect(screen()).toContain('Nothing is posted yet.');
    expect(saved('R1')).toEqual(old);
  });

  it('deletes after asking, and offers only Copy and Share without an issue', async () => {
    values.set('R1', JSON.stringify(old));
    await mount(null);
    await run(() => review.review());
    expect(screen()).not.toContain('Post to');
    await tap('Copy');
    expect(phone.copy.mock.lastCall?.[0]).toBe('me/app\n\nOverview · R1 · Reply bar\nSend\n#send\nBigger');
    await tap('Delete note: Bigger');
    expect(saved('R1')).toEqual(old);
    await run(() => phone.alert.mock.lastCall?.[2][1].onPress());
    expect(saved('R1')).toEqual([]);
    expect(screen()).toContain('No notes yet.');
  });
});
