export type TicketImage = { src: string; alt: string; index: number };
/** One table cell: text (inline Markdown) and images, in order. */
export type Cell = (string | TicketImage)[];
export type Block =
  | { kind: 'heading' | 'text' | 'code'; text: string }
  | { kind: 'gap' }
  | { kind: 'image'; image: TicketImage }
  | { kind: 'table'; head: Cell[] | null; rows: Cell[][] };

const TAG = String.raw`(?:"[^"]*"|'[^']*'|[^>"'])*>`;
const MD_IMAGE = String.raw`!\[((?:\\.|[^\]\\])*)\]\(\s*<?([^\s<>)]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)`;
// Code first, so an image written as code stays code.
const IMAGES = new RegExp(
  [
    '(`+)(?!`)[^\\n]*?[^`\\n]\\1(?!`)',
    `\\[${MD_IMAGE}\\]\\(([^\\s)]+)\\)`,
    MD_IMAGE,
    `<a\\b(${TAG})\\s*(<img\\b${TAG})\\s*</a>`,
    `(<img\\b${TAG})`,
  ].join('|'),
  'gi',
);
/** Tags GitHub uses only to place an image; the app has no use for them. */
const LAYOUT = /<\/?(?:p|div|center|picture|source|figure|figcaption|a)\b[^>]*>/gi;
const FENCE = /^\s*(`{3,}|~{3,})/;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, dec: string, hex: string, name: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}
export function attribute(tag: string, name: string): string {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return decodeEntities(found?.[1] ?? found?.[2] ?? found?.[3] ?? '');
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

/** What an HTML cell says, as the inline Markdown the app already draws. */
function htmlText(html: string): string {
  return decodeEntities(
    html
      .replace(/^\s*(?:`{3,}|~{3,}).*$/gm, '')
      .replace(/\n\s*\n/g, '<br>')
      .replace(/\s+/g, ' ')
      .replace(/<br\s*\/?>|<\/(?:p|li|div|h[1-6]|pre)>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '• ')
      .replace(/<(b|strong)>\s*([^<]+?)\s*<\/\1>/gi, '**$2**')
      .replace(/<code>([^<]+)<\/code>/gi, '`$1`')
      .replace(new RegExp(`<a\\b(${TAG})([\\s\\S]*?)</a>`, 'gi'), (_whole, tag: string, label: string) => {
        const text = label.replace(/<[^>]*>/g, '').trim();
        const href = attribute(tag, 'href').replace(/[()\s]/g, (c) => ({ '(': '%28', ')': '%29' })[c] ?? '%20');
        return href && text ? `[${text}](${href})` : text;
      })
      .replace(/<\/?[a-z][^>]*>/gi, ''),
  )
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Ticket Markdown as blocks to draw, and its images in reading order. */
export function ticketText(body: string): { blocks: Block[]; images: TicketImage[] } {
  const blocks: Block[] = [];
  const images: TicketImage[] = [];

  /** Text and images in order. `clean` turns the text between images into what is shown. */
  const pieces = (source: string, clean: (text: string) => string): Cell => {
    const cell: Cell = [];
    let text = '';
    let from = 0;
    const flush = () => {
      const shown = clean(text);
      if (shown) cell.push(shown);
      text = '';
    };
    for (const match of source.matchAll(IMAGES)) {
      const [whole, code, linkedAlt, linkedSrc, linkedTo, alt, src, anchor, anchored, tag] = match;
      text += source.slice(from, match.index);
      from = match.index + whole.length;
      if (code) {
        text += whole;
        continue;
      }
      const html = anchored ?? tag;
      const image = {
        src: html ? attribute(html, 'src') : decodeEntities(linkedSrc ?? src ?? ''),
        alt: (html ? attribute(html, 'alt') : (linkedAlt ?? alt ?? '').replace(/\\(.)/g, '$1')).trim(),
        index: images.length,
      };
      const link = linkedTo ?? (anchor ? attribute(anchor, 'href') : '');
      if (image.src) {
        flush();
        images.push(image);
        cell.push(image);
      }
      // The picture enlarges when tapped, so a link around it to somewhere else is kept as text.
      if (/^https?:\/\/[^\s()]+$/.test(link) && link !== image.src) text += ` ${link} `;
    }
    text += source.slice(from);
    flush();
    return cell;
  };
  const markdownCell = (cell: string) => pieces(cell, (text) => text.trim());

  const htmlTable = (html: string) => {
    const caption = /<caption\b[^>]*>([\s\S]*?)<\/caption>/i.exec(html)?.[1];
    if (caption && htmlText(caption)) blocks.push({ kind: 'text', text: htmlText(caption) });
    const rows: { cells: string[]; header: boolean }[] = [];
    const carried: number[] = [];
    let open: { from: number; header: boolean; span: number; down: number } | null = null;
    let depth = 0;
    let inHead = false;
    const place = (cell: string, down: number) => {
      const row = rows.at(-1);
      if (!row) return;
      while ((carried[row.cells.length] ?? 0) > 0) {
        carried[row.cells.length]! -= 1;
        row.cells.push('');
      }
      carried[row.cells.length] = down;
      row.cells.push(cell);
    };
    const close = (at: number) => {
      if (!open) return;
      const row = rows.at(-1);
      if (row) row.header = row.header && open.header;
      place(html.slice(open.from, at), open.down);
      for (let i = 1; i < open.span; i++) place('', open.down);
      open = null;
    };
    for (const match of html.matchAll(new RegExp(`<(/?)(table|thead|tbody|tfoot|tr|td|th)\\b${TAG}`, 'gi'))) {
      const [whole, end, name = ''] = match;
      const tag = name.toLowerCase();
      if (tag === 'table') {
        depth += end ? -1 : 1;
        if (depth === 0) close(match.index);
        continue;
      }
      if (depth !== 1) continue; // A table inside a cell reads as that cell's text.
      close(match.index);
      if (tag === 'thead') inHead = !end;
      else if (tag === 'tr' && !end) rows.push({ cells: [], header: true });
      else if ((tag === 'td' || tag === 'th') && !end) {
        if (!rows.length) rows.push({ cells: [], header: true });
        const span = (attr: string) => Math.min(20, Math.max(1, Number(attribute(whole, attr)) || 1));
        open = { from: match.index + whole.length, header: tag === 'th' || inHead, span: span('colspan'), down: span('rowspan') - 1 };
      }
    }
    const filled = rows.filter((row) => row.cells.length);
    const width = Math.max(0, ...filled.map((row) => row.cells.length));
    const cells = filled.map((row) => Array.from({ length: width }, (_, i) => pieces(row.cells[i] ?? '', htmlText)));
    if (!cells.length) return;
    const head = filled[0]?.header ? (cells.shift() ?? null) : null;
    blocks.push({ kind: 'table', head, rows: cells });
  };

  const line = (text: string) => {
    if (!text.trim()) {
      blocks.push({ kind: 'gap' });
      return;
    }
    const heading = /^#{1,6}\s+(.+)/.exec(text);
    const cell = pieces(heading?.[1] ?? text, (part) => part);
    const pictured = cell.some((piece) => typeof piece !== 'string') || !text.replace(LAYOUT, '').trim();
    for (const piece of cell) {
      if (typeof piece !== 'string') blocks.push({ kind: 'image', image: piece });
      else {
        const shown = pictured ? piece.replace(LAYOUT, '').trimEnd() : piece;
        // A list marker or a separator left alone beside an image says nothing.
        if (!pictured || /[^\s\-*+|>]/.test(shown.replace(/^\s*\d+[.)]\s*$/, '')))
          blocks.push({ kind: heading ? 'heading' : 'text', text: pictured ? shown.trim() : shown });
      }
    }
  };

  const lines = body.replace(/<!--[\s\S]*?-->/g, '').replace(/\r/g, '').split('\n');
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i] ?? '';
    const mark = FENCE.exec(text)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !text.trim().slice(mark.length)) fence = '';
      else blocks.push(text.trim() ? { kind: 'code', text } : { kind: 'gap' });
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    const start = text.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length)).search(/<table\b/i);
    if (start >= 0) {
      const rest = [text.slice(start), ...lines.slice(i + 1)].join('\n');
      let depth = 0;
      let end = 0;
      for (const tag of rest.matchAll(/<(\/?)table\b[^>]*>/gi)) {
        depth += tag[1] ? -1 : 1;
        if (depth === 0) {
          end = tag.index + tag[0].length;
          break;
        }
      }
      if (end) {
        if (text.slice(0, start).trim()) line(text.slice(0, start));
        const html = rest.slice(0, end);
        htmlTable(html);
        i += html.split('\n').length - 1;
        const after = (lines[i] ?? '').slice(html.includes('\n') ? html.length - html.lastIndexOf('\n') - 1 : start + end);
        if (after.trim()) {
          lines[i] = after;
          i--;
        }
        continue;
      }
    }
    const next = lines[i + 1] ?? '';
    if (text.includes('|') && DELIMITER.test(next)) {
      const head = splitRow(text);
      if (head.length === splitRow(next).length) {
        const rows: Cell[][] = [];
        const headCells = head.map(markdownCell);
        for (i += 2; i < lines.length; i++) {
          const row = lines[i] ?? '';
          if (!row.trim() || FENCE.test(row) || /^\s{0,3}(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|<table\b)/i.test(row)) break;
          const cells = splitRow(row);
          rows.push(head.map((_, column) => markdownCell(cells[column] ?? '')));
        }
        i--;
        blocks.push({ kind: 'table', head: headCells, rows });
        continue;
      }
    }
    // GitHub reads an <img> tag that runs over several lines as one.
    while (/<img\b[^>]*$/i.test(text) && lines[i + 1]?.trim()) text += ` ${lines[++i] ?? ''}`;
    line(text);
  }
  return { blocks, images };
}

const length = (cell: Cell) =>
  Math.max(0, ...cell.map((piece) =>
    typeof piece === 'string'
      ? Math.max(...piece.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').split('\n').map((part) => part.length))
      : 18));

/** Column widths for a table. One that cannot fit scrolls, and its first column is held; one or two columns wrap to fit. */
export function tableLayout(head: Cell[] | null, rows: Cell[][], available: number, fontScale: number): { widths: number[]; scrolls: boolean } {
  const all = head ? [head, ...rows] : rows;
  const wanted = (all[0] ?? []).map((_, column) => {
    const text = Math.max(0, ...all.map((row) => length(row[column] ?? [])));
    return Math.min(200, Math.max(96, text * 7 + 26)) * fontScale;
  });
  const total = wanted.reduce((sum, width) => sum + width, 0);
  if (wanted.length <= 2 || total <= available)
    return { widths: wanted.map((width) => (width * available) / (total || 1)), scrolls: false };
  const held = Math.min(wanted[0] ?? 0, 116 * fontScale, available * 0.4);
  return { widths: [held, ...wanted.slice(1)], scrolls: true };
}
