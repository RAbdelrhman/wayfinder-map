import { describe, expect, it } from 'vitest';
import { tableLayout, ticketText } from './ticketText';

const image = (src: string, alt: string, index = 0) => ({ src, alt, index });
const table = (body: string) => {
  const block = ticketText(body).blocks.find(({ kind }) => kind === 'table');
  return block?.kind === 'table' ? { head: block.head, rows: block.rows } : null;
};

describe('images', () => {
  it.each<[string, string, string, string?]>([
    ['Markdown', '![A shot](https://x.dev/a.png)', 'A shot'],
    ['balanced brackets in the address', '![A shot](https://x.dev/a_(1).png)', 'A shot', 'https://x.dev/a_(1).png'],
    ['an address in angle brackets', '![A shot](<https://x.dev/a b.png>)', 'A shot', 'https://x.dev/a b.png'],
    ['a title', '![A shot](https://x.dev/a.png "Big one")', 'A shot'],
    ['an img tag', '<img width="1206" alt="A > shot" src="https://x.dev/a.png" />', 'A > shot'],
    ['unquoted attributes', '<IMG src=https://x.dev/a.png>', ''],
    ['an img tag over several lines', '<img\n  alt="A shot"\n  src="https://x.dev/a.png">', 'A shot'],
    ['a centred paragraph', '<p align="center">\n<img src="https://x.dev/a.png" alt="A shot">\n</p>', 'A shot'],
    ['a link to itself', '[![A shot](https://x.dev/a.png)](https://x.dev/a.png)', 'A shot'],
    ['a list item', '- ![A shot](https://x.dev/a.png)', 'A shot'],
  ])('reads %s', (_name, body, alt, src = 'https://x.dev/a.png') => {
    expect(ticketText(body)).toEqual({ blocks: [{ kind: 'image', image: image(src, alt) }], images: [image(src, alt)] });
  });

  it('keeps the text around an image and counts images in order', () => {
    const { blocks, images } = ticketText('Before ![one](https://x.dev/1.png) and\n[![two](https://x.dev/2.png)](https://x.dev/page)');
    expect(blocks).toEqual([
      { kind: 'text', text: 'Before' }, { kind: 'image', image: image('https://x.dev/1.png', 'one') }, { kind: 'text', text: 'and' },
      { kind: 'image', image: image('https://x.dev/2.png', 'two', 1) }, { kind: 'text', text: 'https://x.dev/page' },
    ]);
    expect(images).toHaveLength(2);
  });

  it.each(['Use an <img tag here\nor there\n\nand > this', 'An <img\nwidth="3">\nwithout a source', '![never closed\n(https://x.dev/a.png)'])('leaves the lines of %j apart', (body) => {
    const { blocks, images } = ticketText(body);
    expect(images).toEqual([]);
    expect(blocks.map((block) => ('text' in block ? block.text : ''))).toEqual(body.split('\n'));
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

  it('reads several tables on one line, and pairs backticks only within the text around them', () => {
    const one = (cell: string) => `<table><tr><td>${cell}</td></tr></table>`;
    const drawn = (body: string) => ticketText(body).blocks.map((block) => (block.kind === 'table' ? block.rows : 'text' in block ? block.text : block.kind));
    expect(drawn(`a ${one('b')} c ${one('d')} e\nf`)).toEqual(['a ', [[['b']]], ' c ', [[['d']]], ' e', 'f']);
    expect(drawn(`${one('a ` b')}${one('c')} \``)).toEqual([[[['a ` b']]], [[['c']]], ' `']);
    expect(drawn(`${one('a\n')}\`${one('b')}\` ${one('c')}`)).toEqual([[[['a']]], `\`${one('b')}\` `, [[['c']]]]);
    expect(drawn(`${one('a')}\`\`\`\n# b\n\`\`\`\n# c`)).toEqual([[[['a']]], '# b', 'c']);
    expect(drawn(`${one('a')} b | c\n|---|---|\n| d | e |`)).toEqual([[[['a']]], [[['d'], ['e']]]]);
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
});

describe('hostile text', () => {
  const SIZE = 64_000;
  const fill = (part: string, size = SIZE) => part.repeat(Math.ceil(size / part.length)).slice(0, size);
  const cellsIn = (body: string) => {
    const { blocks, images } = ticketText(body);
    const tables = blocks.flatMap((block) => (block.kind === 'table' ? [[...(block.head ? [block.head] : []), ...block.rows]] : []));
    for (const rows of tables) tableLayout(null, rows, 300, 1);
    return { cells: tables.reduce((sum, rows) => sum + rows.length * (rows[0]?.length ?? 0), 0), tables: tables.length, images: images.length, blocks };
  };
  const grid = (columns: number, rows: number) => `${'|'.repeat(columns + 1)}\n${'|-'.repeat(columns)}|\n${'|\n'.repeat(rows)}`;
  const inCell = (part: string) => `<table><tr><td>${fill(part)}</td></tr></table>`;
  const runs = Array.from({ length: 350 }, (_, n) => '`'.repeat(n + 1)).join(' ');

  // Processor time, best of three: a busy machine does not count against it. Text that is rescanned took 1 to 30 seconds.
  const spent = (body: string) => Math.min(...[1, 2, 3].map(() => {
    const before = process.cpuUsage();
    cellsIn(body);
    const { user, system } = process.cpuUsage(before);
    return (user + system) / 1_000;
  }));

  it.each([
    '`<table></table>', '`<table></table>` ', '<table></table>', '<table></table> x ', '<table><caption>a</caption></table>`', '<table><tr><td>a</table>`',
    '<table></table>![a](b)<!-- c -->', '<table></table><img src=a><!--', '`a` <table>', '</table>`<table>',
  ])('reads one line of %j in time that grows with its length', (part) => {
    const [small, large] = [spent(fill(part, SIZE / 4)), spent(fill(part))];
    expect(large).toBeLessThan(1_000);
    // Four times the text: about 4 when read once, about 16 when rescanned. Below 15 ms the clock is too coarse to say.
    expect(large / Math.max(small, 15)).toBeLessThan(10);
  });

  it.each([
    ...['![', '[![', '![a](', '![\\', '<img\n', '<img ', '<img "', '<a ', '<a><img ', '<table>\n', '<table ', '<caption ', '<!--', '<p ', '<p><div><b>', '`` ` ', ' ', '\n']
      .map((part) => [JSON.stringify(part), fill(part)]),
    ...['<a>', '<li ', '<b> ', '<b', '\n', ' \n`', '<caption>', '&nbsp;'].map((part) => [`${JSON.stringify(part)} in a cell`, inCell(part)]),
    ['backticks in runs of every length', runs],
    ['a blank line under a header', `a|b\n${fill(' ')}x`],
    ['brackets in a table', `|${fill('[')}|b|\n|-|-|\n`],
    ['a table of short rows', grid(1_000, 30_000)],
    ['spanning cells', `<table>${fill('<tr><td colspan=20>')}</table>`],
  ] as [string, string][])('reads %s in one pass', (_name, body) => {
    expect(spent(body)).toBeLessThan(1_000);
  });

  it.each([
    ['1.5 KB of short rows', grid(300, 300)],
    ['5 KB of short rows', grid(1_000, 1_000)],
    ['spanning columns', `<table>${'<tr><td colspan=20>x'.repeat(2_000)}</table>`],
    ['spanning rows', `<table>${'<tr><td rowspan=20 colspan=20>x'.repeat(1_000)}</table>`],
    ['one long HTML row over many short ones', `<table><tr>${'<td>x'.repeat(1_000)}${'<tr><td>x'.repeat(1_000)}</table>`],
  ])('shows a table past the limit as its source: %s', (_name, body) => {
    const { tables, blocks } = cellsIn(body);
    expect(tables).toBe(0);
    expect(blocks.map((block) => ('text' in block ? block.text : '')).join('\n').trim()).toBe(body.trim());
  });

  it('shares one limit between all the tables, and limits images', () => {
    for (const body of [fill('a|b\n-|-\n\n'), fill('<table><tr><td>x</table>\n'), fill(`${grid(10, 20)}\n`)]) {
      const { cells, tables } = cellsIn(body);
      expect(tables).toBeGreaterThan(5);
      expect(tables).toBeLessThanOrEqual(150);
      expect(cells).toBeLessThanOrEqual(3_000);
    }
    expect(cellsIn(fill('![](a)')).images).toBe(100);
  });

  it('counts empty tables toward the limit', () => {
    const { tables, blocks } = cellsIn(`${'<table></table>\n'.repeat(150)}a|b\n-|-\n`);
    expect(tables).toBe(0);
    expect(blocks.at(-2)).toEqual({ kind: 'text', text: '-|-' });
  });

  it('draws a large real table', () => {
    const rows = Array.from({ length: 200 }, (_, n) => `| ${n} | a | b | c | d | e | f | g | h | i |`).join('\n');
    expect(cellsIn(`|n|a|b|c|d|e|f|g|h|i|\n${'|-'.repeat(10)}|\n${rows}`)).toMatchObject({ tables: 1, cells: 2_010 });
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
