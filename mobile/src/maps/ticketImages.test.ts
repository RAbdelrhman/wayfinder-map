import { afterEach, describe, expect, it, vi } from 'vitest';
import { GithubError, MobileGithub } from './github';
import { imagePage, TicketImages } from './ticketImages';

const page = '/repos/o/r/issues/1';
const id = '1b6636d4-09d3-41e7-b39f-2bab2aec28c0';
const asset = `https://github.com/user-attachments/assets/${id}`;
const signed = `https://private-user-images.githubusercontent.com/1/2-${id}.png?jwt=abc&amp;x=1`;
const setup = (html = '', files: Record<string, unknown> = {}) => {
  const bodyHtml = vi.fn(async (_path: string) => html);
  const githubRead = vi.fn(async (path: string) => {
    if (path in files) return files[path];
    throw new GithubError(404, 'gone');
  });
  const save = vi.fn(async (url: string) => `file:///${url}`);
  return { bodyHtml, githubRead, save, images: new TicketImages({ bodyHtml, githubRead }, save) };
};
afterEach(() => void vi.useRealTimers());

describe('TicketImages', () => {
  it('loads an attached image through the link GitHub signs, reading the ticket once for all of them', async () => {
    const { images, bodyHtml, save } = setup(`<p><img alt="a" src="${signed}"></p>`);
    await Promise.all([images.load(page, asset), images.load(page, asset), images.load(page, `https://github.com/o/r/assets/9/${id}`)]);
    expect(save.mock.calls).toEqual(Array(2).fill([signed.replace('&amp;', '&')]));
    expect(bodyHtml.mock.calls).toEqual([[page]]);
  });

  it('loads other sites only through GitHub’s proxy', async () => {
    const { images, save } = setup('<img src="https://camo.githubusercontent.com/x" data-canonical-src="http://x.dev/a.png?b=1&amp;c=2">');
    await images.load(page, 'http://x.dev/a.png?b=1&c=2');
    await expect(images.load(page, 'https://evil.dev/a.png')).rejects.toThrow();
    expect(save.mock.calls).toEqual([['https://camo.githubusercontent.com/x']]);
  });

  it('refuses a link GitHub’s answer points at another host', async () => {
    const { images, save } = setup(`<img src="https://evil.dev/${id}.png">`, { '/repos/o/r/contents/a.png?ref=main': { download_url: 'https://raw.githubusercontent.com.evil.dev/a.png' } });
    await expect(images.load(page, asset)).rejects.toThrow();
    await expect(images.load(page, 'https://github.com/o/r/raw/main/a.png')).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });

  it('finds a repository file on a branch with slashes in its name', async () => {
    const url = 'https://raw.githubusercontent.com/o/r/x/a%20b.png?token=t';
    const { images, save } = setup('', { '/repos/o/r/contents/shots/a%20b.png?ref=prototype%2F12': { download_url: url } });
    await images.load(page, 'https://raw.githubusercontent.com/o/r/refs/heads/prototype/12/shots/a%20b.png');
    expect(save).toHaveBeenCalledWith(url);
  });

  it('does not download a file over the size limit', async () => {
    const { images, save } = setup('', { '/repos/o/r/contents/a.png?ref=main': { size: 26 * 1024 * 1024, download_url: 'https://raw.githubusercontent.com/o/r/main/a.png' } });
    await expect(images.load(page, 'https://github.com/o/r/blob/main/a.png')).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });

  it('tries again after a failure, and asks for a new link once the old one has run out', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const { images, bodyHtml, save } = setup(`<img src="${signed}">`);
    save.mockRejectedValueOnce(new Error('offline'));
    await expect(images.load(page, asset)).rejects.toThrow();
    vi.setSystemTime(Date.now() + 10_000);
    await images.load(page, asset, true);
    expect(bodyHtml).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await images.load(page, asset);
    expect(bodyHtml).toHaveBeenCalledTimes(3);
  });

  it('downloads four at a time', async () => {
    const { images, save } = setup();
    const finish: (() => void)[] = [];
    save.mockImplementation((url) => new Promise((resolve) => finish.push(() => resolve(url))));
    const all = Promise.all(Array.from({ length: 6 }, (_, n) => images.load(page, `https://user-images.githubusercontent.com/${n}.png`)));
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    await settle();
    expect(save).toHaveBeenCalledTimes(4);
    while (finish.length) { finish.shift()?.(); await settle(); }
    expect(await all).toHaveLength(6);
  });

  it('sends the sign-in token to api.github.com and nowhere else', async () => {
    const asked: [string, string | null][] = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      asked.push([String(url), new Headers(init?.headers).get('Authorization')]);
      return Response.json({ body_html: `<img src="${signed}">` });
    });
    const save = vi.fn(async (_url: string) => 'file:///a.png');
    await new TicketImages(new MobileGithub('secret', fetcher), save).load(page, asset);
    expect(asked).toEqual([[`https://api.github.com${page}`, 'Bearer secret']]);
    expect(JSON.stringify(save.mock.calls)).not.toContain('secret');
  });
});

it.each([
  [asset, asset],
  ['https://raw.githubusercontent.com/o/r/main/a.png', 'https://github.com/o/r/blob/main/a.png'],
  ['https://x.dev/a.png', 'ticket'],
  ['shots/a.png', 'ticket'],
  ['javascript:alert(1)', 'ticket'],
])('opens %s on GitHub at %s', (src, expected) => {
  expect(imagePage(src, 'ticket')).toBe(expected);
});
