import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement, useEffect } from 'react';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import type { Resource } from '../maps/BrowseProvider';
import type { discoverGallery, Tile } from './discovery';

type Result = Awaited<ReturnType<typeof discoverGallery>>;
const app = vi.hoisted(() => ({ listeners: new Set<(state: string) => void>(), api: {} }));
const discover = vi.hoisted(() => vi.fn<typeof discoverGallery>());
const body = vi.hoisted(() => vi.fn<(props: { resource: Resource<Result> }) => null>(() => null));
vi.mock('react-native', () => ({
  Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View',
  AppState: { addEventListener: (_event: string, listener: (state: string) => void) => {
    app.listeners.add(listener);
    return { remove: () => app.listeners.delete(listener) };
  } },
}));
vi.mock('expo-router', () => ({ router: {}, useFocusEffect: (effect: () => () => void) => useEffect(effect, [effect]) }));
vi.mock('../maps/BrowseProvider', () => ({ useBrowse: () => ({ api: app.api }) }));
vi.mock('../maps/components', () => ({ Card: 'Card', ResourceBody: body, Section: 'Section', Tabs: 'Tabs', styles: {}, useTheme: () => ({}) }));
vi.mock('../links/standalone', () => ({ standaloneDestination: () => '/' }));
vi.mock('./discovery', async original => ({ ...await original<object>(), discoverGallery: discover }));
import { Gallery } from './Gallery';
import { GithubError, GithubNetworkError } from '../maps/github';

const tile = (title: string): Tile => ({ repo: 'o/r', branch: `prototype/${title}`, board: '', title, issue: null, updatedAt: '', sha: '' });
const list = (...titles: string[]): Result => ({ items: titles.map(tile), failures: [] });
let tree: ReactTestRenderer;
const shown = () => body.mock.lastCall?.[0].resource;
const back = () => act(async () => { for (const listener of [...app.listeners]) listener('active'); });

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
  discover.mockReset().mockResolvedValue(list('one', 'two'));
  await act(async () => { tree = create(createElement(Gallery)); });
  expect(shown()?.data).toEqual(list('one', 'two'));
});
afterEach(async () => {
  await act(async () => tree.unmount());
  expect(app.listeners.size).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('refreshes once on return after 60 seconds and keeps the full list until the new one is complete', async () => {
  vi.setSystemTime(Date.now() + 59_999);
  await back();
  expect(discover).toHaveBeenCalledTimes(1);
  let finish: (result: Result) => void = () => undefined;
  discover.mockImplementation((_api, _signal, progress) => {
    progress?.([tile('three')]);
    return new Promise(resolve => { finish = resolve; });
  });
  vi.setSystemTime(Date.now() + 1);
  await back();
  await back();
  expect(discover).toHaveBeenCalledTimes(2);
  expect(shown()).toMatchObject({ data: list('one', 'two'), loading: false, refreshing: true });
  await act(async () => finish(list('three', 'one', 'two')));
  expect(shown()).toMatchObject({ data: list('three', 'one', 'two'), refreshing: false });
});

it.each([
  { failure: new GithubNetworkError('Offline'), data: list('one', 'two') },
  { failure: new GithubError(401, 'Signed out'), data: null },
])('after $failure.message shows $data', async ({ failure, data }) => {
  vi.setSystemTime(Date.now() + 60_000);
  discover.mockRejectedValue(failure);
  await back();
  expect(shown()).toMatchObject({ data, refreshing: false });
  expect(shown()?.error).toBeTruthy();
});
