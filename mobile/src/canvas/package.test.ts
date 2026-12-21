import { describe, expect, it } from 'vitest';
import { assetReferences, branchForTicket, directoryAssets, isolatedCanvasHtml, prototypeBoards, relativeAsset, safeAssetPath } from './package';

describe('immutable canvas package boundaries', () => {
  it('finds independent boards for the exact ticket', () => {
    const files = ['prototypes/366-replies/index.html', 'prototypes/366-replies/config.js', 'prototypes/366-replies/second/index.html', 'prototypes/366-replies/second/config.js', 'prototypes/3660-other/index.html', 'prototypes/3660-other/config.js'];
    expect(prototypeBoards(366, files.map(path => ({ path, sha: 'a'.repeat(40), size: 1 })))).toEqual(['prototypes/366-replies/index.html', 'prototypes/366-replies/second/index.html']);
    expect(branchForTicket('prototype/366-replies', 366)).toBe(true);
    expect(branchForTicket('prototype/3660-other', 366)).toBe(false);
  });
  it('follows relative assets outside the board without admitting external hosts or app files', () => {
    expect(relativeAsset('prototypes/366-replies/index.html', '../../src/ui/styles.css')).toBe('src/ui/styles.css');
    expect(assetReferences('prototypes/x/index.html', '<link href="../../src/ui/styles.css"><img src="assets/a.png">')).toEqual(['src/ui/styles.css', 'prototypes/x/assets/a.png']);
    for (const path of ['../auth/token.json', '/etc/passwd', 'https://evil.test/a.js', 'file:///private/token', 'assets/%2e%2e/a.js', '.env']) expect(safeAssetPath(path), path).toBe(false);
    expect(relativeAsset('prototypes/x/index.html', 'https://evil.test/a.js')).toBeNull();
  });
  it('puts a network-denying policy before repository code', () => {
    const html = isolatedCanvasHtml('<!doctype html><html><head><script>fetch("https://evil.test")</script></head></html>');
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<script>'));
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("base-uri 'none'");
  });
  it('keeps styles outside a body that a prototype can replace, including cached documents', () => {
    const source = '<html><head><style>.app{color:red}</style></head><body>View</body></html>';
    const html = isolatedCanvasHtml(source);
    expect(html.indexOf('.app')).toBeLessThan(html.indexOf('<body>'));
    expect(isolatedCanvasHtml(html)).toBe(html);
    const legacy = html.replace(source, '</head><body>' + source + '</body></html>');
    expect(isolatedCanvasHtml(legacy)).toBe(html);
  });
  it('upgrades documents saved under the earlier policy so in-frame blob images load', () => {
    const earlier = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; connect-src 'none'"><style>html{-webkit-text-size-adjust:100%;text-size-adjust:100%}</style><p>Saved</p>`;
    const html = isolatedCanvasHtml(earlier);
    expect(html.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(html).toContain('img-src data: blob:');
    expect(html.endsWith('<p>Saved</p>')).toBe(true);
  });
  it('treats a folder that a script builds image paths from as part of the package', () => {
    const paths = ['p/assets/photos/a.jpg', 'p/assets/photos/b.webp', 'p/assets/photos/credits.json', 'p/assets/photos/deep/c.jpg', 'p/assets/d.jpg'];
    const code = `'<img src="../assets/photos/' + p.img + '">'`;
    expect(directoryAssets('p/variants/r2.html', code, paths)).toEqual(['p/assets/photos/a.jpg', 'p/assets/photos/b.webp']);
    expect(directoryAssets('p/variants/r2.html', 'const f = n => `../assets/photos/${n}.jpg`;', paths)).toHaveLength(2);
    expect(directoryAssets('p/variants/r2.js', 'const type = "text/html", url = "https://cdn.test/photos/";', paths)).toEqual([]);
    // Links to a folder are navigation, not image paths.
    expect(directoryAssets('p/variants/r2.html', '<a href="../">Up</a><a href="./">Home</a><a href="../assets/photos/">All</a>', paths)).toEqual([]);
    expect(directoryAssets('p/variants/r2.html', "var PH = '../assets/photos/';", paths)).toHaveLength(2);
    const files = new Map(paths.map(path => [path, { path, sha: 'a', size: 1 }]));
    expect(assetReferences('p/variants/r2.html', code, files)).toEqual(['p/assets/photos/a.jpg', 'p/assets/photos/b.webp']);
  });
});
