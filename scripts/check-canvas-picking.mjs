#!/usr/bin/env node
/* global document, getComputedStyle, requestAnimationFrame, scrollX, scrollY */
// Browser layout evidence, not a native or real-device test: installed Chrome drives the real canvas viewer and
// bridge over a disposable fixture, and checks that the Select element tool outlines and saves exactly the element
// under the pointer. Device scale factors are emulated. Never reads another worktree and needs no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve, sep } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { closeDevicePresentation } from './close-device-presentation.mjs';

const root = process.cwd();
const fixture = await realpath(await mkdtemp(join(tmpdir(), 'wayfinder-canvas-picking-')));
const icon = '<path d="M2 2h12v12H2z" fill="currentColor"/>';
// Every structure that once picked something other than what was outlined, inside the phone presentation,
// whose scale transform puts element edges on fractional pixels.
const SCREEN = `
  <style>
    #app { padding: 10px 14px; gap: 6px; font: 13px/1.3 system-ui, sans-serif; }
    #top { padding: 6px 10px; }
    #title { margin: 0; font-size: 22px; }
    #rows { margin: 0; padding: 4px 8px; list-style: none; }
    #rows li { padding: 4px 40px 4px 6px; margin: 4px 0; }
    .tap { display: block; width: 100%; padding: 6px 40px 6px 10px; text-align: left; }
    .tap span { display: block; }
    #actions { display: flex; gap: 12px; align-items: center; padding: 4px; }
    #delete { display: flex; gap: 6px; align-items: center; }
    #card { padding: 8px 12px; }
    #card-h { margin: 0 0 6px; font-size: 16px; }
    #card-p { margin: 0; }
    #field { display: grid; gap: 2px; }
    #scroller { flex: none; height: 96px; overflow: auto; }
    #scroller div { height: 30px; }
    #backdrop { position: absolute; inset: 0; background: rgb(0 0 0 / 0.4); }
    #backdrop[hidden] { display: none; }
    #sheet { position: absolute; left: 0; right: 0; bottom: 0; padding: 16px; background: var(--plane); }
  </style>
  <header id="top"><h1 id="title">Maps</h1></header>
  <ol id="rows" aria-label="Recent maps">
    <li id="row1"><div id="row1-title">Alpha map</div> <div id="row1-meta">3 tickets</div></li>
    <li id="row2"><div id="row2-title">Beta map</div> <div id="row2-meta">5 tickets</div></li>
  </ol>
  <button id="tap" class="tap"><span id="tap-title">Open settings</span> <span id="tap-sub">Theme and shortcuts</span></button>
  <div id="actions" aria-label="Actions">
    <button id="share"><svg id="share-icon" width="16" height="16" viewBox="0 0 16 16">${icon}</svg> Share</button>
    <button id="delete"><svg id="delete-icon" width="16" height="16" viewBox="0 0 16 16">${icon}</svg><span>Delete</span></button>
    <svg id="lone" width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8"/></svg>
  </div>
  <svg id="chart" role="img" aria-label="Usage chart" width="340" height="44" viewBox="0 0 340 44"><rect id="chart-bar" x="0" y="4" width="200" height="36"/></svg>
  <svg id="diagram" width="340" height="44" viewBox="0 0 340 44"><rect id="diagram-box" x="0" y="4" width="200" height="36" fill="#888"/></svg>
  <article id="card"><h2 id="card-h">Weekly summary</h2><p id="card-p">Twelve tickets moved this week. Three are waiting on review, two are blocked by the archive work, and the rest are ready to start.</p></article>
  <div id="field"><label for="name" id="name-label">Map name</label><input id="name" value="Alpha"></div>
  <div id="scroller">${Array.from({ length: 12 }, (_, i) => `<div id="s${String(i + 1)}">Item ${String(i + 1)}</div>`).join('')}</div>
  <div id="backdrop" hidden><div id="sheet" role="dialog" aria-label="Share map">Anyone with the link can view.</div></div>`;
