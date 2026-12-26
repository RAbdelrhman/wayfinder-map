export type TicketImage = { src: string; alt: string; index: number };
/** One table cell: text (inline Markdown) and images, in order. */
export type Cell = (string | TicketImage)[];
export type Block =
  | { kind: 'heading' | 'text' | 'code'; text: string }
  | { kind: 'gap' }
  | { kind: 'image'; image: TicketImage }
  | { kind: 'table'; head: Cell[] | null; rows: Cell[][] };

/*
 * Anyone can comment on a public ticket, so everything here has to stay quick on 65,536 hostile characters, GitHub's
 * limit. Text is walked once with bounded look-ahead instead of matched with patterns that rescan it.
 */
/** What one text may draw. Past these, a table shows as its source and an image as its Markdown. */
const MAX_CELLS = 3_000;
/** What a table costs besides its cells, so thousands of tiny ones run out too. */
const TABLE_COST = 20;
const MAX_IMAGES = 100;
const MAX_TAG = 4_000;
const MAX_ADDRESS = 2_000;
/** Brackets inside brackets in an address, the limit GitHub's own Markdown has. */
const MAX_DEEP = 32;

/** Tags GitHub uses only to place an image; the app has no use for them. */
const LAYOUT = new Set(['p', 'div', 'center', 'picture', 'source', 'figure', 'figcaption', 'a']);
const FENCE = /^\s*(`{3,}|~{3,})/;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, dec: string, hex: string, name: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export type Tag = { name: string; closing: boolean; raw: string; start: number; end: number };
function tagAt(text: string, start: number): Tag | null {
  const open = /<(\/?)([a-z][a-z\d]*)(?=[\s/>])/iy;
  open.lastIndex = start;
  const match = open.exec(text);
  if (!match) return null;
  const stop = /[<>"']/g;
  let at = open.lastIndex;
  for (;;) {
    stop.lastIndex = at;
    const mark = stop.exec(text);
    // A `<` outside quotes starts another tag, so this one never closed.
    if (!mark || mark[0] === '<' || mark.index - start > MAX_TAG) return null;
    at = mark.index + 1;
    if (mark[0] === '>') return { name: (match[2] ?? '').toLowerCase(), closing: !!match[1], raw: text.slice(start, at), start, end: at };
    at = text.indexOf(mark[0], at) + 1;
    if (!at) return null;
  }
}
/** The complete HTML tags in `text`, in order. */
export function tagsIn(text: string): Tag[] {
  const tags: Tag[] = [];
  for (let at = text.indexOf('<'); at >= 0; ) {
    const tag = tagAt(text, at);
    if (tag) tags.push(tag);
    at = text.indexOf('<', tag ? tag.end : at + 1);
  }
  return tags;
}
export function attribute(tag: string, name: string): string {
  const found = new RegExp(`\\s${name}\\s{0,9}=\\s{0,9}(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return decodeEntities(found?.[1] ?? found?.[2] ?? found?.[3] ?? '');
}
function withoutLayout(text: string): string {
  let kept = '';
  let from = 0;
  for (const tag of tagsIn(text)) {
    if (!LAYOUT.has(tag.name)) continue;
    kept += text.slice(from, tag.start);
    from = tag.end;
  }
  return kept + text.slice(from);
}
function withoutComments(text: string): string {
  let kept = '';
  let from = 0;
  for (;;) {
    const start = text.indexOf('<!--', from);
    const end = start < 0 ? -1 : text.indexOf('-->', start + 4);
    if (end < 0) return kept + text.slice(from);
    kept += text.slice(from, start);
    from = end + 3;
  }
}

type Found = { src: string; alt: string; link: string; end: number };
/** Finds the images in one piece of text. It remembers what it looked up, so repeated openings cost nothing more. */
function imageReader(text: string) {
  let bracket = -1;
  /** The first unescaped `]` from `from` on; -1 when there is none. */
  const closing = (from: number) => {
    for (let at = from; bracket < from; ) {
      const next = text.indexOf(']', at);
      let slashes = 0;
      while (next > 0 && text[next - 1 - slashes] === '\\') slashes++;
      if (next < 0) bracket = text.length;
      else if (slashes % 2 === 0) bracket = next;
      at = next + 1;
    }
    return bracket < text.length ? bracket : -1;
  };
  const addresses = new Map<number, { address: string; end: number } | null>();
  /** `(address "title")` at `start`. Brackets inside the address have to balance. */
  const address = (start: number) => {
    const known = addresses.get(start);
    if (known !== undefined) return known;
    const read = () => {
      if (text[start] !== '(') return null;
      const space = /\s{0,9}/y;
      const skip = (at: number) => {
        space.lastIndex = at;
        space.exec(text);
        return space.lastIndex;
      };
      const from = skip(start + 1);
      const angled = text[from] === '<';
      const stop = angled ? /[<>\n]/g : /[\s()<>]/g;
      stop.lastIndex = angled ? from + 1 : from;
      let deep = 0;
      let mark = stop.exec(text);
      for (; mark && mark.index - start < MAX_ADDRESS; mark = stop.exec(text)) {
        if (mark[0] === '(' && deep < MAX_DEEP) deep++;
        else if (mark[0] !== ')' || deep-- === 0) break;
      }
      if (!mark || mark.index - start >= MAX_ADDRESS || (angled && mark[0] !== '>')) return null;
      const found = text.slice(angled ? from + 1 : from, mark.index);
      let at = skip(angled ? mark.index + 1 : mark.index);
      const quote = text[at];
      if (quote === '"' || quote === "'") {
        const end = text.indexOf(quote, at + 1);
        if (end < 0) return null;
        at = skip(end + 1);
      }
      return found && text[at] === ')' ? { address: decodeEntities(found), end: at + 1 } : null;
    };
    const result = read();
    addresses.set(start, result);
    return result;
  };
  const markdown = (at: number): Found | null => {
    const close = closing(at + 2);
    const to = close < 0 ? null : address(close + 1);
    return to && { src: to.address, alt: text.slice(at + 2, close).replace(/\\(.)/g, '$1').trim(), link: '', end: to.end };
  };
  const html = (at: number): Found | null => {
    const tag = tagAt(text, at);
    const src = tag?.name === 'img' && !tag.closing ? attribute(tag.raw, 'src') : '';
    return tag && src ? { src, alt: attribute(tag.raw, 'alt').trim(), link: '', end: tag.end } : null;
  };
  return (at: number): Found | null => {
    if (text[at] === '!') return markdown(at);
    if (text[at] === '[') {
      const image = markdown(at + 1);
      const to = image && text[image.end] === ']' ? address(image.end + 1) : null;
      return image && to && { ...image, link: to.address, end: to.end };
    }
    const anchor = tagAt(text, at);
    if (anchor?.name !== 'a') return html(at);
    const space = /\s{0,99}/y;
    space.lastIndex = anchor.end;
    space.exec(text);
    const image = html(space.lastIndex);
    if (!image) return null;
    space.lastIndex = image.end;
    space.exec(text);
    const close = tagAt(text, space.lastIndex);
    return close?.name === 'a' && close.closing ? { ...image, link: attribute(anchor.raw, 'href'), end: close.end } : null;
  };
}

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  const inner = line.trim().replace(/^\|/, '');
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '\\' && inner[i + 1] === '|') cell += inner[++i];
    else if (inner[i] === '|') {
      cells.push(cell);
      cell = '';
    } else cell += inner[i];
  }
  cells.push(cell);
  if (cells.length > 1 && !cells.at(-1)?.trim()) cells.pop();
  return cells.map((text) => text.trim().replace(/<br\s*\/?>/gi, '\n'));
}
/** How many columns the line under a table's header names; 0 when it is not such a line. */
function columns(line: string): number {
  if (!line.includes('-')) return 0;
  const cells = splitRow(line);
  return cells.every((cell) => /^:?-+:?$/.test(cell)) ? cells.length : 0;
}

