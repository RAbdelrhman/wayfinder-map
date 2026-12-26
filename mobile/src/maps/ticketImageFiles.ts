import { Directory, File, Paths } from 'expo-file-system';

let readyFor: string | null = null;
let count = 0;
let cleared = 0;

const folder = () => new Directory(Paths.cache, 'wayfinder-ticket-images');

/** When a session ends: these images may come from private repositories. Whatever is left goes before the next image is saved. */
export function removeTicketImages(): void {
  cleared++;
  readyFor = null;
  try {
    const root = folder();
    if (root.exists) root.delete();
  } catch {
    // It must not hold up signing out.
  }
}

/**
 * Saves an image for this run of the app. A saved file, unlike a web address, is scaled down as Android decodes it, so
 * a huge picture cannot exhaust memory. Files left by an earlier run or another account go first.
 *
 * One saver belongs to one session. After that session ends it saves nothing, even for an image whose link was still
 * being looked up.
 */
export function ticketImageSaver(login: string): (url: string) => Promise<string> {
  const started = cleared;
  return (url) => save(login, url, started);
}
async function save(login: string, url: string, started: number): Promise<string> {
  if (started !== cleared) throw new Error('Signed out.');
  const root = folder();
  if (readyFor !== login) {
    if (root.exists) root.delete();
    readyFor = login;
  }
  root.create({ intermediates: true, idempotent: true });
  const type = /\.(png|jpe?g|gif|webp|heic)$/i.exec(new URL(url).pathname)?.[1] ?? 'png';
  const file = new File(root, `${Date.now()}-${++count}.${type.toLowerCase()}`);
  try {
    const saved = await File.downloadFileAsync(url, file);
    if (started !== cleared) throw new Error('Signed out.');
    return saved.uri;
  } catch {
    // Android can leave part of the file behind, and a download can outlast the session. The error names the signed link,
    // so it goes no further.
    if (file.exists) file.delete();
    throw new Error('The image could not be downloaded.');
  }
}
