import { describe, expect, it } from 'vitest';
import { embeddedCanvas, type CanvasAssets, type CanvasFrame } from './embed';
import { canvasHost } from './host';
import { assetReferences } from './package';

// The document a frame writes, with asset tokens shown as their repository paths.
function page(frame: CanvasFrame, path?: string): string {
  const { bundle } = frame;
  const key = path === undefined ? bundle.boots.findIndex(boot => frame.src.startsWith(boot + '?')) : bundle.pages[path];
  const html = key === undefined ? undefined : bundle.docs[key];
  if (html === undefined) throw new Error('No document');
  return html.replace(/wf-asset:(\d+);/g, (_, n: string) => `asset:${bundle.files[Number(n)]?.path}`);
}
const MiB = 1024 * 1024;
const photo = (seed: number, bytes: number) => Buffer.alloc(bytes, seed).toString('base64');

describe('self-contained sandbox documents', () => {
  it('preserves a computed URL in a single-quoted frame attribute', () => {
    const frame = embeddedCanvas({
      'p/view.html': { mime: 'text/html', text: '<script src="main.js"></script>' },
      'p/main.js': { mime: 'text/javascript', text: "const view = t => `<iframe src='frame.html?t=${t}'></iframe>`;" },
      'p/frame.html': { mime: 'text/html', text: "<p>It's a frame</p>" },
    }, 'p/index.html', 'view.html', 'dark');
    expect(page(frame)).toMatch(/src='data:text\/html;[^']+\?theme=dark&t=\$\{t\}'/);
    expect(page(frame, 'p/frame.html')).toContain("<p>It's a frame</p>");
  });
  it('keeps query-only navigation and lets pages link to each other', () => {
    const frame = embeddedCanvas({
      'p/new.html': { mime: 'text/html', text: '<script src="shell.js"></script><a href="other.html">Other</a>' },
      'p/shell.js': { mime: 'text/javascript', text: 'const tab = p => `<a href="?${p}">Tab</a>`;' },
      'p/other.html': { mime: 'text/html', text: '<a href="new.html">Back</a>' },
    }, 'p/index.html', 'new.html?state=open', 'dark');
    expect(page(frame)).toContain('href="?${p}"');
    expect(frame.src).toMatch(/\?state=open&theme=dark$/);
    const back = frame.bundle.boots[frame.bundle.pages['p/new.html'] ?? -1];
    expect(back).toBeDefined();
    expect(page(frame, 'p/other.html')).toContain(`href="${back}?theme=dark"`);
  });

  it('packs numbered shot images and keeps computed iframe parameters live', () => {
    const code = 'const pic = n => `<img src="shots/b${n}.jpg">`; const frame = t => `frame.html?t=${t}`;';
    const paths = ['p/shots/b14.jpg', 'p/shots/bad.jpg', 'q/shots/b15.jpg', 'p/frame.html'];
    const references = assetReferences('p/main.js', code, new Map(paths.map(path => [path, { path, sha: 'a', size: 1 }])));
    expect(references).toContain(paths[0]);
    expect(references).toContain('p/frame.html');
    expect(references).not.toContain(paths[2]);
    const frame = embeddedCanvas({
      'p/view.html': { mime: 'text/html', text: '<script src="main.js"></script>' },
      'p/main.js': { mime: 'text/javascript', text: code },
      'p/frame.html': { mime: 'text/html', text: '<p>Frame</p>' },
      'p/shots/b14.jpg': { mime: 'image/jpeg', base64: 'YWJj' },
    }, 'p/index.html', 'view.html', 'light');
    expect(page(frame)).toContain('"14":"asset:p/shots/b14.jpg"');
    expect(page(frame)).toContain('?theme=light&t=${t}');
  });

  it('inlines CSS and scripts and refers to images by token while retaining each option query', () => {
    const frame = embeddedCanvas({
      'prototypes/1/index.html': { mime: 'text/html', text: '<link href="style.css" rel="stylesheet"><img src="photo.png"><script src="app.js"></script>' },
      'prototypes/1/style.css': { mime: 'text/css', text: 'body{background:url(photo.png)}' },
      'prototypes/1/app.js': { mime: 'text/javascript', text: 'document.body.dataset.ready=location.search;' },
      'prototypes/1/photo.png': { mime: 'image/png', base64: 'YWJj' },
    }, 'prototypes/1/board.html', 'index.html?state=confirm', 'dark');
    expect(frame.src).toMatch(/\?state=confirm&theme=dark$/);
    const html = page(frame);
    expect(html).toContain('<img src="asset:prototypes/1/photo.png">');
    expect(html).toContain('<style>body{background:url("asset:prototypes/1/photo.png")}');
    expect(html).toContain('document.body.dataset.ready=location.search;');
    expect(html).not.toContain('<script src=');
    expect(html).not.toContain('<link');
    expect(frame.bundle.files).toEqual([{ path: 'prototypes/1/photo.png', mime: 'image/png', base64: 'YWJj' }]);
  });

  it('opens a frame whose inlined form would exceed the 2 MiB URL limit, carrying each photo once', () => {
    const photos = ['hero', 'bottle', 'henna'];
    const assets: CanvasAssets = {
      'p/variants/r2.html': { mime: 'text/html', text: '<link rel="stylesheet" href="r2.css"><body>'
        + photos.map(name => `<img src="../assets/photos/${name}.jpg">`.repeat(4)).join('') + '</body>' },
      'p/variants/r2.css': { mime: 'text/css', text: '.hero{background:url(../assets/photos/hero.jpg)}' },
    };
    photos.forEach((name, i) => { assets[`p/assets/photos/${name}.jpg`] = { mime: 'image/jpeg', base64: photo(i, 400 * 1024) }; });
    // Thirteen copies of ~550 KB: the old single data: URL was about 7 MB.
    const inlined = photos.length * 4 * (assets['p/assets/photos/hero.jpg']?.base64?.length ?? 0);
    expect(inlined).toBeGreaterThan(2 * MiB);
    const frame = embeddedCanvas(assets, 'p/index.html', 'variants/r2.html', 'light');
    expect(frame.src.length).toBeLessThan(64 * 1024);
    expect(frame.bundle.files.map(file => file.path).sort()).toEqual([
      'p/assets/photos/bottle.jpg', 'p/assets/photos/henna.jpg', 'p/assets/photos/hero.jpg']);
    const host = canvasHost(frame, 1440, 900, 'light');
    expect(host.split(assets['p/assets/photos/hero.jpg']?.base64 ?? '').length - 1).toBe(1);
    const iframe = /<iframe[^>]*\bsrc="([^"]*)"/.exec(host)?.[1] ?? '';
    expect(iframe.length).toBeGreaterThan(0);
    expect(iframe.length).toBeLessThan(64 * 1024);
  });

  it('carries the folder an inline script builds image paths from', () => {
    const frame = embeddedCanvas({
      'p/variants/r2.html': { mime: 'text/html', text: `<div id="grid"></div><script>
        const products = [{ img: 'attar.jpg' }, { img: 'balls.jpg' }];
        grid.innerHTML = products.map(p => '<img src="../assets/photos/' + p.img + '">').join('');
        const shot = n => \`../assets/shots/\${n}.png\`;
        const hero = '../assets/photos/hero.jpg';
      </script>` },
      'p/assets/photos/attar.jpg': { mime: 'image/jpeg', base64: 'YQ==' },
      'p/assets/photos/balls.jpg': { mime: 'image/jpeg', base64: 'Yg==' },
      'p/assets/photos/hero.jpg': { mime: 'image/jpeg', base64: 'Yw==' },
      'p/assets/photos/credits.json': { mime: 'application/json', text: '{}' },
      'p/assets/shots/1.png': { mime: 'image/png', base64: 'ZA==' },
      'p/assets/other/unused.jpg': { mime: 'image/jpeg', base64: 'ZQ==' },
    }, 'p/index.html', 'variants/r2.html', 'light');
    expect(Object.keys(frame.bundle.index).sort()).toEqual([
      'p/assets/photos/attar.jpg', 'p/assets/photos/balls.jpg', 'p/assets/photos/hero.jpg', 'p/assets/shots/1.png']);
    // Literal paths inside inline scripts are rewritten like those in external scripts.
    expect(page(frame)).toContain("const hero = 'asset:p/assets/photos/hero.jpg';");
    expect(frame.bundle.paths).toEqual(['p/variants/r2.html']);
  });

  it('keeps inline scripts valid when a rewritten path sits inside a string with the other quote', () => {
    const frame = embeddedCanvas({
      'p/a.html': { mime: 'text/html', text: `<div id="g"></div><script>g.innerHTML = "<img src='hero.jpg'>"; const b = '<img src="hero.jpg">';</script>` },
      'p/hero.jpg': { mime: 'image/jpeg', base64: 'YQ==' },
    }, 'p/index.html', 'a.html', 'light');
    const code = /<script>([\s\S]*?)<\/script>/i.exec(frame.bundle.docs[0] ?? '')?.[1] ?? '';
    expect(() => new Function(code)).not.toThrow();
    expect(page(frame)).toContain(`g.innerHTML = "<img src='asset:p/hero.jpg'>"; const b = '<img src="asset:p/hero.jpg">';`);
  });

  it('resolves a shared script’s runtime folder against the page that runs it', () => {
    const frame = embeddedCanvas({
      'p/variants/r2.html': { mime: 'text/html', text: '<script src="../app.js"></script>' },
      'p/app.js': { mime: 'text/javascript', text: "const PH = 'assets/photos/';" },
      'p/variants/assets/photos/a.jpg': { mime: 'image/jpeg', base64: 'YQ==' },
      'p/assets/photos/b.jpg': { mime: 'image/jpeg', base64: 'Yg==' },
    }, 'p/index.html', 'variants/r2.html', 'light');
    expect(Object.keys(frame.bundle.index)).toEqual(['p/variants/assets/photos/a.jpg']);
  });

  it('names a missing option file instead of opening a blank frame', () => {
    expect(() => embeddedCanvas({}, 'p/index.html', 'variants/gone.html', 'light')).toThrow('p/variants/gone.html');
  });

  it('writes the page from a small bootstrap that allows only in-frame blob URLs', () => {
    const frame = embeddedCanvas({ 'p/a.html': { mime: 'text/html', text: '<p>A</p>' } }, 'p/index.html', 'a.html', 'dark');
    const boot = decodeURIComponent(frame.src.slice('data:text/html;charset=utf-8,'.length).split('?')[0] ?? '');
    expect(boot).toContain("img-src data: blob:");
    expect(boot).toContain("connect-src 'none'");
    expect(boot).toContain('document.write(page)');
    expect(boot.endsWith('<!--')).toBe(true);
    expect(frame.src).not.toContain("'");
  });
});