const BREAKS = new Set(['p', 'li', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre']);
const WRAPS: Record<string, string> = { b: '**', strong: '**', code: '`' };
/** What an HTML cell says, as the inline Markdown the app already draws. */
function htmlText(html: string): string {
  const parts: string[] = [];
  const opened = new Map<string, { at: number; href: string }>();
  const say = (text: string) =>
    parts.push(decodeEntities(text.replace(/^[ \t]*(?:`{3,}|~{3,}).*$/gm, '').replace(/\s+/g, (space) => (/\n[^\n]*\n/.test(space) ? '\n' : ' '))));
  let from = 0;
  for (const { name, closing, raw, start, end } of tagsIn(html)) {
    say(html.slice(from, start));
    from = end;
    const wrap = WRAPS[name];
    if (name === 'br' || (closing && BREAKS.has(name))) parts.push('\n');
    else if (name === 'li') parts.push('• ');
    else if (wrap || name === 'a') {
      const open = opened.get(name);
      if (!closing) opened.set(name, { at: parts.length, href: attribute(raw, 'href') });
      else if (open) {
        opened.delete(name);
        const label = parts.splice(open.at).join('').trim();
        const href = open.href.replace(/[()\s]/g, (c) => ({ '(': '%28', ')': '%29' })[c] ?? '%20');
        parts.push(!label ? '' : wrap ? `${wrap}${label}${wrap}` : href ? `[${label.replace(/\*\*|`/g, '')}](${href})` : label);
      }
    }
  }
  say(html.slice(from));
  return parts.join('').split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

/** The rows of an HTML table with spans filled in, or null when it needs more than `most` cells. */
function htmlRows(html: string, most: number): { rows: string[][]; header: boolean; caption: string } | null {
  const rows: { cells: string[]; header: boolean }[] = [];
  const carried: number[] = [];
  let open: { from: number; header: boolean; span: number; down: number } | null = null;
  let caption = '';
  let captionFrom = -1;
  let depth = 0;
  let inHead = false;
  let used = 0;
  const place = (cell: string, down: number) => {
    const row = rows.at(-1);
    if (!row) return;
    while ((carried[row.cells.length] ?? 0) > 0 && used++ < most) {
      carried[row.cells.length]! -= 1;
      row.cells.push('');
    }
    carried[row.cells.length] = down;
    row.cells.push(cell);
    used++;
  };
  const close = (at: number) => {
    if (!open) return;
    const row = rows.at(-1);
    if (row) row.header = row.header && open.header;
    place(html.slice(open.from, at), open.down);
    for (let i = 1; i < open.span; i++) place('', open.down);
    open = null;
  };
  for (const { name, closing, raw, start, end } of tagsIn(html)) {
    if (used > most) return null;
    if (name === 'table') {
      depth += closing ? -1 : 1;
      if (depth === 0) close(start);
      continue;
    }
    if (depth !== 1) continue; // A table inside a cell reads as that cell's text.
    if (name === 'caption') {
      if (!closing) captionFrom = end;
      else if (captionFrom >= 0 && !caption) caption = htmlText(html.slice(captionFrom, start));
      continue;
    }
    if (!['thead', 'tbody', 'tfoot', 'tr', 'td', 'th'].includes(name)) continue;
    close(start);
    if (name === 'thead') inHead = !closing;
    else if (name === 'tr' && !closing) rows.push({ cells: [], header: true });
    else if ((name === 'td' || name === 'th') && !closing) {
      if (!rows.length) rows.push({ cells: [], header: true });
      const span = (attr: string) => Math.min(20, Math.max(1, Number(attribute(raw, attr)) || 1));
      open = { from: end, header: name === 'th' || inHead, span: span('colspan'), down: span('rowspan') - 1 };
    }
  }
  const filled = rows.filter((row) => row.cells.length);
  const width = filled.reduce((most, row) => Math.max(most, row.cells.length), 0);
  if (used > most || width * filled.length > most) return null;
  return {
    rows: filled.map((row) => Array.from({ length: width }, (_, i) => row.cells[i] ?? '')),
    header: filled[0]?.header ?? false,
    caption,
  };
}

/** Ticket Markdown as blocks to draw, and its images in reading order. */
export function ticketText(source: string): { blocks: Block[]; images: TicketImage[] } {
  const body = withoutComments(source.replace(/\r/g, ''));
  const blocks: Block[] = [];
  const images: TicketImage[] = [];
  let cellsLeft = MAX_CELLS;

  /** Text and images in order. `clean` turns the text between images into what is shown. */
  const pieces = (text: string, clean: (text: string) => string): Cell => {
    const cell: Cell = [];
    let before = '';
    let from = 0;
    const flush = () => {
      const shown = clean(before);
      if (shown) cell.push(shown);
      before = '';
    };
    const read = imageReader(text);
    const unclosed = new Set<number>();
    // Code comes first, so an image written as code stays code.
    const special = /`+|!\[|\[!\[|<(?=(?:a|img)\b)/gi;
    for (let match = special.exec(text); match && images.length < MAX_IMAGES; match = special.exec(text)) {
      const at = match.index;
      const ticks = match[0].length;
      if (match[0][0] === '`') {
        if (unclosed.has(ticks)) continue;
        const run = /`+/g;
        run.lastIndex = special.lastIndex;
        let end = run.exec(text);
        while (end && end[0].length !== ticks) end = run.exec(text);
        if (end) special.lastIndex = run.lastIndex;
        else unclosed.add(ticks);
        continue;
      }
      const found = read(at);
      if (!found) {
        special.lastIndex = at + 1;
        continue;
      }
      before += text.slice(from, at);
      flush();
      from = special.lastIndex = found.end;
      const image = { src: found.src, alt: found.alt, index: images.length };
      images.push(image);
      cell.push(image);
      // The picture enlarges when tapped, so a link around it to somewhere else is kept as text.
      if (/^https?:\/\/\S+$/.test(found.link) && found.link !== found.src) before = ` ${found.link} `;
    }
    before += text.slice(from);
    flush();
    return cell;
  };
  const markdownCell = (cell: string) => pieces(cell, (text) => text.trim());

  const line = (text: string) => {
    if (!text.trim()) {
      blocks.push({ kind: 'gap' });
      return;
    }
    const heading = /^#{1,6}\s+(.+)/.exec(text);
    const cell = pieces(heading?.[1] ?? text, (part) => part);
    const pictured = cell.some((piece) => typeof piece !== 'string') || !withoutLayout(text).trim();
    for (const piece of cell) {
      if (typeof piece !== 'string') blocks.push({ kind: 'image', image: piece });
      else {
        const shown = pictured ? withoutLayout(piece).trim() : piece;
        // A list marker or a separator left alone beside an image says nothing.
        if (!pictured || /[^\s\-*+|>]/.test(shown.replace(/^\d+[.)]$/, '')))
          blocks.push({ kind: heading ? 'heading' : 'text', text: shown });
      }
    }
  };

  // Where each <table> ends, matched up in one pass, and the <img> tags that run over a line end.
  const tableEnds = new Map<number, number>();
  const longImages: Tag[] = [];
  const openTables: number[] = [];
  for (const tag of tagsIn(body)) {
    if (tag.name === 'table') {
      if (!tag.closing) openTables.push(tag.start);
      else {
        const start = openTables.pop();
        if (start !== undefined) tableEnds.set(start, tag.end);
      }
    } else if (tag.name === 'img' && tag.raw.includes('\n') && !tag.raw.includes('\n\n') && attribute(tag.raw, 'src')) longImages.push(tag);
  }

  // Both remember the last answer, so asking again from further along the same line costs nothing.
  let lineFrom = 0;
  let lineTo = -1;
  const lineEnd = (at: number) => {
    if (at < lineFrom || at > lineTo) {
      const end = body.indexOf('\n', at);
      lineFrom = at;
      lineTo = end < 0 ? body.length : end;
    }
    return lineTo;
  };
  const marks = /`|<table\b/gi;
  let mark = marks.exec(body);
  /** The first table from `at` that starts before `end` and outside inline code. */
  const nextTable = (at: number, end: number): { start: number; end: number } | null => {
    if (cellsLeft < TABLE_COST) return null;
    for (let from = at; ; ) {
      if (mark && mark.index < from) {
        marks.lastIndex = from;
        mark = marks.exec(body);
      }
      if (!mark || mark.index >= end) return null;
      const start = mark.index;
      if (mark[0] !== '`') {
        const close = tableEnds.get(start);
        return close === undefined ? null : { start, end: close };
      }
      const close = body.indexOf('`', start + 1);
      from = close >= 0 && close < end ? close + 1 : start + 1;
    }
  };
  const drawTable = (html: string) => {
    const table = htmlRows(html, cellsLeft - TABLE_COST);
    if (!table) {
      for (const row of html.split('\n')) blocks.push({ kind: 'text', text: row });
      return;
    }
    cellsLeft -= TABLE_COST + table.rows.length * (table.rows[0]?.length ?? 0);
    if (!table.rows.length) return;
    if (table.caption) blocks.push({ kind: 'text', text: table.caption });
    const cells = table.rows.map((row) => row.map((cell) => pieces(cell, htmlText)));
    blocks.push({ kind: 'table', head: table.header ? (cells.shift() ?? null) : null, rows: cells });
  };
  let fence = '';
  let nextImage = 0;
  for (let at = 0; at <= body.length; ) {
    let end = lineEnd(at);
    let text = body.slice(at, end);
    const mark = FENCE.exec(text)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !text.trim().slice(mark.length)) fence = '';
      else blocks.push(text.trim() ? { kind: 'code', text } : { kind: 'gap' });
      at = end + 1;
      continue;
    }
    if (mark) {
      fence = mark;
      at = end + 1;
      continue;
    }

    // Always forward from the end of the last table: a line can hold thousands of them.
    const from = at;
    for (let table = nextTable(at, end); table; table = nextTable(at, end)) {
      if (body.slice(at, table.start).trim()) line(body.slice(at, table.start));
      drawTable(body.slice(table.start, table.end));
      at = table.end;
      end = lineEnd(at);
    }
    if (at > from) {
      text = body.slice(at, end);
      if (!text.trim()) {
        at = end + 1;
        continue;
      }
      if (FENCE.test(text)) continue;
    }

    const under = text.includes('|') && end < body.length ? columns(body.slice(end + 1, lineEnd(end + 1))) : 0;
    const head = under ? splitRow(text) : [];
    if (under && head.length === under) {
      const rows: string[] = [];
      let next = lineEnd(end + 1) + 1;
      while (next <= body.length) {
        const row = body.slice(next, lineEnd(next));
        if (!row.trim() || FENCE.test(row) || /^\s{0,3}(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|<table\b)/i.test(row)) break;
        rows.push(row);
        next = lineEnd(next) + 1;
      }
      const cost = TABLE_COST + under * (rows.length + 1);
      if (cost > cellsLeft) for (const row of body.slice(at, next - 1).split('\n')) blocks.push({ kind: 'text', text: row });
      else {
        cellsLeft -= cost;
        blocks.push({
          kind: 'table',
          head: head.map(markdownCell),
          rows: rows.map((row) => {
            const cells = splitRow(row);
            return head.map((_, column) => markdownCell(cells[column] ?? ''));
          }),
        });
      }
      at = next;
      continue;
    }

    // GitHub reads an <img> tag that runs over several lines as one.
    for (let image = longImages[nextImage]; image && image.start < end; image = longImages[++nextImage])
      if (image.start >= at && image.end > end) end = lineEnd(image.end);
    text = body.slice(at, end).replace(/\n/g, ' ');
    line(text);
    at = end + 1;
  }
  return { blocks, images };
}

/** The longest line in a cell. Columns stop growing long before 300 characters, so no more is read. */
const length = (cell: Cell) =>
  cell.reduce((most, piece) =>
    typeof piece === 'string'
      ? piece.slice(0, 300).replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').split('\n')
          .reduce((longest, part) => Math.max(longest, part.length), most)
      : Math.max(most, 18), 0);

/** Column widths for a table. One that cannot fit scrolls, and its first column is held; one or two columns wrap to fit. */
export function tableLayout(head: Cell[] | null, rows: Cell[][], available: number, fontScale: number): { widths: number[]; scrolls: boolean } {
  const all = head ? [head, ...rows] : rows;
  const wanted = (all[0] ?? []).map((_, column) => {
    const text = all.reduce((most, row) => Math.max(most, length(row[column] ?? [])), 0);
    return Math.min(200, Math.max(96, text * 7 + 26)) * fontScale;
  });
  const total = wanted.reduce((sum, width) => sum + width, 0);
  if (wanted.length <= 2 || total <= available)
    return { widths: wanted.map((width) => (width * available) / (total || 1)), scrolls: false };
  const held = Math.min(wanted[0] ?? 0, 116 * fontScale, available * 0.4);
  return { widths: [held, ...wanted.slice(1)], scrolls: true };
}
