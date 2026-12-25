import { describe, expect, it } from 'vitest';
import { tableLayout, ticketText } from './ticketText';

const image = (src: string, alt: string, index = 0) => ({ src, alt, index });
const table = (body: string) => {
  const block = ticketText(body).blocks.find(({ kind }) => kind === 'table');
  return block?.kind === 'table' ? { head: block.head, rows: block.rows } : null;
};

describe('images', () => {
  it.each([
    ['Markdown', '![A shot](https://x.dev/a.png)', 'A shot'],
    ['a title', '![A shot](https://x.dev/a.png "Big one")', 'A shot'],
    ['an img tag', '<img width="1206" alt="A > shot" src="https://x.dev/a.png" />', 'A > shot'],
    ['unquoted attributes', '<IMG src=https://x.dev/a.png>', ''],
    ['an img tag over several lines', '<img\n  alt="A shot"\n  src="https://x.dev/a.png">', 'A shot'],
    ['a centred paragraph', '<p align="center">\n<img src="https://x.dev/a.png" alt="A shot">\n</p>', 'A shot'],
    ['a link to itself', '[![A shot](https://x.dev/a.png)](https://x.dev/a.png)', 'A shot'],
    ['a list item', '- ![A shot](https://x.dev/a.png)', 'A shot'],
  ])('reads %s', (_name, body, alt) => {
    expect(ticketText(body)).toEqual({ blocks: [{ kind: 'image', image: image('https://x.dev/a.png', alt) }], images: [image('https://x.dev/a.png', alt)] });
  });

  it('keeps the text around an image and counts images in order', () => {
    const { blocks, images } = ticketText('Before ![one](https://x.dev/1.png) and\n[![two](https://x.dev/2.png)](https://x.dev/page)');
    expect(blocks).toEqual([
      { kind: 'text', text: 'Before' }, { kind: 'image', image: image('https://x.dev/1.png', 'one') }, { kind: 'text', text: 'and' },
      { kind: 'image', image: image('https://x.dev/2.png', 'two', 1) }, { kind: 'text', text: 'https://x.dev/page' },
    ]);
    expect(images).toHaveLength(2);
  });

  it('leaves images and tables written as code alone', () => {
    const { blocks, images } = ticketText('Write `![a](https://x.dev/a.png)` or `<table>`\n```md\n![a](https://x.dev/a.png)\n| a | b |\n|---|---|\n```\nAfter');
    expect(images).toEqual([]);
    expect(blocks.map(({ kind }) => kind)).toEqual(['text', 'code', 'code', 'code', 'text']);
  });
});

describe('tables', () => {
  it('reads a Markdown table, its links, escaped pipes, short and long rows', () => {
    const { blocks } = ticketText('Intro\n| Name | See |\n|:--|--:|\n| a \\| b | [doc](https://x.dev) |\n| only |\n| x | y | z |\n\nOutro');
    expect(blocks.map(({ kind }) => kind)).toEqual(['text', 'table', 'gap', 'text']);
    expect(blocks[1]).toEqual({ kind: 'table', head: [['Name'], ['See']], rows: [[['a | b'], ['[doc](https://x.dev)']], [['only'], []], [['x'], ['y']]] });
  });

  it('puts images inside cells', () => {
    expect(table('| Light | Dark |\n|---|---|\n| ![l](https://x.dev/l.png) | see <img src="https://x.dev/d.png" alt="d"> |')?.rows)
      .toEqual([[[image('https://x.dev/l.png', 'l')], ['see', image('https://x.dev/d.png', 'd', 1)]]]);
  });

  it('reads an HTML table with markup in its cells and keeps the text after it', () => {
    const body = '<table>\n<thead><tr><th>Name</th><th>What</th></tr></thead>\n<tr><td>\n\n<b>One</b> &amp; <code>two</code>\n\n</td><td>line<br>next <a href="https://x.dev/a_(b)">docs</a></td></tr>\n<tr><td colspan="2"><img src="https://x.dev/a.png" alt="a"></td></tr>\n</table> tail\nAfter';
    const { blocks } = ticketText(body);
    expect(blocks).toEqual([
      { kind: 'table', head: [['Name'], ['What']], rows: [[['**One** & `two`'], ['line\nnext [docs](https://x.dev/a_%28b%29)']], [[image('https://x.dev/a.png', 'a')], []]] },
      { kind: 'text', text: ' tail' }, { kind: 'text', text: 'After' },
    ]);
  });

  it('lines columns up under a cell that spans rows, and reads unclosed tags', () => {
    expect(table('<table><tr><td rowspan=2>a<td>b<tr><td>c</table>')).toEqual({ head: null, rows: [[['a'], ['b']], [[], ['c']]] });
  });

  it.each(['a | b\nnot a table', '<table><tr><td>never closed', 'Title\n---', '| a | b |\n|---|'])('does not make a table of %j', (body) => {
    expect(table(body)).toBeNull();
  });

  it('stays quick on long and hostile text', () => {
    const started = Date.now();
    ticketText('`'.repeat(5_000) + '<img '.repeat(2_000) + '\n' + '[!['.repeat(2_000) + '\n' + '| a | b |\n|---|---|\n' + '| 1 | 2 |\n'.repeat(2_000));
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('tableLayout', () => {
  const row = (...cells: string[]) => cells.map((cell) => [cell]);
  const sum = (widths: number[]) => Math.round(widths.reduce((a, b) => a + b, 0));
  it('fills the frame when the table fits and wraps two columns however long', () => {
    for (const cells of [row('a', 'b', 'c'), row('a'.repeat(90), 'b'.repeat(90))]) {
      const layout = tableLayout(null, [cells], 320, 1);
      expect(layout.scrolls).toBe(false);
      expect(sum(layout.widths)).toBe(320);
    }
  });
  it('scrolls a wide table and never gives the held column most of a small screen', () => {
    const { widths, scrolls } = tableLayout(row('a'.repeat(40), 'b', 'c', 'd'), [], 286, 1.8);
    expect(scrolls).toBe(true);
    expect(widths[0]).toBeLessThanOrEqual(286 * 0.4);
    expect(sum(widths)).toBeGreaterThan(286);
  });
});