// [selector of the element the point is on, point as fractions of that element's box, element outlined, its name].
const HOVERS = [
  ['#title', [0.5, 0.5], '#title', 'Maps'],
  ['#top', [0.5, 0.08], '#top', 'Maps header'],
  ['#rows', [0.5, 0.02], '#rows', 'Recent maps'],
  ['#row1', [0.97, 0.5], '#row1', 'Alpha map 3 tickets'],
  ['#row1-title', [0.2, 0.5], '#row1-title', 'Alpha map'],
  ['#tap-title', [0.3, 0.5], '#tap-title', 'Open settings'],
  ['#tap', [0.98, 0.5], '#tap', 'Open settings Theme and shortcuts'],
  ['#share-icon', [0.5, 0.5], '#share', 'Share'],
  ['#delete-icon', [0.5, 0.5], '#delete-icon', 'svg in Delete'],
  ['#lone', [0.5, 0.5], '#lone', 'svg in Actions'],
  ['#chart-bar', [0.5, 0.5], '#chart', 'Usage chart'],
  ['#diagram-box', [0.5, 0.5], '#diagram-box', 'rect in Maps main'],
  ['#card', [0.5, 0.03], '#card', 'Weekly summary card'],
  ['#card-h', [0.2, 0.5], '#card-h', 'Weekly summary'],
  ['#card-p', [0.5, 0.5], '#card-p', 'Twelve tickets moved this week. Three a…'],
  ['#name', [0.5, 0.5], '#name', 'Map name'],
  ['#name-label', [0.1, 0.5], '#name-label', 'Map name'],
  ['#s2', [0.5, 0.5], '#s2', 'Item 2'],
];
// Edges where the outline switches between an element and what is around it: [inner, ...neighbours].
const EDGES = [['#title', '#top'], ['#card-h', '#card', '#card-p'], ['#row1', '#rows'], ['#tap-title', '#tap', '#tap-sub']];

/**
 * #393: Up and Down step the outline out to the containers around the part and back, and a click or Enter saves
 * what is outlined, inside the scaled phone presentation.
 */
async function checkStepping(page, presented, label) {
  const boxOf = async (selector) => {
    const box = await presented.locator(selector).boundingBox();
    assert.ok(box, `${selector} has no box`);
    return { left: box.x, top: box.y, width: box.width, height: box.height };
  };
  const shown = (selector) => page.evaluate((css) => {
    const el = document.querySelector(css);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, name: el.textContent };
  }, selector);
  const same = (a, b) => !!a && !!b && ['left', 'top', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= 1);
  const show = (box) => box ? `${box.name ? `"${box.name}" ` : ''}${['left', 'top', 'width', 'height'].map(key => box[key].toFixed(2)).join(',')}` : 'nothing';
  const settle = async (read, want, what) => {
    let last;
    for (const end = Date.now() + 3000; Date.now() < end; await page.waitForTimeout(25)) {
      last = await read();
      if (want(last)) return last;
    }
    assert.fail(`${label}: ${what}: got ${show(last)}`);
  };
  const outlined = async (selector, what) => {
    const box = await boxOf(selector);
    return settle(() => shown('.cf-hover'), (hover) => same(hover, box), `${what} should outline ${selector} ${show(box)}`);
  };
  const toolOn = async () => {
    if (!(await page.locator('.cf-capture').count())) await page.locator('[data-fb-tool="element"]').first().click();
    await page.locator('.cf-capture').waitFor();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForTimeout(50);
  };
  const saved = async (selector, what) => {
    await settle(() => shown('.cf-el.is-open'), Boolean, `${what} should save a mark`);
    await page.waitForTimeout(150);
    const mark = await shown('.cf-el.is-open');
    const want = await boxOf(selector);
    assert.ok(same(mark, want), `${label}: ${what} saved ${show(mark)}, ${selector} is ${show(want)}`);
    await page.locator('[data-fb-del]').first().click();
    await settle(() => page.locator('.cf-el').count(), count => count === 0, `${what} mark should delete`);
    await toolOn();
  };
  const scrolls = () => page.evaluate(() => [scrollX, scrollY, document.scrollingElement?.scrollTop ?? 0].join());
  await toolOn();
  const title = await boxOf('#row1-title');
  const at = { x: title.left + title.width * 0.2, y: title.top + title.height / 2 };
  const fromTitle = async () => {
    await page.mouse.move(at.x, at.y);
    await outlined('#row1-title', 'hover on the row title');
    await page.locator('.cf-capture').focus();
  };
  const before = await scrolls();

  // Up outlines the row, then the list; Down comes back; a click inside saves the widened row.
  await fromTitle();
  await page.keyboard.press('ArrowUp');
  await outlined('#row1', 'Up from the title');
  await page.keyboard.press('ArrowUp');
  await outlined('#rows', 'Up again');
  await page.keyboard.press('ArrowDown');
  await outlined('#row1', 'Down from the list');
  // A small move inside the widened outline keeps it.
  await page.mouse.move(at.x + 3, at.y);
  await page.waitForTimeout(150);
  await outlined('#row1', 'a move inside the row');
  await page.mouse.click(at.x + 3, at.y);
  await saved('#row1', 'click on the widened row');

  // Enter saves the outlined list; moving out of it goes back to the exact part.
  await fromTitle();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await outlined('#rows', 'Up twice');
  await page.keyboard.press('Enter');
  await saved('#rows', 'Enter on the widened list');
  await fromTitle();
  await page.keyboard.press('ArrowUp');
  await outlined('#row1', 'Up before leaving');
  const tap = await boxOf('#tap-title');
  await page.mouse.move(tap.left + tap.width * 0.3, tap.top + tap.height / 2);
  await outlined('#tap-title', 'moving out of the widened row');

  // From a target reached with Tab: Up asks for its containers and outlines the list; Enter saves it.
  await page.mouse.move(5, 5);
  let reached = false;
  await page.locator('.cf-capture').focus();
  for (let i = 0; i < 80 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement?.getAttribute('data-fb-target') === '#row1');
  }
  assert.ok(reached, `${label}: Tab reaches the row target`);
  await page.keyboard.press('ArrowUp');
  await outlined('#rows', 'Up from the row target');
  await page.keyboard.press('ArrowDown');
  await outlined('#row1', 'Down back to the row target');
  await page.keyboard.press('ArrowUp');
  await outlined('#rows', 'Up again from the row target');
  await page.keyboard.press('Enter');
  await saved('#rows', 'Enter on the stepped row target');

  assert.equal(await scrolls(), before, `${label}: the arrows must not scroll the page`);
  console.log(`${label}: arrow stepping out and back, click and Enter on a widened outline, and Tab stepping passed.`);
}

