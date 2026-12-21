import { assetReferences, canvasMetadata, directoryAssets, isolatedCanvasHtml, packagePages, prototypeBoards, relativeAsset, safeAssetPath, validStandaloneCanvas } from './package';
import { canvasData } from '../../../src/canvasData';
import type { CanvasBlob, CanvasPackage, StandaloneCanvasRequest } from './package';
import { assetMime } from './embed';
import type { CanvasAssets } from './embed';
import { validCanvasPath } from '../../../src/objectLinks';

export interface CanvasSource {
  prototypeTree(repo: string, sha: string, signal?: AbortSignal): Promise<CanvasBlob[]>;
  prototypeBlob(repo: string, sha: string, signal?: AbortSignal): Promise<string>;
}
export interface CanvasStorage {
  has(path: string): boolean;
  text(path: string): Promise<string>;
  base64(path: string): Promise<string>;
  write(path: string, contents: string | Uint8Array): void;
  uri(path: string): string;
}
// The viewer carries files to the frame by postMessage, not in a URL, so these are the only size limits.
export const CANVAS_LIMITS = { files: 200, fileBytes: 5 * 1024 * 1024, bytes: 30 * 1024 * 1024 };

export class CanvasNotFound extends Error {
  constructor() { super('No canvas was found for this ticket.'); }
}

type DownloadRef = { sha: string } & (StandaloneCanvasRequest |
  { repo: string; ticket: number; mapNumber: number; branch: string; board?: string });

/** Downloads one immutable repository closure. No remote code runs during discovery. */
export async function downloadCanvas(source: CanvasSource, storage: CanvasStorage,
  ref: DownloadRef, signal: AbortSignal,
  progress: (files: number, bytes: number) => void = () => undefined): Promise<CanvasPackage> {
  if (ref.ticket === undefined && !validStandaloneCanvas(ref)) throw new Error('Invalid standalone canvas.');
  const tree = await source.prototypeTree(ref.repo, ref.sha, signal);
  const blobs = new Map(tree.filter(file => safeAssetPath(file.path)).map(file => [file.path, file]));
  // Rejected discovery candidates consume the same budget as the final board.
  // The selected config is read twice but charged once.
  const reserved = new Set<string>();
  let reservedBytes = 0;
  function reserve(file: CanvasBlob) {
    if (reserved.has(file.path)) return;
    if (file.size > CANVAS_LIMITS.fileBytes || reservedBytes + file.size > CANVAS_LIMITS.bytes || reserved.size >= CANVAS_LIMITS.files)
      throw new Error('This canvas is too large to save on the phone.');
    reserved.add(file.path);
    reservedBytes += file.size;
  }
  async function fetchFile(file: CanvasBlob) {
    if (signal.aborted) throw new Error('Canvas download cancelled.');
    if (storage.has(file.path)) return;
    const encoded = await source.prototypeBlob(ref.repo, file.sha, signal);
    const binary = atob(encoded);
    if (binary.length !== file.size) throw new Error('The canvas file download was incomplete.');
    storage.write(file.path, Uint8Array.from(binary, character => character.charCodeAt(0)));
  }
  const preferred = `prototypes/${ref.branch.slice('prototype/'.length)}/index.html`;
  const candidates = ref.ticket === undefined || ref.board !== undefined ? [ref.board]
    : prototypeBoards(ref.ticket, tree).sort((a, b) => Number(b === preferred) - Number(a === preferred));
  let board: string | undefined;
  let config = '';
  for (const candidate of candidates) {
    if (!candidate || !validCanvasPath(candidate) || !blobs.has(candidate)) continue;
    const file = blobs.get(candidate.replace(/[^/]+$/, 'config.js'));
    if (!file) continue;
    reserve(file);
    await fetchFile(file);
    config = await storage.text(file.path);
    const metadata = canvasData(config);
    if (!metadata) throw new Error('This canvas configuration could not be read.');
    if ((metadata.ticket ?? null) === (ref.ticket === undefined ? ref.issue ?? null : ref.ticket)) {
      board = candidate;
      break;
    }
  }
  if (!board) throw new CanvasNotFound();
  const pages = packagePages(config);
  const prefix = board.slice(0, board.lastIndexOf('/') + 1);
  const pending = [board, `${prefix}config.js`];
  for (const page of pages) for (const item of page.items) {
    const path = item.src && relativeAsset(board, item.src);
    if (!path || !blobs.has(path)) throw new Error('The canvas is missing an option file.');
    pending.push(path);
  }
  const files = new Map<string, CanvasBlob>();
  const includers = new Map<string, string[]>(), scripts = new Map<string, string>();
  let bytes = 0;
  while (pending.length) {
    if (signal.aborted) throw new Error('Canvas download cancelled.');
    const batch = [...new Set(pending.splice(0, 4))].filter(path => !files.has(path));
    for (const path of batch) {
      const file = blobs.get(path);
      if (!file) {
        if (path === board || path === `${prefix}config.js`) throw new Error('The canvas is missing a required file.');
        continue;
      }
      reserve(file);
      files.set(path, file);
      bytes += file.size;
    }
    await Promise.all(batch.map(async path => {
      const file = files.get(path);
      if (!file) return;
      await fetchFile(file);
      if (/\.(?:html?|js|css|json)$/i.test(path)) {
        const text = await storage.text(path);
        const references = assetReferences(path, text, blobs);
        pending.push(...references);
        // A script builds paths relative to the page that runs it.
        if (/\.html?$/i.test(path)) for (const script of references.filter(reference => /\.js$/i.test(reference))) {
          includers.set(script, [...includers.get(script) ?? [], path]);
          // A script saved for an earlier page is not read again.
          const code = scripts.get(script);
          if (code !== undefined) pending.push(...directoryAssets(path, code, blobs.keys()));
        } else {
          scripts.set(path, text);
          for (const page of includers.get(path) ?? []) pending.push(...directoryAssets(page, text, blobs.keys()));
        }
      }
      progress(files.size, bytes);
    }));
  }
  const assets: CanvasAssets = {};
  for (const path of files.keys()) {
    const mime = assetMime(path);
    if (/\.(?:html?|js|css|json)$/i.test(path)) {
      const text = await storage.text(path);
      assets[path] = { mime, text: /\.html?$/i.test(path) ? isolatedCanvasHtml(text) : text };
    } else assets[path] = { mime, base64: await storage.base64(path) };
  }
  storage.write('assets.json', JSON.stringify(assets));
  return { ...ref, board, ...canvasMetadata(config), pages, files: [...files.values()], bytes,
    savedAt: Date.now(), directory: storage.uri('') };
}
