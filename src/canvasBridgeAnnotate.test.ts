// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { CANVAS_BRIDGE_SCRIPT } from './canvasBridge.js';
import { setTrustedHtml } from './ui/trustedHtml.js';

/** Runs the wrapper as the option document would, with the viewer as its parent. */
function boot(html: string) {
  setTrustedHtml(document.body, html);
  const parent = { postMessage: vi.fn<(message: Record<string, unknown>, target: string) => void>() };
  Object.defineProperty(window, 'parent', { value: parent, configurable: true });
  new Function(CANVAS_BRIDGE_SCRIPT)();
  const send = (data: Record<string, unknown>): void => {
    window.dispatchEvent(new MessageEvent('message', { data: { wf: 1, ...data } }));
  };
  // happy-dom's MessageEvent drops `source`; the wrapper only takes requests from its parent.
  const from = (data: Record<string, unknown>): void => {
    const event = new MessageEvent('message', { data: { wf: 1, ...data } });
    Object.defineProperty(event, 'source', { value: parent });
    window.dispatchEvent(event);
  };
  const sent = (type: string): Record<string, unknown>[] =>
    parent.postMessage.mock.calls.map(([message]) => message).filter((message) => message['type'] === type);
  return { parent, send, from, sent };
}

describe('wrapper hit tests and marks (#213)', () => {
  it('hides legacy presentation notes and their toggle while keeping board notes visible', () => {
    boot(`<div id="stage"><aside class="note" id="board-note">Option notes</aside></div>
      <div id="present-view"><button id="notes">Notes</button><aside class="note" id="side-note">Legacy feedback</aside></div>`);
    const sidebar = document.querySelector<HTMLElement>('#side-note')!;
    const toggle = document.querySelector<HTMLElement>('#notes')!;
    const boardNote = document.querySelector<HTMLElement>('#board-note')!;
    expect(getComputedStyle(sidebar).display).toBe('none');
    expect(getComputedStyle(toggle).display).toBe('none');
    expect(getComputedStyle(boardNote).display).not.toBe('none');
    // The old engine resets hidden each time an option opens or N is pressed.
    sidebar.hidden = true;
    sidebar.hidden = false;
    expect(getComputedStyle(sidebar).display).toBe('none');
    document.querySelector<HTMLElement>('#present-view')!.hidden = true;
    expect(getComputedStyle(boardNote).display).not.toBe('none');
  });

  it('names what is under the pointer, finds it again, and reads its colour', () => {
    const page = boot(`<main><div class="card"><h3>Continue</h3><p id="long">A paragraph that runs well past forty characters, so it is no name.</p></div>
      <button aria-label="Close the hero">×</button><span style="background-color: rgb(47, 111, 208)">Go</span></main>`);
    const hit = (el: Element, requestId: number, palette = false): Record<string, unknown> => {
      document.elementFromPoint = () => el;
      page.from({ type: 'hitTest', requestId, x: 10, y: 20, palette });
      return page.sent('hit').find((message) => message['requestId'] === requestId)!;
    };
    // A paragraph clicked on is that paragraph: its own words name it, not the card around it.
    const paragraph = hit(document.querySelector('#long')!, 1);
    expect(paragraph).toMatchObject({ wf: 1, name: 'A paragraph that runs well past forty c…', selector: '#long' });
    expect(hit(document.querySelector('button')!, 2)['name']).toBe('Close the hero');
    const span = hit(document.querySelector('span')!, 3, true);
    expect(span).toMatchObject({ name: 'Go', color: '#2f6fd0', selector: 'body > main > span' });
    expect(document.querySelector(span['selector'] as string)).toBe(document.querySelector('span'));
    expect(span['palette']).toEqual(expect.arrayContaining([['#2f6fd0', 'Go']]));
    const bare = hit(document.body, 4);
    expect(bare).toMatchObject({ name: null, selector: null, color: null, rect: null });
    expect(typeof bare['x']).toBe('number');
  });

  it('picks the control a click lands in, not the icon or label inside it, and keeps an unnamed part of a card', () => {
    const page = boot(`<main><button id="map"><svg><path id="glyph"></path></svg><span id="label">Map</span></button>
      <a href="#x" aria-label="Open settings"><i id="cog"></i></a>
      <div class="card"><h3>Session</h3><div id="icon"></div></div>
      <button id="row"><div id="title" style="display: block">#230 Prototype</div><div style="display: flex"><span id="chip">Running</span></div><span id="kind" style="display: block">T3 Code needs you</span></button>
      <label id="field">Name <input id="name"></label><label for="email">Email</label><input id="email"></main>`);
    const hit = (el: Element, requestId: number): Record<string, unknown> => {
      document.elementFromPoint = () => el;
      page.from({ type: 'hitTest', requestId, x: 10, y: 20 });
      return page.sent('hit').find((message) => message['requestId'] === requestId)!;
    };
    expect(hit(document.querySelector('#label')!, 1)).toMatchObject({ name: 'Map', selector: '#map' });
    // A piece of an inline icon is the icon, and the icon in a button is the button.
    expect(hit(document.querySelector('#glyph')!, 2)).toMatchObject({ name: 'Map', selector: '#map' });
    expect(hit(document.querySelector('#cog')!, 3)).toMatchObject({ name: 'Open settings', selector: 'body > main > a' });
    expect(hit(document.querySelector('#icon')!, 4)).toMatchObject({ name: 'div in Session card', selector: '#icon' });
    // A row built as one button: its parts stay pickable.
    expect(hit(document.querySelector('#chip')!, 5)).toMatchObject({ name: 'Running', selector: '#chip' });
    expect(hit(document.querySelector('#title')!, 6)).toMatchObject({ name: '#230 Prototype', selector: '#title' });
    expect(hit(document.querySelector('#name')!, 7)).toMatchObject({ name: 'Name', selector: '#name' });
    expect(hit(document.querySelector('#email')!, 9)).toMatchObject({ name: 'Email', selector: '#email' });
    // Laid out as a block, a span is a part of the row too.
    expect(hit(document.querySelector('#kind')!, 8)).toMatchObject({ name: 'T3 Code needs you', selector: '#kind' });
  });

  it('picks the exact part clicked, and lets an ancestor only name it', () => {
    const page = boot(`<main><ol aria-label="Session history">
        <li id="msg" class="msg"><span>Ramon</span><span>asked for the archive view to keep its filters after a reload</span></li></ol>
      <ul><li id="ann">Ann <div id="avatar" class="avatar" style="display: block"></div></li></ul>
      <div class="card"><h3>Send this reply?</h3><div id="scrim" class="m-scrim wide"></div></div></main>
      <div id="plain"><div id="bare"></div></div>
      <section><h2>Usage</h2><svg id="tiny"><g><path id="tiny-path"></path></g></svg></section>
      <svg id="chart" role="img" aria-label="Weekly sessions"><rect id="bar"></rect></svg>
      <svg id="titled"><title>Revenue</title><circle id="dot"></circle></svg>
      <svg id="map"><g id="region"><path id="coast"></path></g></svg>`);
    const big = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400, x: 0, y: 0, toJSON: () => ({}) };
    for (const id of ['#chart', '#titled', '#map']) document.querySelector(id)!.getBoundingClientRect = () => big;
    const hit = (el: Element, requestId: number): Record<string, unknown> => {
      document.elementFromPoint = () => el;
      page.from({ type: 'hitTest', requestId, x: 10, y: 20 });
      return page.sent('hit').find((message) => message['requestId'] === requestId)!;
    };
    // One message in a labelled list is that message, not the whole list.
    expect(hit(document.querySelector('#msg')!, 1)).toMatchObject({ name: 'li.msg in Session history', selector: '#msg' });
    // A block part of a short-text item is the part; the item names it.
    expect(hit(document.querySelector('#avatar')!, 2)).toMatchObject({ name: 'div.avatar in Ann', selector: '#avatar' });
    expect(hit(document.querySelector('#scrim')!, 3)).toMatchObject({ name: 'div.m-scrim in Send this reply? card', selector: '#scrim' });
    expect(hit(document.querySelector('#bare')!, 4)).toMatchObject({ name: 'div', selector: '#bare' });
    // An icon is one part: a path in it picks the svg. Without layout it reports 0 by 0, which is icon-sized.
    expect(hit(document.querySelector('#tiny-path')!, 5)).toMatchObject({ name: 'svg in Usage section', selector: '#tiny' });
    // A labelled picture is picked whole, however large; a large unlabelled drawing keeps the shape clicked.
    expect(hit(document.querySelector('#bar')!, 6)).toMatchObject({ name: 'Weekly sessions', selector: '#chart' });
    expect(hit(document.querySelector('#dot')!, 7)).toMatchObject({ name: 'Revenue', selector: '#titled' });
    expect(hit(document.querySelector('#coast')!, 8)).toMatchObject({ name: 'path', selector: '#coast' });
  });

  it('answers for the element a selector names, and falls back to the point when it names nothing', () => {
    const page = boot('<main><p id="a">Alpha</p><p id="b">Beta</p></main>');
    document.elementFromPoint = () => document.querySelector('#b');
    page.from({ type: 'hitTest', requestId: 1, x: 10, y: 20, selector: '#a' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 1, name: 'Alpha', selector: '#a' });
    page.from({ type: 'hitTest', requestId: 2, x: 10, y: 20, selector: '#gone' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 2, name: 'Beta', selector: '#b' });
    page.from({ type: 'hitTest', requestId: 3, x: 10, y: 20, selector: '###' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 3, selector: '#b' });
    page.from({ type: 'hitTest', requestId: 4, x: 10, y: 20, selector: 'body' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 4, selector: '#b' });
  });

  it('sends the containers around the hit, innermost first, skipping a wrapper the same size and stopping below body', () => {
    const page = boot(`<main id="app"><ol id="rows" aria-label="Recent maps"><li id="row"><div id="wrap"><div id="title">Alpha map</div></div><div>3 tickets</div></li></ol></main>`);
    const box = (left: number, top: number, width: number, height: number) => () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
    document.querySelector('#title')!.getBoundingClientRect = box(20, 20, 100, 20);
    // Within a pixel of the title: the same box, so no visible step.
    document.querySelector('#wrap')!.getBoundingClientRect = box(20.5, 20, 100.5, 20);
    document.querySelector('#row')!.getBoundingClientRect = box(10, 10, 300, 50);
    document.querySelector('#rows')!.getBoundingClientRect = box(0, 0, 400, 300);
    document.querySelector('#app')!.getBoundingClientRect = box(0, 0, 800, 600);
    document.elementFromPoint = () => document.querySelector('#title');
    page.from({ type: 'hitTest', requestId: 1, x: 30, y: 30 });
    expect(page.sent('hit').at(-1)!['chain']).toEqual([
      { name: 'Alpha map3 tickets', selector: '#row', rect: { left: 10, top: 10, width: 300, height: 50 } },
      { name: 'Recent maps', selector: '#rows', rect: { left: 0, top: 0, width: 400, height: 300 } },
      { name: 'main', selector: '#app', rect: { left: 0, top: 0, width: 800, height: 600 } },
    ]);
    // A selector hit carries the chain of the element it names.
    page.from({ type: 'hitTest', requestId: 2, x: 30, y: 30, selector: '#row' });
    expect((page.sent('hit').at(-1)!['chain'] as { selector: string }[]).map((part) => part.selector)).toEqual(['#rows', '#app']);
    // Nothing picked, no chain.
    document.elementFromPoint = () => document.body;
    page.from({ type: 'hitTest', requestId: 3, x: 30, y: 30 });
    expect(page.sent('hit').at(-1)).not.toHaveProperty('chain');
  });

  it('caps the chain so the message stays small', () => {
    const depth = 20;
    const page = boot(`${'<div>'.repeat(depth)}<p id="deep">Deep</p>${'</div>'.repeat(depth)}`);
    let size = 10;
    for (const el of [document.querySelector('#deep')!, ...[...document.querySelectorAll('div')].reverse()]) {
      const grown = (size += 10);
      el.getBoundingClientRect = () => ({ left: 0, top: 0, width: grown, height: grown, right: grown, bottom: grown, x: 0, y: 0, toJSON: () => ({}) });
    }
    document.elementFromPoint = () => document.querySelector('#deep');
    page.from({ type: 'hitTest', requestId: 1, x: 5, y: 5 });
    expect(page.sent('hit').at(-1)!['chain']).toHaveLength(12);
  });

  it('moves the presented option’s chain into the board’s coordinates, like its rect', () => {
    const page = boot('<div id="present-view"><iframe id="present-frame"></iframe></div>');
    const frame = document.querySelector<HTMLIFrameElement>('#present-frame')!;
    const child = { postMessage: vi.fn() };
    Object.defineProperty(frame, 'contentWindow', { value: child });
    frame.getBoundingClientRect = () => ({ left: 100, top: 40, width: 400, height: 600, right: 500, bottom: 640, x: 100, y: 40, toJSON: () => ({}) });
    const event = new MessageEvent('message', {
      data: {
        wf: 1,
        type: 'hit',
        requestId: 1,
        x: 0.1,
        y: 0.1,
        name: 'Alpha map',
        selector: '#title',
        color: null,
        rect: { left: 10, top: 10, width: 50, height: 20 },
        chain: [{ name: 'Row', selector: '#row', rect: { left: 5, top: 5, width: 200, height: 40 } }, { name: 'Broken', selector: '#x' }],
      },
    });
    Object.defineProperty(event, 'source', { value: child });
    window.dispatchEvent(event);
    expect(page.sent('hit').at(-1)).toMatchObject({
      rect: { left: 110, top: 50, width: 50, height: 20 },
      // An entry without a box goes on as it came, for the viewer to reject.
      chain: [{ name: 'Row', selector: '#row', rect: { left: 105, top: 45, width: 200, height: 40 } }, { name: 'Broken', selector: '#x' }],
    });
  });

  it('writes a selector that finds each element again, SVG camelCase included', () => {
    const page = boot(`<main><p>One</p><p>Two</p><svg><defs><linearGradient><stop></stop></linearGradient><clipPath><rect></rect></clipPath></defs>
      <foreignObject><div>Inside</div></foreignObject><foreignObject><span>Also</span></foreignObject></svg><p id="dup">x</p><p id="dup">y</p></main>`);
    expect(document.querySelector('foreignObject')?.localName).toBe('foreignObject');
    const all = [...document.body.querySelectorAll('*')];
    all.forEach((el, i) => el.setAttribute('data-i', String(i)));
    for (const [i, el] of all.entries()) {
      page.from({ type: 'hitTest', requestId: 100 + i, x: 0, y: 0, selector: `[data-i="${String(i)}"]` });
      const selector = page.sent('hit').find((message) => message['requestId'] === 100 + i)!['selector'] as string;
      expect(document.querySelector(selector), selector).toBe(el);
    }
    expect(page.sent('hit').find((message) => message['requestId'] === 100 + all.findIndex((el) => el.localName === 'foreignObject'))!['selector']).toBe(
      'body > main > svg > foreignObject:nth-of-type(1)',
    );
  });

  it('keeps a pin on its element, and scrolls the inner pane under the pointer', async () => {
    const page = boot('<main id="pane" style="overflow: auto; height: 100px"><p id="row">Row</p></main>');
    const row = document.querySelector('#row')!;
    let top = 100;
    row.getBoundingClientRect = () => ({ left: 10, top, width: 200, height: 40, right: 210, bottom: top + 40, x: 10, y: top, toJSON: () => ({}) });
    document.elementFromPoint = () => row;
    page.from({ type: 'hitTest', requestId: 1, x: 60, y: 110, palette: false });
    expect(page.sent('hit').at(-1)).toMatchObject({ selector: '#row', ax: 0.25, ay: 0.25 });

    const pane = document.querySelector<HTMLElement>('#pane')!;
    Object.defineProperty(pane, 'scrollHeight', { value: 500 });
    Object.defineProperty(pane, 'clientHeight', { value: 100 });
    const scrollBy = vi.fn();
    pane.scrollBy = scrollBy as unknown as HTMLElement['scrollBy'];
    page.from({ type: 'scroll', dx: 0, dy: 120, x: 60, y: 110 });
    expect(scrollBy).toHaveBeenCalledWith(0, 120);

    top = 40; // the pane scrolled the row up
    page.from({ type: 'marks', marks: [{ id: 1, x: 0.9, y: 0.9, selector: '#row', ax: 0.25, ay: 0.25 }] });
    await vi.waitFor(() => expect(page.sent('layout').length).toBeGreaterThan(0));
    expect((page.sent('layout').at(-1)!['marks'] as { rect: { left: number; top: number } }[])[0]!.rect).toMatchObject({ left: 60, top: 50 });
  });

  it('hands points on the presented option to it, and misses the canvas’s own chrome over it', () => {
    const page = boot('<div id="present-view"><aside id="side-note">Notes</aside><iframe id="present-frame"></iframe></div>');
    const frame = document.querySelector<HTMLIFrameElement>('#present-frame')!;
    const child = { postMessage: vi.fn() };
    Object.defineProperty(frame, 'contentWindow', { value: child });
    frame.getBoundingClientRect = () => ({ left: 0, top: 40, width: 800, height: 600, right: 800, bottom: 640, x: 0, y: 40, toJSON: () => ({}) });
    document.elementFromPoint = () => frame;
    page.from({ type: 'hitTest', requestId: 1, x: 100, y: 140, palette: false });
    expect(child.postMessage).toHaveBeenCalledWith({ wf: 1, type: 'hitTest', requestId: 1, x: 100, y: 100, palette: false }, '*');
    // The element the viewer named travels with the moved point.
    page.from({ type: 'hitTest', requestId: 3, x: 100, y: 140, selector: '#row > span' });
    expect(child.postMessage).toHaveBeenLastCalledWith({ wf: 1, type: 'hitTest', requestId: 3, x: 100, y: 100, palette: false, selector: '#row > span' }, '*');
    document.elementFromPoint = () => document.querySelector('#side-note');
    page.from({ type: 'hitTest', requestId: 2, x: 700, y: 140, palette: false });
    expect(page.sent('hit').at(-1)).toEqual({ wf: 1, type: 'hit', requestId: 2, miss: true });
  });

  it('converts both ways through a fitted tablet, including steps, keyboard, pin anchors and wheel motion', () => {
    const page = boot('<div id="present-view"><iframe id="present-frame" style="border:0"></iframe></div>');
    const frame = document.querySelector<HTMLIFrameElement>('#present-frame')!;
    const child = { postMessage: vi.fn() };
    Object.defineProperties(frame, {
      contentWindow: { value: child },
      offsetWidth: { value: 800 },
      offsetHeight: { value: 1228 },
    });
    const shown = { left: 100, top: 40, width: 500, height: 614 };
    frame.getBoundingClientRect = () => new DOMRect(shown.left, shown.top, shown.width, shown.height);
    document.elementFromPoint = () => frame;
    const reply = (message: object): void => {
      const event = new MessageEvent('message', { data: { wf: 1, ...message } });
      Object.defineProperty(event, 'source', { value: child });
      window.dispatchEvent(event);
    };
    page.from({ type: 'hitTest', requestId: 1, x: 160, y: 370, palette: true });
    expect(child.postMessage).toHaveBeenLastCalledWith({ wf: 1, type: 'hitTest', requestId: 1, x: 96, y: 660, palette: true }, '*');
    page.from({ type: 'scroll', x: 160, y: 370, dx: 5, dy: 32 });
    expect(child.postMessage).toHaveBeenLastCalledWith({ wf: 1, type: 'scroll', x: 96, y: 660, dx: 8, dy: 64 }, '*');
    const rect = { left: 80, top: 640, width: 128, height: 24 };
    const expected = { left: 150, top: 360, width: 80, height: 12 };
    const item = { rect, selector: '#item', name: 'Inspection' };
    reply({ type: 'hit', requestId: 1, ...item, x: 0.12, y: 0.54, ax: 0.125, ay: 0.8,
      chain: [{ ...item, selector: '#row', rect: { ...rect, left: 0, width: 800 } }] });
    expect(page.sent('hit').at(-1)).toMatchObject({
      rect: expected, x: 0.12, y: 0.54, ax: 0.125, ay: 0.8,
      chain: [{ selector: '#row', rect: { ...expected, left: 100, width: 500 } }],
    });
    reply({ type: 'targets', items: [item] });
    expect(page.sent('targets').at(-1)).toMatchObject({ items: [{ ...item, rect: expected }] });
    const layout = { type: 'layout', marks: [{ id: 1, rect }, { id: 2, rect: { ...rect, width: 0, height: 0 } }, { id: 3, rect: null }] };
    reply(layout);
    expect(page.sent('layout').at(-1)).toMatchObject({ viewport: shown, marks: [
      { id: 1, rect: expected }, { id: 2, rect: { ...expected, width: 0, height: 0 } }, { id: 3, rect: null },
    ] });
    // Actual size, with the frame scrolled partly out of view.
    Object.assign(shown, { top: -150, width: 800, height: 1228 });
    reply(layout);
    expect(page.sent('layout').at(-1)).toMatchObject({ viewport: shown });
    expect(page.sent('layout').at(-1)?.['marks']).toContainEqual({ id: 1, rect: { ...rect, left: 180, top: 490 } });
  });

  it('asks for saved positions again after only a presentation ancestor changes scale', async () => {
    const page = boot('<div id="present-view"><div id="wrapper"><iframe id="present-frame"></iframe></div></div>');
    const frame = document.querySelector<HTMLIFrameElement>('#present-frame')!;
    const wrapper = document.getElementById('wrapper')!;
    const child = { postMessage: vi.fn() };
    Object.defineProperty(frame, 'contentWindow', { value: child });
    const marks = [{ id: 21, selector: '#item' }];
    page.from({ type: 'marks', marks });
    child.postMessage.mockClear();
    wrapper.style.transform = 'scale(0.625)';
    await vi.waitFor(() => expect(child.postMessage).toHaveBeenCalledWith({ wf: 1, type: 'marks', marks }, '*'));
    child.postMessage.mockClear();
    wrapper.classList.add('actual-size');
    await vi.waitFor(() => expect(child.postMessage).toHaveBeenCalledWith({ wf: 1, type: 'marks', marks }, '*'));
    child.postMessage.mockClear();
    wrapper.dispatchEvent(new Event('transitionend'));
    expect(child.postMessage).toHaveBeenCalledWith({ wf: 1, type: 'marks', marks }, '*');
  });

  it('lists the named elements on screen for keyboard selection', () => {
    const page = boot('<main><article><h3>Continue</h3><p>Text</p></article><button aria-label="Close">×</button><span>tiny</span></main>');
    for (const el of document.querySelectorAll('main *'))
      (el as HTMLElement).getBoundingClientRect = () => ({ left: 10, top: 20, width: el.tagName === 'SPAN' ? 4 : 120, height: 30, right: 130, bottom: 50, x: 10, y: 20, toJSON: () => ({}) });
    page.from({ type: 'targets' });
    const names = (page.sent('targets').at(-1)!['items'] as { name: string }[]).map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(['Continue', 'Continue card', 'Close']));
    expect(names).not.toContain('tiny');
    const items = page.sent('targets').at(-1)!['items'] as { name: string; selector: string }[];
    expect(items.find((item) => item.name === 'Close')?.selector).toBe('body > main > button');
    // Each target is named as itself and its selector picks exactly it, wherever the point would land.
    document.elementFromPoint = () => document.querySelector('main');
    items.forEach((item, i) => {
      page.from({ type: 'hitTest', requestId: i + 1, x: 20, y: 30, selector: item.selector });
      expect(page.sent('hit').at(-1)).toMatchObject({ name: item.name, selector: item.selector });
    });
  });

  it('keeps controls in a long target list, in page order', () => {
    const rows = Array.from({ length: 160 }, (_, i) => `<li>Row ${String(i)}</li>`).join('');
    const page = boot(`<main><ul>${rows}</ul><button id="save">Save</button></main>`);
    for (const el of document.querySelectorAll('main *'))
      (el as HTMLElement).getBoundingClientRect = () => ({ left: 10, top: 20, width: 120, height: 30, right: 130, bottom: 50, x: 10, y: 20, toJSON: () => ({}) });
    // Each row has its own name, so none is a duplicate of another.
    page.from({ type: 'targets' });
    const names = (page.sent('targets').at(-1)!['items'] as { name: string }[]).map((item) => item.name);
    expect(names).toHaveLength(150);
    expect(names).toContain('Save');
    expect(names.indexOf('Save')).toBe(149);
  });

  it('answers for the point when a named element is hidden, and leaves out a selector too long to send', () => {
    const page = boot('<main><p id="a">Alpha</p><p id="b">Beta</p></main>');
    document.elementFromPoint = () => document.querySelector('#b');
    document.querySelector<HTMLElement>('#a')!.style.display = 'none';
    page.from({ type: 'hitTest', requestId: 1, x: 10, y: 20, selector: '#a' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 1, name: 'Beta', selector: '#b' });
    document.querySelector<HTMLElement>('#a')!.style.display = '';
    document.querySelector<HTMLElement>('#a')!.style.visibility = 'hidden';
    page.from({ type: 'hitTest', requestId: 2, x: 10, y: 20, selector: '#a' });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 2, name: 'Beta', selector: '#b' });
    // Nested deeper than a selector the viewer accepts: the hit still answers, with no selector.
    let deep = '<span id="leaf">Leaf</span>';
    for (let i = 0; i < 400; i++) deep = `<div>${deep}</div>`;
    setTrustedHtml(document.querySelector('main')!, deep);
    const leaf = document.querySelector('#leaf')!;
    leaf.removeAttribute('id');
    document.elementFromPoint = () => leaf;
    // Each wrapper a pixel larger than the one inside it, so each is a step out.
    for (const [i, el] of [...document.querySelectorAll('main *')].entries())
      (el as HTMLElement).getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000 - i, height: 1000 - i, right: 1000 - i, bottom: 1000 - i, x: 0, y: 0, toJSON: () => ({}) });
    page.from({ type: 'hitTest', requestId: 3, x: 10, y: 20 });
    expect(page.sent('hit').at(-1)).toMatchObject({ requestId: 3, name: 'Leaf', selector: null });
    // Its containers too deep to name by selector are left out of the steps; the shallow ones stay.
    const chain = page.sent('hit').at(-1)!['chain'] as { selector: unknown }[];
    expect(chain.length).toBeGreaterThan(0);
    expect(chain.every((part) => typeof part.selector === 'string' && part.selector.length <= 2000)).toBe(true);
    for (const el of document.querySelectorAll('main *'))
      (el as HTMLElement).getBoundingClientRect = () => ({ left: 10, top: 20, width: 120, height: 30, right: 130, bottom: 50, x: 10, y: 20, toJSON: () => ({}) });
    page.from({ type: 'targets' });
    const items = page.sent('targets').at(-1)!['items'] as { selector: string }[];
    expect(items.every((item) => item.selector.length <= 2000)).toBe(true);
  });

  it('reports where tracked marks are, and ignores requests from anything but its parent', async () => {
    const page = boot('<main><p id="a">A</p></main>');
    page.send({ type: 'marks', marks: [{ id: 7, x: 0, y: 0 }] });
    page.from({ type: 'marks', marks: [{ id: 1, x: 0.5, y: 0.5 }, { id: 2, selector: '#a' }, { id: 3, selector: '###' }, { nope: true }] });
    // Every wrapper booted in this window answers; each reports the same marks.
    await vi.waitFor(() => expect(page.sent('layout').length).toBeGreaterThan(0));
    const layout = page.sent('layout').at(-1)!;
    expect(page.sent('layout').every((message) => (message['marks'] as unknown[]).length === 3)).toBe(true);
    expect((layout['marks'] as { id: number; rect: unknown }[]).map((mark) => [mark.id, mark.rect === null])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect(layout['viewport']).toMatchObject({ left: 0, top: 0 });
  });
});