let browser;
let server;
try {
  await cp(join(root, 'prototypes/canvas'), join(fixture, 'prototypes/canvas'), { recursive: true });
  await mkdir(join(fixture, 'src/ui'), { recursive: true });
  await cp(join(root, 'src/ui/styles.css'), join(fixture, 'src/ui/styles.css'));
  execFileSync(process.execPath, [join(root, 'scripts/create-canvas.mjs'), 'picking-check', '--mobile'], { cwd: fixture });
  const phonePath = join(fixture, 'prototypes/picking-check/variants/phone.html');
  await writeFile(phonePath, (await readFile(phonePath, 'utf8')).replace('<!-- Author this task\'s chosen screen options here. -->', SCREEN));
  const bundle = async (options) => (await build({ bundle: true, write: false, format: 'esm', ...options })).outputFiles[0].text;
  const bridgeSource = await bundle({ entryPoints: [join(root, 'src/canvasBridge.ts')], platform: 'node' });
  const { viewerPrototypeBytes } = await import(`data:text/javascript;base64,${Buffer.from(bridgeSource).toString('base64')}`);
  const viewer = await bundle({ stdin: {
    contents: "import { mountCanvasViewer } from './src/ui/canvasViewer.ts'; mountCanvasViewer(document.getElementById('app'));",
    resolveDir: root,
  } });
  const prefix = '/proto/o/r/prototype%2F999/';
  const boardPath = `${prefix}prototypes/picking-check/index.html`;
  const host = `<!doctype html><html><head><link rel="stylesheet" href="/src/ui/styles.css"></head>
    <body class="viz-root"><main id="app"><a id="open" href="${boardPath}" data-canvas-url="${boardPath}"
    data-canvas-title="Picking fixture" data-canvas-github="https://github.com/o/r">Open</a></main>
    <script type="module" src="/viewer.js"></script></body></html>`;
  server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      if (pathname === '/') { response.setHeader('content-type', 'text/html'); response.end(host); return; }
      if (pathname === '/viewer.js') { response.setHeader('content-type', 'text/javascript'); response.end(viewer); return; }
      if (pathname.startsWith('/api/')) { response.setHeader('content-type', 'application/json'); response.end('{}'); return; }
      const proto = pathname.startsWith(prefix);
      const file = decodeURIComponent(proto ? pathname.slice(prefix.length) : pathname.slice(1));
      const path = await realpath(resolve(fixture, file));
      const rel = relative(fixture, path);
      if (rel === '..' || rel.startsWith(`..${sep}`) || rel.split(sep).some(part => part.startsWith('.'))) throw new Error('Outside fixture');
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
      const type = types[extname(path)];
      if (!type) throw new Error('Unsupported fixture asset');
      response.setHeader('content-type', type);
      if (proto) response.setHeader('content-security-policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads');
      response.end(viewerPrototypeBytes(file, await readFile(path)));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.CHROME_PATH;
  browser = await chromium.launch(executablePath === undefined ? { channel: 'chrome' } : { executablePath });

  for (const scale of [1, 1.25]) {
    const context = await browser.newContext({ deviceScaleFactor: scale, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#open').click();
    await page.locator('#canvas-viewer [data-go="A"]').click();
    await page.frameLocator('.vw-frame').frameLocator('#present-frame').locator('#scroller').waitFor();
    const engine = page.frames().find(frame => frame.parentFrame() === page.mainFrame());
    const presented = await (await engine.$('#present-frame')).contentFrame();
    const transform = await presented.locator('#app').evaluate(el => getComputedStyle(el).transform);
    assert.match(transform, /^matrix\(0\.\d+/, `the phone must be scaled down so edges fall on fractional pixels: ${transform}`);
    const tool = page.locator('[data-fb-tool="element"]').first();
    const toolOn = async () => {
      if (!(await page.locator('.cf-capture').count())) await tool.click();
      await page.locator('.cf-capture').waitFor();
      // Chrome routes the pointer by the last frame it drew. Until a frame holds the capture layer, a move over
      // the canvas goes to the sandboxed frame under it and the viewer never hears it.
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.waitForTimeout(50);
    };
    await toolOn();

    const boxOf = async (selector) => {
      const box = await presented.locator(selector).boundingBox();
      assert.ok(box, `${selector} has no box`);
      return { left: box.x, top: box.y, width: box.width, height: box.height };
    };
    const shown = (selector) => page.evaluate((css) => {
      const el = document.querySelector(css);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height, name: el.textContent };
    }, selector);
    const same = (a, b) => !!a && !!b && ['left', 'top', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= 1);
    const show = (box) => box ? `${box.name ? `"${box.name}" ` : ''}${['left', 'top', 'width', 'height'].map(key => box[key].toFixed(2)).join(',')}` : 'nothing';
    /** Waits until `read` matches `want`, so a slow answer fails with what was there instead of a timeout. */
    const settle = async (read, want, what) => {
      let last;
      for (const end = Date.now() + 3000; Date.now() < end; await page.waitForTimeout(25)) {
        last = await read();
        if (want(last)) return last;
      }
      assert.fail(`${what}: got ${show(last)}`);
    };
    const outlined = (box, what, name) =>
      settle(() => shown('.cf-hover'), (hover) => same(hover, box) && (name === undefined || hover.name === name), `${what} should outline ${show(box)}${name ? ` "${name}"` : ''}`);
    /** The mark just saved, then deleted so the next check starts with none. */
    const saved = async (what) => {
      const mark = await settle(() => shown('.cf-el.is-open'), Boolean, `${what} should save a mark`);
      // The mark's box comes from the canvas's next layout report.
      await page.waitForTimeout(150);
      const marks = await page.locator('.cf-el').count();
      const final = await shown('.cf-el.is-open');
      await page.locator('[data-fb-del]').first().click();
      await settle(() => page.locator('.cf-el').count(), count => count === 0, `${what} mark should delete`);
      await toolOn();
      return { mark: final ?? mark, marks };
    };
    const point = (box, [fx, fy]) => ({ x: box.left + fx * box.width, y: box.top + fy * box.height });

    // Hover outlines exactly the element under the pointer, with its name; a click saves that outline.
    for (const [on, at, expected, name] of HOVERS) {
      const { x, y } = point(await boxOf(on), at);
      await page.mouse.move(x, y);
      const hover = await outlined(await boxOf(expected), `hover on ${on}`, name);
      await page.mouse.click(x, y);
      const { mark } = await saved(`click on ${on}`);
      assert.ok(same(mark, hover), `click on ${on} saved ${show(mark)}, outline was ${show(hover)}`);
    }

    // Half a pixel either side of an edge, clicked after the outline settles and straight after the move. Chrome
    // hit-tests whole pixels, so either box may be under such a point; the mark must be the one outlined.
    let edgeClicks = 0;
    for (const [inner, ...neighbours] of EDGES) {
      const box = await boxOf(inner);
      const around = [box, ...(await Promise.all(neighbours.map(boxOf)))];
      const either = (what) => settle(() => shown('.cf-hover'), (hover) => around.some(want => same(hover, want)), `${what} should outline ${[inner, ...neighbours].join(' or ')}`);
      const cx = box.left + box.width * 0.3;
      const cy = box.top + box.height / 2;
      const bottom = box.top + box.height;
      for (const [x, y] of [[box.left + 0.5, cy], [box.left - 0.5, cy], [cx, bottom - 0.5], [cx, bottom + 0.5], [cx, box.top + 0.5], [cx, box.top - 0.5]])
        for (const immediate of [false, true]) {
          const what = `${immediate ? 'immediate ' : ''}click near ${inner} at ${x.toFixed(2)},${y.toFixed(2)}`;
          await page.mouse.move(x, y);
          if (!immediate) await either(what);
          await page.mouse.click(x, y);
          const hover = await either(what);
          const { mark } = await saved(what);
          assert.ok(same(mark, hover), `${what} saved ${show(mark)}, outline was ${show(hover)}`);
          edgeClicks++;
        }
    }

    // A click that straddles an outline change: down on one row, onto its neighbour, up. One mark, the neighbour.
    {
      const from = point(await boxOf('#row1-title'), [0.2, 0.5]);
      const to = point(await boxOf('#row2-title'), [0.2, 0.5]);
      await page.mouse.move(from.x, from.y);
      await outlined(await boxOf('#row1-title'), 'straddle start');
      await page.mouse.down();
      await page.mouse.move(to.x, to.y);
      const hover = await outlined(await boxOf('#row2-title'), 'straddle end');
      await page.mouse.up();
      const { mark, marks } = await saved('straddling click');
      assert.equal(marks, 1, 'a straddling click saves exactly one mark');
      assert.ok(same(mark, hover), `straddling click saved ${show(mark)}, outline was ${show(hover)}`);
    }

    // Keyboard: Tab to the card's target and Enter saves the card, not the paragraph at its centre.
    {
      await page.mouse.move(5, 5);
      await tool.click();
      await toolOn();
      let reached = false;
      for (let i = 0; i < 80 && !reached; i++) {
        await page.keyboard.press('Tab');
        reached = await page.evaluate(() => document.activeElement?.getAttribute('data-fb-target') === '#card');
      }
      assert.ok(reached, 'Tab reaches the card target');
      await page.keyboard.press('Enter');
      const { mark } = await saved('Enter on the card target');
      assert.ok(same(mark, await boxOf('#card')), `Enter on the card target saved ${show(mark)}, card is ${show(await boxOf('#card'))}`);
    }

    // Scrolling the inner scroller under a still pointer moves the outline to what is now under it.
    {
      const { x, y } = point(await boxOf('#s2'), [0.5, 0.3]);
      await page.mouse.move(x, y);
      await outlined(await boxOf('#s2'), 'scroller before');
      await page.mouse.wheel(0, 75);
      // Wait out any smooth scroll: the same offset twice, 100 ms apart.
      let before = -1;
      await settle(async () => {
        const top = await presented.locator('#scroller').evaluate(el => el.scrollTop);
        const still = top > 0 && top === before;
        before = top;
        await page.waitForTimeout(100);
        return still;
      }, Boolean, 'the scroller should scroll and stop');
      let under = null;
      for (let i = 1; i <= 12 && !under; i++) {
        const box = await boxOf(`#s${String(i)}`);
        if (x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height) under = `#s${String(i)}`;
      }
      assert.ok(under && under !== '#s2', `another item should be under the pointer: ${String(under)}`);
      await outlined(await boxOf(under), 'scroller after', `Item ${under.slice(2)}`);
    }

    // A full-screen backdrop over content is what is under the pointer, not the row beneath it.
    {
      await presented.locator('#backdrop').evaluate(el => { el.hidden = false; });
      const { x, y } = point(await boxOf('#tap'), [0.5, 0.5]);
      await page.mouse.move(x, y);
      const hover = await outlined(await boxOf('#backdrop'), 'backdrop');
      await page.mouse.click(x, y);
      const { mark } = await saved('click on the backdrop');
      assert.ok(same(mark, hover), `click on the backdrop saved ${show(mark)}, outline was ${show(hover)}`);
      const sheet = point(await boxOf('#sheet'), [0.5, 0.5]);
      await page.mouse.move(sheet.x, sheet.y);
      await outlined(await boxOf('#sheet'), 'sheet', 'Share map');
      await presented.locator('#backdrop').evaluate(el => { el.hidden = true; });
    }

    await checkStepping(page, presented, `Scale ${String(scale)}, phone presentation`);

    // A tablet canvas fits the iframe itself. The earlier phone fixture only scaled
    // content inside the iframe. Chrome's cross-frame boundingBox does not account
    // for CSS zoom here, so use the known fit factor and the local DOM rectangle.
    const tablet = engine.locator('#present-frame');
    for (const fit of ['zoom', 'transform']) {
      const factor = 0.5;
      await tablet.evaluate((frame, mode) => {
        frame.style.cssText = 'position:fixed; inset:120px auto auto 100px; width:800px; height:1228px; max-width:none; max-height:none; border:0; transform-origin:0 0; z-index:20';
        frame.style.zoom = mode === 'zoom' ? '0.5' : '1';
        frame.style.transform = mode === 'transform' ? 'scale(0.5)' : 'none';
      }, fit);
      await toolOn();
      const frameBox = await tablet.boundingBox();
      assert.ok(frameBox && Math.abs(frameBox.width - 400) <= 1 && Math.abs(frameBox.height - 614) <= 1, `Check ${fit} on the frame itself`);
      const fitted = async (selector) => {
        const r = await presented.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
        return { left: frameBox.x + r.left * factor, top: frameBox.y + r.top * factor, width: r.width * factor, height: r.height * factor };
      };
      for (const [selector, name] of [['#card-h', 'Weekly summary'], ['#delete-icon', 'svg in Delete'], ['#row1-title', 'Alpha map']]) {
        const box = await fitted(selector);
        const { x, y } = point(box, [0.5, 0.5]);
        await page.mouse.move(x, y);
        await outlined(box, `${fit} on ${selector}`, name);
        if (selector === '#row1-title') {
          await page.locator('.cf-capture').focus();
          await page.keyboard.press('ArrowUp');
          await outlined(await fitted('#row1'), `${fit} stepped row`);
          await page.keyboard.press('ArrowDown');
          await outlined(box, `${fit} back to title`, name);
        }
        await page.mouse.click(x, y);
        if (selector === '#card-h') {
          // Rescale a wrapper only. No pointer input, iframe mutation, or window resize
          // should be needed to move a mark that was already saved.
          await settle(() => shown('.cf-el.is-open'), mark => same(mark, box), 'original saved mark');
          await tablet.evaluate(frame => {
            const wrapper = frame.parentElement;
            wrapper.style.transformOrigin = '0 0';
            wrapper.style.transform = 'scale(0.8)';
          });
          const moved = await tablet.boundingBox();
          assert.ok(moved && Math.abs(moved.width - 320) <= 1, 'the ancestor must actually scale the frame');
          const after = {
            left: moved.x + (box.left - frameBox.x) * 0.8, top: moved.y + (box.top - frameBox.y) * 0.8,
            width: box.width * 0.8, height: box.height * 0.8,
          };
          await settle(() => shown('.cf-el.is-open'), mark => same(mark, after), `${fit} ancestor should move the saved mark to ${show(after)}`);
          await tablet.evaluate(frame => {
            frame.parentElement.style.removeProperty('transform');
            frame.parentElement.style.removeProperty('transform-origin');
          });
          await settle(() => shown('.cf-el.is-open'), mark => same(mark, box), 'restored saved mark');
        }
        const { mark } = await saved(`${fit} on ${selector}`);
        assert.ok(same(mark, box), `${fit} saved ${show(mark)}, expected ${show(box)}`);
      }
      console.log(`Scale ${String(scale)}: fitted tablet via CSS ${fit} passed.`);
    }

    assert.deepEqual(errors, [], 'no page errors');
    console.log(`Scale ${String(scale)}: ${String(HOVERS.length)} structures outlined and saved, ${String(edgeClicks)} edge clicks, straddle, Enter, inner scroll and backdrop passed.`);
    await context.close();
  }
  console.log('Canvas picking passed in Chrome. Browser layout evidence only; native and real devices Not Verified.');
} finally {
  await closeDevicePresentation(browser, server, fixture);
}
