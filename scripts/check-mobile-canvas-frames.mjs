#!/usr/bin/env node
/* global document, getComputedStyle, innerHeight, innerWidth, location, window */
// Browser evidence, not a device test: installed Chrome loads the phone viewer's host page the way the
// WebView does (HTML string on an about:blank origin) and checks that sandboxed option frames render
// their photos when the inlined page would exceed Chromium's 2 MiB URL limit, including image paths
// built at runtime, nested frames and a visible notice for a missing file. Needs no network.
//
//   node scripts/check-mobile-canvas-frames.mjs                       synthetic fixture
//   node scripts/check-mobile-canvas-frames.mjs <checkout> <board>    every option of a real board
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = (await build({ bundle: true, write: false, format: 'esm', platform: 'node', stdin: {
  contents: `export { embeddedCanvas, assetMime } from './mobile/src/canvas/embed.ts';
    export { canvasHost } from './mobile/src/canvas/host.ts';
    export { assetReferences, directoryAssets, isolatedCanvasHtml, packagePages, relativeAsset, safeAssetPath } from './mobile/src/canvas/package.ts';`,
  resolveDir: root, loader: 'ts',
} })).outputFiles[0].text;
const viewer = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const MiB = 1024 * 1024;
let browser;

async function open(frame, width, height) {
  const page = await browser.newPage({ viewport: { width: 412, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // The sandbox blocks the network by design: a web font that stays offline is expected, not a failure.
  page.on('console', message => {
    if (message.type() === 'error' && !/^Loading the \w+ 'https?:[^']*' violates the following Content Security Policy/.test(message.text())) errors.push(message.text());
  });
  await page.setContent(viewer.canvasHost(frame, width, height, 'light'));
  await page.evaluate(() => { window.posted = []; window.ReactNativeWebView = { postMessage: data => window.posted.push(JSON.parse(data)) }; });
  return { page, errors };
}

// Wait until every frame has written its page and every image has settled.
async function settle(page, frames) {
  for (let tries = 0; tries < 100; tries++) {
    const children = page.frames().filter(frame => frame !== page.mainFrame());
    if (children.length >= frames) {
      const states = await Promise.all(children.map(frame => frame.evaluate(() => (
        // Lazy images below the scaled viewport would never start.
        document.querySelectorAll('img[loading=lazy]').forEach(image => { image.loading = 'eager'; }), {
        written: !document.querySelector('script')?.textContent.includes('wf-need'),
        pending: [...document.images].filter(image => !image.complete).length,
      })).catch(() => ({ written: false, pending: 1 }))));
      if (states.every(state => state.written && !state.pending)) return children;
    }
    await page.waitForTimeout(100);
  }
  throw new Error('Frames did not finish loading');
}

function report(frame) {
  return frame.evaluate(() => ({
  search: location.search,
  images: [...document.images].map(image => ({ src: image.getAttribute('src').slice(0, 40), alt: image.alt, width: image.naturalWidth })),
  notice: [...document.querySelectorAll('[role=status],[role=alert]')].map(el => el.textContent),
  ready: window.domReady === true,
  }));
}

async function checkFixture() {
  // Real JPEG noise does not compress, so these stand in for full-size photos.
  const page = await browser.newPage();
  const jpeg = size => page.evaluate(size => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d'), pixels = context.createImageData(size, size);
    for (let i = 0; i < pixels.data.length; i++) pixels.data[i] = (i * 2654435761 >>> 13) & 255;
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  }, size);
  const photos = { hero: await jpeg(700), bottle: await jpeg(650), henna: await jpeg(600), balls: await jpeg(300) };
  await page.close();
  const assets = {
    'p/variants/r2.html': { mime: 'text/html', text: `<!doctype html><html><head><link rel="stylesheet" href="r2.css"></head><body>
      ${['hero', 'bottle', 'henna'].map(name => `<img alt="${name}" src="../assets/photos/${name}.jpg">`.repeat(4)).join('\n')}
      <div class="hero" style="height:10px"></div><div id="grid"></div>
      <iframe src="inner.html?x=1" width="300" height="200"></iframe>
      <button id="tap" onclick="this.textContent='tapped'" style="position:fixed;left:0;top:0;width:100%;height:100%;opacity:0">Tap</button>
      <script>
        addEventListener('DOMContentLoaded', () => { window.domReady = true; });
        const products = [{ img: 'balls.jpg' }, { img: 'gone.jpg' }];
        grid.innerHTML = products.map(p => '<img alt="runtime ' + p.img + '" src="../assets/photos/' + p.img + '">').join('');
      </script></body></html>` },
    'p/variants/r2.css': { mime: 'text/css', text: '.hero{background:url(../assets/photos/hero.jpg)}' },
    'p/variants/inner.html': { mime: 'text/html', text: `<script>addEventListener('DOMContentLoaded', () => { window.domReady = true; });</script>
      <img alt="nested" src="../assets/photos/bottle.jpg">` },
  };
  for (const [name, base64] of Object.entries(photos)) assets[`p/assets/photos/${name}.jpg`] = { mime: 'image/jpeg', base64 };
  const inlined = 4 * (photos.hero.length + photos.bottle.length + photos.henna.length);
  assert.ok(inlined > 2 * MiB, `fixture must exceed the URL limit when inlined (${inlined} bytes)`);
  const frame = viewer.embeddedCanvas(assets, 'p/index.html', 'variants/r2.html?state=open', 'light');
  console.log(`inlined photos ${(inlined / MiB).toFixed(2)} MiB; frame URL ${(frame.src.length / 1024).toFixed(1)} KiB; files carried ${frame.bundle.files.length}`);
  const { page: host, errors } = await open(frame, 1440, 900);
  const [top, nested] = await settle(host, 2);
  const outer = await report(top), inner = await report(nested);
  console.log(`outer ${outer.images.filter(image => image.width).length}/${outer.images.length} images, nested ${inner.images.filter(image => image.width).length}/${inner.images.length}`);
  assert.equal(outer.search, '?state=open&theme=light');
  assert.equal(inner.search, '?x=1&theme=light');
  assert.ok(outer.ready && inner.ready, 'DOMContentLoaded must reach the board scripts');
  for (const image of [...outer.images, ...inner.images]) {
    if (image.alt === 'runtime gone.jpg') assert.equal(image.width, 0);
    else assert.ok(image.width > 0, `${image.alt} must load`);
  }
  assert.ok(outer.images.some(image => image.alt === 'runtime balls.jpg' && image.src.startsWith('blob:')), 'runtime-built path resolves');
  assert.deepEqual(outer.notice, ['Not saved on this phone: ../assets/photos/gone.jpg']);
  assert.ok(await top.evaluate(() => getComputedStyle(document.querySelector('.hero')).backgroundImage.startsWith('url("blob:')));
  // A real tap at the centre of the phone reaches the page: nothing in the host may cover the frame.
  assert.equal(await host.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.localName), 'iframe');
  await host.mouse.click(206, 450);
  assert.equal(await top.evaluate(() => document.querySelector('#tap').textContent), 'tapped', 'a tap must reach the option');
  // Picking still reaches the written page through the host.
  await host.evaluate(() => { window.canvasFeedback(true, []); window.hit({ clientX: 20, clientY: 20 }); });
  await host.waitForFunction(() => window.posted.some(message => message.kind === 'hit'));
  assert.deepEqual(errors, []);
  console.log('PASS synthetic fixture: photos, CSS background, runtime path, nested frame, missing-file notice, taps, picking');
}

async function checkBoard(checkout, board) {
  const tree = execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim().split('\n');
  const blobs = new Map(tree.filter(viewer.safeAssetPath).map(path => [path, { path, sha: 'x', size: statSync(join(checkout, path)).size }]));
  const config = readFileSync(join(checkout, board.replace(/[^/]+$/, 'config.js')), 'utf8');
  const pages = viewer.packagePages(config);
  // The same closure the phone downloads.
  const pending = [board, board.replace(/[^/]+$/, 'config.js')];
  for (const page of pages) for (const item of page.items) pending.push(viewer.relativeAsset(board, item.src));
  const files = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (files.has(path) || !blobs.has(path)) continue;
    files.add(path);
    if (!/\.(?:html?|js|css|json)$/i.test(path)) continue;
    const text = readFileSync(join(checkout, path), 'utf8'), references = viewer.assetReferences(path, text, blobs);
    pending.push(...references);
    // As the downloader does: a page's scripts build paths relative to that page.
    if (/\.html?$/i.test(path)) for (const script of references.filter(reference => /\.js$/i.test(reference) && blobs.has(reference)))
      pending.push(...viewer.directoryAssets(path, readFileSync(join(checkout, script), 'utf8'), blobs.keys()));
  }
  const assets = {};
  for (const path of files) {
    const mime = viewer.assetMime(path);
    if (/\.(?:html?|js|css|json)$/i.test(path)) {
      const text = readFileSync(join(checkout, path), 'utf8');
      assets[path] = { mime, text: /\.html?$/i.test(path) ? viewer.isolatedCanvasHtml(text) : text };
    } else assets[path] = { mime, base64: readFileSync(join(checkout, path)).toString('base64') };
  }
  const seen = new Set();
  let failed = false;
  for (const page of pages) for (const item of page.items) {
    if (seen.has(item.src)) continue;
    seen.add(item.src);
    const frame = viewer.embeddedCanvas(assets, board, item.src, 'light');
    const carried = frame.bundle.files.reduce((sum, file) => sum + (file.base64 ?? file.text ?? '').length, 0)
      + frame.bundle.docs.reduce((sum, doc) => sum + doc.length, 0);
    const { page: host, errors } = await open(frame, item.width ?? 1440, item.height ?? 900);
    const [top] = await settle(host, 1);
    const result = await report(top);
    const broken = result.images.filter(image => !image.width);
    const ok = !broken.length && !result.notice.length && !errors.length;
    failed ||= !ok;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${item.src.padEnd(34)} bundle ${(carried / MiB).toFixed(2)} MiB, frame URL ${(frame.src.length / 1024).toFixed(1)} KiB, images ${result.images.length - broken.length}/${result.images.length}`
      + (broken.length ? ` broken ${broken.map(image => image.alt || image.src).join(', ')}` : '') + (result.notice.length ? ` notice ${result.notice.join(' | ')}` : '')
      + (errors.length ? ` errors ${errors.join(' | ')}` : ''));
    if (process.env.SHOTS) await host.screenshot({ path: join(process.env.SHOTS, item.src.replace(/\W+/g, '-') + '.png') });
    await host.close();
  }
  if (failed) process.exitCode = 1;
}

const executablePath = process.env.CHROME_PATH;
browser = await chromium.launch(executablePath === undefined ? { channel: 'chrome' } : { executablePath });
try {
  const [checkout, board] = process.argv.slice(2);
  if (checkout && board) await checkBoard(checkout, board);
  else await checkFixture();
} finally { await browser.close(); }
