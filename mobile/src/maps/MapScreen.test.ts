import { beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import type { MapDetail } from './github';
import type { Ticket } from '../shared';

const shown = vi.hoisted(() => ({ map: null as unknown, refreshing: false }));
const push = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View' }));
vi.mock('expo-router', () => ({ router: { push }, useLocalSearchParams: () => ({ repo: 'o/r', number: '9' }) }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('../auth/Icon', () => ({ Icon: 'Icon' }));
vi.mock('./Markdown', () => ({ Markdown: 'Markdown' }));
vi.mock('./BrowseProvider', () => ({
  followedMaps: async () => [],
  useBrowse: () => ({ api: {}, session: { login: 'me' } }),
  useResource: () => ({ data: shown.map, refreshing: shown.refreshing }),
}));
vi.mock('./components', () => ({
  Card: 'Card', Header: 'Header', Page: 'Page', Progress: 'Progress', ResourceBody: 'ResourceBody', Section: 'Section',
  Tabs: 'Tabs', TicketRow: 'TicketRow', STATE_ORDER: [], STATES: {}, useTheme: () => ({}),
}));
import { MapScreen } from './MapScreen';

const ticket = (number: number, state: Ticket['state'], openBlockers: number[] = []) =>
  ({ number, state, open: state !== 'done', openBlockers, blockedBy: openBlockers, assignee: state === 'claimed' ? 'me' : null, title: '', type: 'task' }) as unknown as Ticket;
const map = (...tickets: Ticket[]) => ({ title: 'M', tickets, sections: { destination: 'There' }, warnings: [], completed: 0, total: tickets.length }) as unknown as MapDetail;
let tree: ReactTestRenderer;
const sections = () => tree.root.findAll((node) => String(node.type) === 'Section').map((node) => node.props.children as string);
const rows = () => tree.root.findAll((node) => String(node.type) === 'TicketRow').map((node) => (node.props.ticket as Ticket).number);
const done = () => tree.root.find((node) => String(node.type) === 'Pressable' && String(node.props.accessibilityLabel).startsWith('Done'));
const scroller = () => tree.root.find((node) => String(node.type) === 'ResourceBody').instance as unknown;
const show = (next: MapDetail, refreshing = false) => {
  Object.assign(shown, { map: next, refreshing });
  return act(async () => tree.update(createElement(MapScreen)));
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  shown.map = map(ticket(1, 'done'), ticket(2, 'claimed'), ticket(3, 'frontier'), ticket(4, 'blocked', [3]));
  await act(async () => { tree = create(createElement(MapScreen)); });
});

it('shows what can start, what is claimed and what waits, with Done folded', async () => {
  expect(sections()).toEqual(['Can start now', 'Already moving', 'Waiting']);
  expect(rows()).toEqual([3, 2, 4]);
  expect(done().props).toMatchObject({ accessibilityLabel: 'Done, 1 ticket', accessibilityState: { expanded: false } });
});

it('keeps Done open through a refresh, its new tickets and a visit to another tab', async () => {
  await act(async () => (done().props.onPress as () => void)());
  expect(rows()).toEqual([3, 2, 4, 1]);
  const before = scroller();
  await show(shown.map as MapDetail, true);
  await show(map(ticket(1, 'done'), ticket(2, 'done'), ticket(3, 'claimed'), ticket(4, 'blocked', [3])));
  expect(rows()).toEqual([3, 4, 1, 2]);
  expect(scroller()).toBe(before);
  const tab = (key: string) => act(async () => (tree.root.find((node) => String(node.type) === 'Tabs').props.onSelect as (key: string) => void)(key));
  await tab('brief');
  await tab('path');
  expect(done().props.accessibilityState).toEqual({ expanded: true });
});

it('does not call the map done when a linked ticket was left out', async () => {
  await show({ ...map(ticket(1, 'done')), warnings: ['Linked ticket #7 is unavailable and was omitted.'] });
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Every other one is done.');
  expect(text).not.toContain('Every ticket on this map is done');
});

it('says what frees the next ticket when nothing can start', async () => {
  await show(map(ticket(2, 'claimed'), ticket(4, 'blocked', [2])));
  expect(sections()).toEqual(['Already moving', 'Waiting']);
  expect(JSON.stringify(tree.toJSON())).toContain('#4 is next once #2 closes.');
});
