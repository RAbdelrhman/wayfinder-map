import { expect, it, vi } from 'vitest';

const disk = vi.hoisted(() => ({ files: new Set<string>(), finish: null as (() => void) | null }));
vi.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | Entry)[]) { this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/'); }
    get exists() { return [...disk.files].some((file) => file.startsWith(this.uri)); }
    create() { return undefined; }
    delete() { for (const file of disk.files) if (file.startsWith(this.uri)) disk.files.delete(file); }
    static async downloadFileAsync(_url: string, file: Entry) {
      if (disk.finish) await new Promise<void>((resolve) => { disk.finish = resolve; });
      disk.files.add(file.uri);
      return file;
    }
  }
  return { Directory: Entry, File: Entry, Paths: { cache: 'cache' } };
});
import { removeTicketImages, saveTicketImage } from './ticketImageFiles';

const url = 'https://private-user-images.githubusercontent.com/1/a.png?jwt=x';
it('clears images left by an earlier run, and all of them on sign-out', async () => {
  disk.files.add('cache/wayfinder-ticket-images/old.png').add('cache/other.png');
  const saved = await saveTicketImage('me', url);
  expect([...disk.files]).toEqual(['cache/other.png', saved]);
  removeTicketImages();
  expect([...disk.files]).toEqual(['cache/other.png']);
});
it('keeps nothing from a download that finishes after sign-out', async () => {
  disk.files.clear();
  disk.finish = () => undefined;
  const saving = saveTicketImage('me', url);
  removeTicketImages();
  disk.finish();
  await expect(saving).rejects.toThrow();
  expect(disk.files.size).toBe(0);
});
