import { describe, expect, it } from 'vitest';
import { embeddedCanvas } from './embed';
import { canvasHost } from './host';

// Markup-level regression cover. Real taps are exercised by scripts/check-mobile-canvas-frames.mjs in Chrome;
// native touch and scrolling need a device or emulator run.
describe('canvas host page markup', () => {
  const host = canvasHost(embeddedCanvas({ 'p/a.html': { mime: 'text/html', text: '<button>Tap</button>' } }, 'p/index.html', 'a.html', 'light'), 390, 844, 'light');

  it('gives no hidden element a display rule, which would leave an invisible layer over the option', () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(host)?.[1] ?? '';
    const hidden = [...host.matchAll(/<\w+ id="(\w+)"[^>]*\bhidden\b/g)].map(match => match[1]);
    expect(hidden).toContain('failed');
    // An author `display` beats the [hidden] attribute, whatever form the selector takes.
    for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^}]*)\}/g))
      for (const id of hidden)
        if (selector.split(',').some(part => part.includes(`#${id}`) && !part.includes(':not([hidden])')))
          expect(body, selector).not.toMatch(/\bdisplay\s*:/);
  });

  it('clears the failure notice when a slow frame reports ready', () => {
    const ready = /m\?\.kind==='wf-ready'\)\{([^}]*)\}/.exec(host)?.[1] ?? '';
    expect(ready).toContain("querySelector('#failed').hidden=true");
    expect(ready).toContain("frame.style.visibility=''");
  });
});
