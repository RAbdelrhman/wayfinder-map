import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, useEffect } from 'react';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
const values = vi.hoisted(() => new Map<string, string>());
const app = vi.hoisted(() => ({ focused: true, listeners: new Set<(state: string) => void>() }));
vi.mock('react-native', () => ({ AppState: {
  addEventListener: (_event: string, listener: (state: string) => void) => {
    app.listeners.add(listener);
    return { remove: () => app.listeners.delete(listener) };
  },
} }));
// The router's focus rule: run on focus, clean up on blur.
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => (() => void) | undefined) => {
    const { focused } = app;
    useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => values.get(key) ?? null,
  setItem: async (key: string, value: string) => { values.set(key, value); },
  removeItem: async (key: string) => { values.delete(key); },
  getAllKeys: async () => [...values.keys()],
} }));
import { BrowseProvider, loadMaps, useBrowse, useResource } from './BrowseProvider';
import type { Resource } from './BrowseProvider';
import { GithubError, GithubNetworkError } from './github';
import { fixedToken } from '../auth/tokenKeeper';
import type { Session } from '../auth/deviceFlow';
import { cacheKey, updateFollow, writeCache } from './cache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MapSummary } from './github';

it('removes a followed snapshot when a successful read confirms the map is private', async () => {
  values.clear();
  const map: MapSummary = { repo: 'o/r', number: 9, title: 'Old public title', body: 'Visibility: public', url: 'https://github.com/o/r/issues/9', author: 'other', open: true, updatedAt: '', total: 0, completed: 0 };
  await updateFollow(AsyncStorage, 'me', map, true);
  await writeCache(AsyncStorage, 'me', 'followed:o/r#9', map);
  const api = { maps: async () => ({ maps: [], hidden: [{ ...map, body: 'Visibility: private' }], unavailable: [], warnings: [] }) };
  await loadMaps(api, 'me', new AbortController().signal);
  expect(values.has(cacheKey('me', 'followed:o/r#9'))).toBe(false);
  // The follow reference remains removable and can recover if the map becomes public.
  expect([...values.values()].some(value => value.includes('o/r'))).toBe(true);
});

