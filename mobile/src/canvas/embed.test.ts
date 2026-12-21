import { describe, expect, it } from 'vitest';
import { embeddedCanvas } from './embed';
import { assetReferences } from './package';

describe('self-contained sandbox documents', () => {
  it('preserves a computed URL in a single-quoted frame attribute', () => {
    const source = embeddedCanvas({
      'p/view.html': { mime: 'text/html', text: '<script src="main.js"></script>' },
      'p/main.js': { mime: 'text/javascript', text: "const view = t => `<iframe src='frame.html?t=${t}'></iframe>`;" },
      'p/frame.html': { mime: 'text/html', text: "<p>It's a frame</p>" },
    }, 'p/index.html', 'view.html', 'dark');
    expect(decodeURIComponent(source)).toMatch(/src='data:text\/html;[^']+\?theme=dark&t=\$\{t\}'/);
  });
  it('does not recursively embed query-only navigation or cyclic links', () => {
    const source = embeddedCanvas({
      'p/new.html': { mime: 'text/html', text: '<script src="shell.js"></script><a href="other.html">Other</a>' },
      'p/shell.js': { mime: 'text/javascript', text: 'const tab = p => `<a href="?${p}">Tab</a>`;' },
      'p/other.html': { mime: 'text/html', text: '<a href="new.html">Back</a>' },
    }, 'p/index.html', 'new.html?state=open', 'dark');
    expect(decodeURIComponent(source)).toContain('href="?${p}"');
    expect(source).toMatch(/\?state=open&theme=dark$/);
  });

  it('packs numbered shot images and keeps computed iframe parameters live', () => {
    const code = 'const pic = n => `<img src="shots/b${n}.jpg">`; const frame = t => `frame.html?t=${t}`;';
    const paths = ['p/shots/b14.jpg', 'p/shots/bad.jpg', 'q/shots/b15.jpg', 'p/frame.html'];
    const references = assetReferences('p/main.js', code, new Map(paths.map(path => [path, { path, sha: 'a', size: 1 }])));
    expect(references).toContain(paths[0]);
    expect(references).toContain('p/frame.html');
    expect(references).not.toContain(paths[1]);
    expect(references).not.toContain(paths[2]);
    const source = embeddedCanvas({
      'p/view.html': { mime: 'text/html', text: '<script src="main.js"></script>' },
      'p/main.js': { mime: 'text/javascript', text: code },
      'p/frame.html': { mime: 'text/html', text: '<p>Frame</p>' },
      'p/shots/b14.jpg': { mime: 'image/jpeg', base64: 'YWJj' },
    }, 'p/index.html', 'view.html', 'light');
    const payload = decodeURIComponent(source);
    expect(payload).toContain('"14":"data:image/jpeg;base64,YWJj"');
    expect(payload).toContain('?theme=light&t=${t}');
  });

  it('inlines CSS, scripts and images while retaining each option query', () => {
    const source = embeddedCanvas({
      'prototypes/1/index.html': { mime: 'text/html', text: '<link href="style.css" rel="stylesheet"><img src="photo.png"><script src="app.js"></script>' },
      'prototypes/1/style.css': { mime: 'text/css', text: 'body{background:url(photo.png)}' },
      'prototypes/1/app.js': { mime: 'text/javascript', text: 'document.body.dataset.ready=location.search;' },
      'prototypes/1/photo.png': { mime: 'image/png', base64: 'YWJj' },
    }, 'prototypes/1/board.html', 'index.html?state=confirm', 'dark');
    expect(source).toMatch(/\?state=confirm&theme=dark$/);
    const payload = decodeURIComponent(source.slice(source.indexOf(',') + 1).split('?state=confirm')[0] ?? '');
    expect(payload).toContain('data:image/png;base64,YWJj');
    expect(payload).toContain('<style>body{');
    expect(payload).toContain('document.body.dataset.ready=location.search;');
    expect(payload).not.toContain('<script src=');
    expect(payload).not.toContain('<link');
  });
});
