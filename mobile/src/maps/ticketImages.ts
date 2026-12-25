import { attribute } from './ticketText';

const MAX_BYTES = 25 * 1024 * 1024;
/** GitHub's signed image links last five minutes. */
const FRESH_MS = 4 * 60_000;
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;

type Api = {
  githubRead(path: string): Promise<unknown>;
  bodyHtml(path: string): Promise<string>;
};
type Signed = { src: string; original: string };

function parse(src: string): URL | null {
  try {
    return new URL(src, 'https://github.com');
  } catch {
    return null;
  }
}
const signedHost = (host: string) => host.endsWith('.githubusercontent.com');

/** A repository file named by a github.com or raw.githubusercontent.com address. */
function repoFile(url: URL): { repo: string; rest: string[] } | null {
  let parts: string[];
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [owner, name, view, ...rest] = parts;
  if (!owner || !name || [owner, name].some((part) => !/^[\w.-]+$/.test(part) || part === '..')) return null;
  const file =
    url.hostname === 'raw.githubusercontent.com' ? parts.slice(2)
      : url.hostname === 'github.com' && (view === 'blob' || view === 'raw') ? rest : [];
  const path = file[0] === 'refs' && file[1] === 'heads' ? file.slice(2) : file;
  return path.length > 1 && !path.includes('..') ? { repo: `${owner}/${name}`, rest: path } : null;
}

/** Where a person can see the image on GitHub: the image itself when it lives there, otherwise the ticket. */
export function imagePage(src: string, ticketUrl: string): string {
  const url = /^https:/i.test(src) ? parse(src) : null;
  if (!url) return ticketUrl;
  if (url.hostname === 'github.com') return url.href;
  return url.hostname === 'raw.githubusercontent.com' ? `https://github.com${url.pathname.replace(/^(\/[^/]+\/[^/]+)\//, '$1/blob/')}` : ticketUrl;
}

/**
 * Finds and saves ticket images. The sign-in token goes only to api.github.com, through the app's GitHub client, which
 * answers with short-lived signed links. `save` fetches one of those links with no token at all, so a redirect has
 * nothing to leak. Images on other sites load through GitHub's own proxy, as they do on github.com.
 */
export class TicketImages {
  private readonly pages = new Map<string, { at: number; images: Promise<Signed[]> }>();
  private readonly saved = new Map<string, { at: number; uri: Promise<string> }>();
  private running = 0;
  private readonly queue: (() => void)[] = [];
  constructor(
    private readonly api: Api,
    private readonly save: (url: string) => Promise<string>,
  ) {}

  /** A local file for `src`, an image in the issue or comment at the API path `page`. `again` skips what is saved. */
  load(page: string, src: string, again = false): Promise<string> {
    const key = `${page} ${src}`;
    const known = this.saved.get(key);
    if (known && !again && Date.now() - known.at < FRESH_MS) return known.uri;
    const uri = this.turn(async () => this.save(await this.link(page, src, again)));
    const entry = { at: Date.now(), uri };
    this.saved.set(key, entry);
    uri.catch(() => {
      if (this.saved.get(key) === entry) this.saved.delete(key);
    });
    return uri;
  }

  /** Four at a time, so a ticket full of screenshots does not start them all at once. */
  private async turn<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= 4) await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.running++;
    try {
      return await work();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    }
  }

  private async link(page: string, src: string, again: boolean): Promise<string> {
    const url = parse(src);
    if (!url) throw new Error('Unreadable image address.');
    const file = repoFile(url);
    if (file) return this.fileLink(file);
    if (url.protocol === 'https:' && signedHost(url.hostname)) return url.href;
    const id = url.hostname === 'github.com' ? UUID.exec(url.pathname)?.[0].toLowerCase() : undefined;
    const found = (await this.signed(page, again)).find((image) =>
      id ? image.src.toLowerCase().includes(id) : image.original === src || image.src === src);
    const signed = found && parse(found.src);
    if (!signed || signed.protocol !== 'https:' || !signedHost(signed.hostname)) throw new Error('GitHub has no link for this image.');
    return signed.href;
  }

  private signed(page: string, again: boolean): Promise<Signed[]> {
    const known = this.pages.get(page);
    // Several images retried together share one new read.
    if (known && Date.now() - known.at < (again ? 5_000 : FRESH_MS)) return known.images;
    const images = this.api.bodyHtml(page).then((html) =>
      [...html.matchAll(/<img\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)].map(([tag]) => ({
        src: attribute(tag, 'src'),
        original: attribute(tag, 'data-canonical-src'),
      })));
    const entry = { at: Date.now(), images };
    this.pages.set(page, entry);
    images.catch(() => {
      if (this.pages.get(page) === entry) this.pages.delete(page);
    });
    return images;
  }

  private async fileLink({ repo, rest }: { repo: string; rest: string[] }): Promise<string> {
    // A branch name may hold slashes, and the address does not say where it ends.
    const splits = Math.min(4, rest.length - 1);
    for (let at = 1; ; at++) {
      const path = rest.slice(at).map(encodeURIComponent).join('/');
      try {
        const file = (await this.api.githubRead(
          `/repos/${repo}/contents/${path}?ref=${encodeURIComponent(rest.slice(0, at).join('/'))}`,
        )) as { download_url?: unknown; size?: unknown } | null;
        const url = typeof file?.download_url === 'string' ? parse(file.download_url) : null;
        if (!url || url.protocol !== 'https:' || !signedHost(url.hostname) || Number(file?.size) > MAX_BYTES)
          throw new Error('This image cannot be loaded.');
        return url.href;
      } catch (error) {
        if ((error as { status?: unknown }).status !== 404 || at >= splits) throw error;
      }
    }
  }
}
