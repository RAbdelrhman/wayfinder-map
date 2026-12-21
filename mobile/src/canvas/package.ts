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

// Scripts often build an image path from a folder and a runtime value:
// '../assets/photos/' + p.img or `photos/${n}.jpg`. The folder is the only
// static part, so every image directly inside it belongs to the package.
// It needs a named folder, and a link such as href="./" or href="docs/" is not one.
const directoryReference = /(\bhref\s*=\s*)?["'`(=]((?:\.{1,2}\/)*[\w-][\w.-]*\/(?:[\w.-]+\/)*)(?=["'`]|\$\{)/g;
const runtimeImage = /\.(?:svg|png|jpe?g|webp|gif)$/i;

export function directoryAssets(from: string, text: string, paths: Iterable<string>): string[] {
  const folders = new Set<string>();
  for (const match of text.matchAll(directoryReference)) {
    if (match[1]) continue;
    const sample = relativeAsset(from, (match[2] ?? '') + 'x.png');
    if (sample) folders.add(sample.slice(0, -'x.png'.length));
  }
  if (!folders.size) return [];
  return [...paths].filter(path => runtimeImage.test(path)
    && folders.has(path.slice(0, path.lastIndexOf('/') + 1)));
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
  if (files) {
    for (const match of text.matchAll(numberedImage)) {
      for (const file of numberedFiles(path, match[2] ?? '', match[4] ?? '', files.keys()).values()) found.add(file);
    }
    // A script file's folders resolve against its page: the download step handles those.
    if (/\.html?$/i.test(path)) for (const file of directoryAssets(path, text, files.keys())) found.add(file);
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
// Blob URLs are made inside the sandboxed frame from files it already holds.
export const canvasPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; frame-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const textSize = '<style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}</style>';
// Documents saved on the phone by an earlier version carry an older policy.
const savedPrefix = /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*">(?=<style>html\{-webkit-text-size-adjust)/;

export function isolatedCanvasHtml(source: string): string {
  const security = `<meta http-equiv="Content-Security-Policy" content="${canvasPolicy}">${textSize}`;
  // Put the policy before every author-supplied element, including an existing CSP or base.
  // Leave the head open for the board's styles. A script that replaces the
  // body must not discard the stylesheets that were authored in the head.
  const prefix = `<!doctype html><html><head>${security}`;
  const saved = savedPrefix.exec(source);
  const html = saved && !source.startsWith(prefix) ? prefix + source.slice(saved[0].length + textSize.length) : source;
  const old = prefix + '</head><body>';
  if (html.startsWith(old) && html.endsWith('</body></html>'))
    return prefix + html.slice(old.length, -'</body></html>'.length);
  return html.startsWith(prefix) ? html : prefix + html.replace(/<!doctype[^>]*>/gi, '');
}
