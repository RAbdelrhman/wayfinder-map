import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CANVAS_NOTES_MARKER, isCanvasNotesComment } from './canvasNotes.js';
import { parsePrototypeFilePath } from './prototypes.js';
import { canvasBranch, standaloneRepo } from './standalone.js';
import type { StandaloneCanvas } from './standalone.js';

export interface LocalCanvas {
  repo: string;
  branch: string;
  sha: string;
  threadId: string | null;
  environmentId: string | null;
}

/** The creation skill writes one immutable local record per revision. No thread IDs come from GitHub or the page. */
export async function localCanvases(login: string, root = join(homedir(), '.wayfinder-map', 'standalone-v1')): Promise<LocalCanvas[]> {
  const directory = join(root, createHash('sha256').update(login.toLowerCase()).digest('hex'));
  const names = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const entries: LocalCanvas[] = [];
  for (const file of names) {
    if (!file.isFile() || !/^[a-f0-9]{64}\.json$/.test(file.name)) continue;
    const entry = JSON.parse(await readFile(join(directory, file.name), 'utf8')) as LocalCanvas;
    if (typeof entry?.repo !== 'string' || standaloneRepo(entry.repo) !== entry.repo ||
        typeof entry.branch !== 'string' || !canvasBranch(entry.branch) || !/^[a-f0-9]{40}$/.test(entry.sha)) continue;
    entries.push(entry);
  }
  return entries;
}

export function feedbackTarget(canvas: StandaloneCanvas, records: LocalCanvas[]): { threadId: string; environmentId: string } | null {
  const matching = records.filter(r => r.repo.toLowerCase() === canvas.repo.toLowerCase() && r.branch === canvas.branch && r.sha === canvas.sha);
  const [record] = matching;
  if (matching.length !== 1 || !record || canvas.issue !== null ||
    typeof record.threadId !== 'string' || typeof record.environmentId !== 'string' ||
    !record.threadId.trim() || !record.environmentId.trim()) return null;
  return { threadId: record.threadId, environmentId: record.environmentId };
}

/** Match the displayed board, comment provenance and destination against a fresh GitHub read. */
export function notesBoard(repo: string, input: { canvas?: unknown; ticket?: unknown; body?: unknown }, list: StandaloneCanvas[]): StandaloneCanvas | null {
  if (typeof input.canvas !== 'string' || !isCanvasNotesComment(input.body) || !input.body.endsWith(' -->')) return null;
  const link = parsePrototypeFilePath(input.canvas);
  if (!link?.sha || link.repo !== repo || canvasBranch(link.branch)?.issue !== input.ticket) return null;
  try {
    const marker = input.body.lastIndexOf(CANVAS_NOTES_MARKER);
    const data = JSON.parse(input.body.slice(marker + CANVAS_NOTES_MARKER.length, -4)) as { sha: string; branch: string; pins: unknown[] };
    if (data.branch !== link.branch || data.sha !== link.sha || !Array.isArray(data.pins) || !data.pins.length) return null;
  } catch { return null; }
  return list.find(c => c.repo === repo && c.branch === link.branch && c.issue === input.ticket && c.sha === link.sha && c.board === link.file) ?? null;
}

/** Share in-flight discovery across pages. A failed read can be retried immediately. */
export class StandaloneCache {
  private readonly cache = new Map<string, { at: number; list: Promise<StandaloneCanvas[]> }>();
  constructor(private readonly discover: (repo: string) => Promise<StandaloneCanvas[]>) {}
  clear(): void { this.cache.clear(); }
  async read(repo: string, refresh: boolean): Promise<StandaloneCanvas[]> {
    const known = this.cache.get(repo);
    if (!refresh && known && Date.now() - known.at < 60_000) return known.list;
    const list = this.discover(repo);
    this.cache.set(repo, { at: Date.now(), list });
    try { return await list; }
    catch (error) {
      if (this.cache.get(repo)?.list === list) this.cache.delete(repo);
      throw error;
    }
  }
}
