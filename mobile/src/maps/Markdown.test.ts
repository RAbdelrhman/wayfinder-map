import { beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';

const native = vi.hoisted(() => ({ save: vi.fn<(login: string, url: string) => Promise<string>>(), open: vi.fn() }));
vi.mock('react-native', () => {
  class Value { setValue() { return undefined; } }
  return {
    ActivityIndicator: 'ActivityIndicator', Image: 'Image', Modal: 'Modal', Pressable: 'Pressable', Text: 'Text', View: 'View',
    Animated: { View: 'AnimatedView', ScrollView: 'AnimatedScrollView', Value, ValueXY: Value, event: (_map: unknown, { listener }: { listener: unknown }) => listener },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
  };
});
vi.mock('react-native-svg', () => ({ default: 'Svg', Defs: 'Defs', LinearGradient: 'LinearGradient', Rect: 'Rect', Stop: 'Stop' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider', SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('../auth/Icon', () => ({ Icon: 'Icon' }));
vi.mock('./components', () => ({ openExternal: native.open, styles: {}, useTheme: () => ({}) }));
vi.mock('./ticketImageFiles', () => ({ ticketImageSaver: (login: string) => (url: string) => native.save(login, url) }));
const browse = vi.hoisted(() => ({ api: { bodyHtml: async () => '' }, session: { login: 'me' } }));
vi.mock('./BrowseProvider', () => ({ useBrowse: () => browse }));
import { Markdown } from './Markdown';

const src = 'https://user-images.githubusercontent.com/1/shot.png';
const onIssue = vi.fn();
let tree: ReactTestRenderer;
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const labelled = (label: string) => all('Pressable').filter((node) => node.props.accessibilityLabel === label);
const press = (label: string) => act(async () => (labelled(label)[0]?.props.onPress as () => void)());
const element = (body: string) => createElement(Markdown, { body, repo: 'o/r', page: 'issues/1', url: 'https://github.com/o/r/issues/1', onIssue });
const draw = (body: string) => act(async () => { tree = create(element(body)); });
const loaded = () => act(async () => (all('Image')[0]?.props.onLoad as (event: unknown) => void)({ nativeEvent: { source: { width: 1170, height: 2532 } } }));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  native.save.mockReset().mockResolvedValue('file:///shot.png');
  native.open.mockReset();
});

it('enlarges an image on tap, keeps it open through a refresh, and closes on Android back', async () => {
  await draw(`![First](${src}?1)\n![Sign in](${src})`);
  await loaded();
  await press('Enlarge: First');
  expect(all('Modal')).toHaveLength(1);
  expect(JSON.stringify(tree.toJSON())).toContain('1 of 2');
  await act(async () => tree.update(element(`![First](${src}?1)\n![Sign in](${src})\nEdited`)));
  expect(all('Modal')).toHaveLength(1);
  await act(async () => (all('Modal')[0]?.props.onRequestClose as () => void)());
  expect(all('Modal')).toHaveLength(0);
});

it('keeps the caption of an image that cannot load, with Try again and Open on GitHub', async () => {
  native.save.mockRejectedValueOnce(new Error('offline'));
  await draw(`![Sign in](${src}?failed)`);
  expect(JSON.stringify(tree.toJSON())).toContain('Sign in');
  await press('Open on GitHub: Sign in');
  expect(native.open).toHaveBeenCalledWith('https://github.com/o/r/issues/1');
  await press('Try again: Sign in');
  expect(all('Image')).toHaveLength(1);
  expect(labelled('Try again: Sign in')).toHaveLength(0);
});

it('holds the first column of a wide table, fades until the end, and keeps cell links working', async () => {
  await draw('| Canvas | Engine | Errors | Frames |\n|---|---|---|---|\n| #223 | Desktop WebKit profile | none | sixteen loaded |');
  const cells = all('AnimatedView');
  expect(cells.filter((node) => JSON.stringify(node.props.style).includes('translateX'))).toEqual([cells[0], cells[4]]);
  expect(all('Svg')).toHaveLength(1);
  const scroll = all('AnimatedScrollView')[0]?.props;
  expect(scroll?.accessibilityLabel).toBe('Table, 1 row, 4 columns, scrolls sideways');
  await act(async () => (scroll?.onScroll as (event: unknown) => void)({ nativeEvent: { contentOffset: { x: 9_999 } } }));
  expect(all('Svg')).toHaveLength(0);
  const link = all('Text').find((node) => node.props.accessibilityRole === 'link');
  await act(async () => (link?.props.onPress as () => void)());
  expect(onIssue).toHaveBeenCalledWith(223);
});

it('draws unfinished links near GitHub’s size limit without rescanning them', async () => {
  for (const part of ['[', '[a](']) {
    const spent: number[] = [];
    for (let run = 0; run < 3; run++) {
      const before = process.cpuUsage();
      await draw(part.repeat(64_000 / part.length));
      const { user, system } = process.cpuUsage(before);
      spent.push((user + system) / 1_000);
    }
    expect(Math.min(...spent)).toBeLessThan(1_500);
  }
  await draw('[route](https://github.com/o/r/blob/main/app/[id]/page.tsx)');
  const link = all('Text').find((node) => node.props.accessibilityRole === 'link');
  expect(link?.props.children).toBe('route');
});
