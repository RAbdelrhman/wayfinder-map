import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../../app.json';
import { createSpeech, speechLanguage, type NativeSpeech, type Phone } from './speech';

/** The native module, driven by hand. */
function fake(change: Partial<Record<keyof NativeSpeech, unknown>> = {}) {
  const start = vi.fn<(options: Record<string, unknown>) => void>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const native = {
    addListener: (name: string, listener: (event: unknown) => void) => {
      const all = listeners.get(name) ?? new Set();
      listeners.set(name, all.add(listener));
      return { remove: () => all.delete(listener) };
    },
    start, stop: vi.fn(), abort: vi.fn(),
    isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => false,
    getSupportedLocales: async () => ({ locales: [], installedLocales: [] }),
    getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestPermissionsAsync: async () => ({ granted: false, canAskAgain: false }),
    ...change,
  };
  return {
    native, start, listening: () => [...listeners.values()].reduce((sum, all) => sum + all.size, 0),
    emit: (name: string, event: unknown = null) => { for (const listener of [...listeners.get(name) ?? []]) listener(event); },
    say: (transcript: string, isFinal = false) => { for (const listener of [...listeners.get('result') ?? []]) listener({ isFinal, results: [{ transcript }] }); },
  };
}
const android: Phone = { os: 'android', version: 34, language: () => 'en-US' };
const speechOf = (f: ReturnType<typeof fake>, phone = android) => createSpeech(f.native as unknown as NativeSpeech, phone);
const events = () => ({ heard: vi.fn(), level: vi.fn(), done: vi.fn() });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('speech', () => {
  it('names the phone language the way recognisers do', () => {
    expect(['en-US-u-fw-mon', 'en_US', 'zh-Hans-CN', 'ar', 'es-419'].map(speechLanguage)).toEqual(['en-US', 'en-US', 'zh-CN', 'ar', 'es-419']);
  });

  it('joins finished sentences, keeps the guess apart, and never asks for a recording', async () => {
    const f = fake(), on = events();
    const session = speechOf(f, { ...android, language: () => 'ar-EG' }).listen(on);
    await settle();
    const options = f.start.mock.lastCall?.[0];
    expect(options).toMatchObject({ lang: 'ar-EG', interimResults: true, continuous: true, requiresOnDeviceRecognition: false });
    expect(options).not.toHaveProperty('recordingOptions');
    f.say('Too many'); f.say('Too many screens', true); f.say(' before'); f.say('');
    expect(on.heard.mock.calls).toEqual([['', 'Too many'], ['Too many screens', ''], ['Too many screens', 'before']]);
    session.stop();
    expect(f.native.stop).toHaveBeenCalledTimes(1);
    f.say('before I send', true); f.emit('end');
    expect(on.heard).toHaveBeenLastCalledWith('Too many screens before I send', '');
    expect(on.done.mock.calls).toEqual([[undefined]]);
    expect(f.listening()).toBe(0);
  });

  it('lets Android before 13 stop by itself, because it cannot keep listening', async () => {
    const f = fake();
    speechOf(f, { ...android, version: 32 }).listen(events());
    await settle();
    expect(f.start.mock.lastCall?.[0]).toMatchObject({ continuous: false });
  });

  it.each([[['en_US'], true], [['de-DE'], false]])('listens on the device when the offline models are %j: %s', async (installedLocales, local) => {
    const f = fake({ supportsOnDeviceRecognition: () => true, getSupportedLocales: async () => ({ locales: [], installedLocales }) });
    speechOf(f).listen(events());
    await settle();
    expect(f.start.mock.lastCall?.[0]).toMatchObject({ requiresOnDeviceRecognition: local });
  });

  it('falls back to the phone service once when the offline model fails', async () => {
    const f = fake({ supportsOnDeviceRecognition: () => true }), on = events();
    speechOf(f, { ...android, os: 'ios' }).listen(on);
    await settle();
    f.emit('error', { error: 'service-not-allowed' }); f.emit('end');
    await settle();
    expect(f.start.mock.calls.map(([options]) => options.requiresOnDeviceRecognition)).toEqual([true, false]);
    expect(on.done).not.toHaveBeenCalled();
    f.emit('error', { error: 'service-not-allowed' }); f.emit('end');
    expect(on.done.mock.calls).toEqual([['unavailable']]);
  });

  it.each([['not-allowed', 'permission'], ['interrupted', 'microphone'], ['network', 'network'], ['no-speech', undefined]])('reports %s as %s', async (error, problem) => {
    const f = fake(), on = events();
    speechOf(f).listen(on);
    await settle();
    f.emit('error', { error }); f.emit('end');
    expect(on.done.mock.calls).toEqual([[problem]]);
  });

  it('says nothing after Cancel, and starts again only once the old session has ended', async () => {
    const f = fake(), first = events(), second = events(), speech = speechOf(f);
    const session = speech.listen(first);
    await settle();
    session.cancel();
    expect(f.native.abort).toHaveBeenCalledTimes(1);
    speech.listen(second);
    await settle();
    f.say('late words', true); f.emit('error', { error: 'aborted' });
    expect(f.start).toHaveBeenCalledTimes(1);
    f.emit('end');
    await settle();
    expect(f.start).toHaveBeenCalledTimes(2);
    f.say('new words');
    expect(first.heard).not.toHaveBeenCalled();
    expect(first.done).not.toHaveBeenCalled();
    expect(second.heard.mock.calls).toEqual([['', 'new words']]);
    expect(second.done).not.toHaveBeenCalled();
  });

  it('never starts when cancelled before the phone was ready', async () => {
    const f = fake();
    speechOf(f).listen(events()).cancel();
    await settle();
    expect(f.start).not.toHaveBeenCalled();
    expect(f.native.abort).not.toHaveBeenCalled();
  });

  it('gives up on a recogniser that never finishes after a stop', async () => {
    const f = fake(), on = events();
    const session = speechOf(f).listen(on);
    await settle();
    f.say('Half a');
    session.stop();
    await vi.advanceTimersByTimeAsync(4000);
    expect(on.done.mock.calls).toEqual([[undefined]]);
    expect(f.native.abort).toHaveBeenCalledTimes(1);
    expect(f.listening()).toBe(0);
  });

  it('works without a recogniser', async () => {
    const speech = createSpeech(null, android), on = events();
    expect(speech.available()).toBe(false);
    expect(await speech.request()).toBe('blocked');
    speech.listen(on);
    expect(on.done.mock.calls).toEqual([['unavailable']]);
  });

  it('reads the permission', async () => {
    const speech = speechOf(fake());
    expect(await speech.permission()).toBe('granted');
    expect(await speech.request()).toBe('blocked');
  });
});

it('keeps the iOS microphone text: expo-camera would delete it, and iOS then kills the app at the first Talk', () => {
  const microphone = (name: string) => (app.expo.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === name)?.[1] as { microphonePermission?: unknown }).microphonePermission;
  expect(microphone('expo-camera')).toBeTruthy();
  expect(microphone('expo-camera')).toBe(microphone('expo-speech-recognition'));
});