describe('useResource', () => {
  type Load = (signal: AbortSignal) => Promise<string>;
  const isText = (value: unknown): value is string => typeof value === 'string';
  const allowed = async () => true;
  const tokens = fixedToken('token');
  const rejectSession = () => undefined;
  const ref = { repo: 'o/r', number: 1 };
  let resource: Resource<string>;
  let browse: ReturnType<typeof useBrowse>;
  /** What each render put on screen, so a blank between two updates cannot hide. */
  let painted: (string | null)[];
  let tree: ReactTestRenderer | null = null;
  const sessions = new Map<string, Session>();

  function Screen({ route, load, canUseCached }: { route: string; load: Load; canUseCached?: () => Promise<boolean> }) {
    browse = useBrowse();
    resource = useResource(route, load, isText, canUseCached);
    painted.push(resource.data);
    return null;
  }
  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); });
  const show = async (load: Load, { route = 'map:o/r#1', login = 'me', canUseCached = allowed as (() => Promise<boolean>) | null } = {}) => {
    const session = sessions.get(login) ?? ({ login } as Session);
    sessions.set(login, session);
    const element = createElement(BrowseProvider, {
      session, tokens, rejectSession,
      children: createElement(Screen, { route, load, ...(canUseCached ? { canUseCached } : {}) }),
    });
    await act(async () => { if (tree) tree.update(element); else tree = create(element); });
    await settle();
  };
  const emit = async (...states: string[]) => {
    await act(async () => { for (const state of states) for (const listener of [...app.listeners]) listener(state); });
    await settle();
  };
  const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
  /** Loads whose replies the test releases one at a time. */
  const pending = () => {
    const replies: { resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
    const load = vi.fn<Load>(() => new Promise((resolve, reject) => { replies.push({ resolve, reject }); }));
    return { load, replies };
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    values.clear();
    sessions.clear();
    app.focused = true;
    painted = [];
  });
  afterEach(async () => {
    await act(async () => tree?.unmount());
    tree = null;
    expect(app.listeners.size).toBe(0);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([true, false])('keeps content on screen while it refreshes, permission check=%s', async checked => {
    const { load, replies } = pending();
    await show(load, { canUseCached: checked ? allowed : null });
    replies[0]?.resolve('first');
    await settle();
    expect(resource.data).toBe('first');
    painted = [];
    await act(async () => resource.refresh());
    await settle();
    expect(resource).toMatchObject({ data: 'first', loading: false, refreshing: true });
    replies[1]?.resolve('second');
    await settle();
    expect(resource).toMatchObject({ data: 'second', loading: false, refreshing: false });
    expect(new Set(painted)).toEqual(new Set(['first', 'second']));
  });

  it('keeps content whose saved copy cannot be checked, as on a ticket opened from a link', async () => {
    const { load, replies } = pending();
    await show(load, { canUseCached: async () => false });
    replies[0]?.resolve('first');
    await settle();
    await act(async () => resource.refresh());
    await settle();
    expect(resource).toMatchObject({ data: 'first', loading: false, refreshing: true });
  });

  it('keeps content when a refresh fails offline, and drops it when access was revoked', async () => {
    const { load, replies } = pending();
    await show(load);
    replies[0]?.resolve('first');
    await settle();
    await act(async () => resource.refresh());
    replies[1]?.reject(new GithubNetworkError('Offline'));
    await settle();
    expect(resource).toMatchObject({ data: 'first', offline: true });
    await act(async () => resource.refresh());
    replies[2]?.reject(new GithubError(404, 'Gone'));
    await settle();
    expect(resource).toMatchObject({ data: null, accessDenied: true });
    expect(values.has(cacheKey('me', 'map:o/r#1'))).toBe(false);
  });

  it('drops permission-checked content as soon as follows change', async () => {
    const { load, replies } = pending();
    let follows = true;
    const canUseCached = async () => follows;
    await show(load, { canUseCached });
    replies[0]?.resolve('first');
    await settle();
    follows = false;
    await act(async () => browse.setFollow(ref, false));
    await settle();
    expect(resource).toMatchObject({ data: null, loading: true });
  });

  it('never paints another route or account', async () => {
    const { load, replies } = pending();
    await show(load);
    replies[0]?.resolve('first');
    await settle();
    painted = [];
    await show(load, { route: 'map:o/r#2' });
    await show(load, { login: 'someone-else' });
    expect(new Set(painted)).toEqual(new Set([null]));
  });

  it('refreshes once on return, and only when the content is at least 60 seconds old', async () => {
    const load = vi.fn<Load>(async () => 'text');
    await show(load);
    expect(load).toHaveBeenCalledTimes(1);
    pass(59_999);
    await emit('background', 'active');
    expect(load).toHaveBeenCalledTimes(1);
    pass(1);
    painted = [];
    await emit('background');
    expect(load).toHaveBeenCalledTimes(1);
    await emit('active', 'inactive', 'active');
    await emit('active');
    expect(load).toHaveBeenCalledTimes(2);
    expect(new Set(painted)).toEqual(new Set(['text']));
  });

  it('does not start a second refresh while one is running', async () => {
    const { load, replies } = pending();
    await show(load);
    replies[0]?.resolve('first');
    await settle();
    pass(60_000);
    await emit('active');
    pass(5_000);
    await emit('inactive', 'active');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('tries again on return after a failed load', async () => {
    const { load, replies } = pending();
    await show(load);
    replies[0]?.reject(new GithubNetworkError('Offline'));
    await settle();
    pass(1_000);
    await emit('active');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('leaves a screen under another one alone until it is focused again, then refreshes it once', async () => {
    const { load, replies } = pending();
    const focus = async (focused: boolean) => { app.focused = focused; await show(load); };
    await show(load);
    replies[0]?.resolve('first');
    await settle();
    await focus(false);
    pass(3_600_000);
    await emit('background', 'active', 'background', 'active');
    expect(load).toHaveBeenCalledTimes(1);
    painted = [];
    await focus(true);
    expect(load).toHaveBeenCalledTimes(2);
    expect(resource).toMatchObject({ data: 'first', refreshing: true });
    replies[1]?.resolve('second');
    await settle();
    expect(new Set(painted)).toEqual(new Set(['first', 'second']));
    // That return is spent: going back and forth later does not refresh again.
    pass(3_600_000);
    await focus(false);
    await focus(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not refresh on regaining focus when the content is under 60 seconds old', async () => {
    const load = vi.fn<Load>(async () => 'text');
    await show(load);
    app.focused = false;
    await show(load);
    pass(59_999);
    await emit('background', 'active');
    app.focused = true;
    await show(load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not refresh on ordinary back-and-forth without a return', async () => {
    const load = vi.fn<Load>(async () => 'text');
    await show(load);
    pass(3_600_000);
    for (const focused of [false, true, false, true]) {
      app.focused = focused;
      await show(load);
    }
    expect(load).toHaveBeenCalledTimes(1);
  });
});
