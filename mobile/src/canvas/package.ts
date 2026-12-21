import { canvasCatalog } from '../../../src/canvasCatalog';
import { canvasData } from '../../../src/canvasData';
import { canvasEntries, prototypeTicketNumber } from '../../../src/prototypeIdentity';
import type { CanvasCatalogPage } from '../../../src/types';
import { canvasBranch, standaloneRepo } from '../../../src/standalone';

export type CanvasOwner = { ticket: number; mapNumber: number } | { ticket?: never; mapNumber?: never };
export type CanvasRef = CanvasOwner & { repo: string; branch: string; sha: string; board: string };
export type StandaloneCanvasRequest = { repo: string; branch: string; board: string; revision?: string; issue?: number | null; ticket?: never; mapNumber?: never };

export function validStandaloneCanvas({ repo, branch, board, revision, issue }: StandaloneCanvasRequest): boolean {
  const parsed = canvasBranch(branch);
  return standaloneRepo(repo) === repo && parsed !== null && parsed.issue === (issue ?? null) && !branch.endsWith('.lock')
    && board === `prototypes/${parsed.slug}/index.html`
    && (revision === undefined || /^[a-f\d]{40}$/i.test(revision));
}

export function isStandaloneConfig(source: string, issue?: number | null): boolean {
  const config = canvasData(source);
  return config !== null && (config.ticket ?? null) === (issue ?? null);
}
export type CanvasBlob = { path: string; sha: string; size: number };
export type CanvasPackage = CanvasRef & { title: string; question: string; notes: Record<string, string>; pages: CanvasCatalogPage[]; files: CanvasBlob[]; bytes: number; savedAt: number; directory: string };

export function safeAssetPath(path: string): boolean {
  return path.length > 0 && path.length < 2048 && !/[\\%?#:]/.test(path) && ![...path].some(character => character.charCodeAt(0) < 32)
    && path.split('/').every(part => part.length > 0 && part !== '.' && part !== '..')
    && /\.(?:html?|js|css|json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|otf)$/i.test(path);
}

export function prototypeBoards(ticket: number, files: readonly CanvasBlob[]): string[] {
  const paths = files.map(file => file.path).filter(safeAssetPath);
  return canvasEntries(paths, paths).filter(path => {
    const folder = /^prototypes\/(\d+)(?:-|\/)/.exec(path);
    return Number(folder?.[1]) === ticket;
  });
}

export function branchForTicket(branch: string, ticket: number): boolean {
  return prototypeTicketNumber(branch) === ticket;
}

export function isCanvasForTicket(source: string, ticket: number): boolean {
  return canvasData(source)?.ticket === ticket;
}

export function relativeAsset(from: string, value: string): string | null {
  if (!value || /^(?:[a-z][a-z\d+.-]*:|[?#/])/i.test(value)) return null;
  try {
    const base = new URL(from, 'https://canvas.invalid/');
    const result = new URL(value, base);
    if (result.origin !== base.origin) return null;
    const path = decodeURIComponent(result.pathname.slice(1));
    return safeAssetPath(path) ? path : null;
  } catch { return null; }
}

// Storyboards often build filenames from a shot number in a template literal.
// Only expand numeric siblings of the exact path, never evaluate a template.
export const numberedImage = /(\bsrc\s*=\s*["'])([\w./-]*)\$\{(\w+)\}(\.(?:png|jpe?g|webp|gif))(?=["'])/gi;
export const computedFrame = /(`|\bsrc=["'])([\w./-]+\.html?)\?(?=[^`"'\s]*\$\{)/gi;

export function numberedFiles(from: string, prefix: string, suffix: string, paths: Iterable<string>) {
  const sample = relativeAsset(from, prefix + '0' + suffix);
  const matches = new Map<string, string>();
  if (sample) {
    const start = sample.slice(0, -suffix.length - 1);
    for (const path of paths) {
      if (!path.startsWith(start) || !path.endsWith(suffix)) continue;
      const number = path.slice(start.length, -suffix.length);
      if (/^\d+$/.test(number)) matches.set(number, path);
    }
  }
  return matches;
}

/** Find referenced repo assets without executing downloaded code. */
export function assetReferences(path: string, text: string, files?: ReadonlyMap<string, CanvasBlob>): string[] {
  const values = [
    ...[...text.matchAll(computedFrame)].map(match => match[2]),
    ...[...text.matchAll(/(?:src|href)\s*[:=]\s*["']([^"']+)["']/gi)].map(match => match[1]),
    ...[...text.matchAll(/url\(\s*["']?([^)'"\s]+)["']?\s*\)/gi)].map(match => match[1]),
    ...[...text.matchAll(/["']((?:\.\.?\/)[^"'\s<>]+)["']/g)].map(match => match[1]),
    ...[...text.matchAll(/["']([^"'\r\n]+\.(?:html?|css|js|svg|png|jpe?g|webp|gif|woff2?|ttf)(?:[?#][^"'\r\n]*)?)["']/gi)].map(match => match[1]),
  ];
  const found = new Set(values.flatMap(value => { const target = relativeAsset(path, value ?? ''); return target ? [target] : []; }));
  if (files) for (const match of text.matchAll(numberedImage)) {
    for (const file of numberedFiles(path, match[2] ?? '', match[4] ?? '', files.keys()).values()) found.add(file);
  }
  return [...found];
}

export function packagePages(config: string): CanvasCatalogPage[] {
  const pages = canvasCatalog(config).map(page => ({ ...page, items: page.items.filter(item => item.src !== null) }));
  if (!pages.some(page => page.items.length)) throw new Error('This canvas has no viewable options.');
  return pages.filter(page => page.items.length);
}

export function canvasMetadata(source: string): { title: string; question: string; notes: Record<string, string> } {
  const config = canvasData(source);
  const notes: Record<string, string> = {};
  const objects = (value: unknown): Record<string, unknown>[] => Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : [];
  for (const page of objects(config?.pages)) {
    for (const item of [...objects(page.items), ...objects(page.sections).flatMap(section => objects(section.items))]) {
      if (typeof item.id !== 'string') continue;
      const note = item.note;
      if (typeof note === 'string') notes[item.id] = note;
      else if (note && typeof note === 'object' && !Array.isArray(note)) {
        const detail = note as Record<string, unknown>;
        notes[item.id] = [detail.idea, ...(Array.isArray(detail.pros) ? detail.pros : []),
          ...(Array.isArray(detail.cons) ? detail.cons : []), detail.feedback].filter(value => typeof value === 'string').join('\n\n');
      }
    }
  }
  return { title: typeof config?.title === 'string' ? config.title : 'Canvas',
    question: typeof config?.question === 'string' ? config.question : '', notes };
}

/** CSP applies to the document itself as well as the opaque-origin host iframe. */
export function isolatedCanvasHtml(html: string): string {
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; img-src data:; font-src data:; frame-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
  const security = `<meta http-equiv="Content-Security-Policy" content="${policy}"><style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}</style>`;
  // Put the policy before every author-supplied element, including an existing CSP or base.
  // Leave the head open for the board's styles. A script that replaces the
  // body must not discard the stylesheets that were authored in the head.
  const prefix = `<!doctype html><html><head>${security}`;
  const old = prefix + '</head><body>';
  if (html.startsWith(old) && html.endsWith('</body></html>'))
    return prefix + html.slice(old.length, -'</body></html>'.length);
  return html.startsWith(prefix) ? html : prefix + html.replace(/<!doctype[^>]*>/gi, '');
}
