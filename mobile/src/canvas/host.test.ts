import { describe, expect, it } from 'vitest';
import { embeddedCanvas } from './embed';
import { canvasHost } from './host';

describe('canvas host page', () => {
  it('lets a hidden overlay stay hidden, so taps and scrolls reach the option', () => {
    const host = canvasHost(embeddedCanvas({ 'p/a.html': { mime: 'text/html', text: '<button>Tap</button>' } }, 'p/index.html', 'a.html', 'light'), 390, 844, 'light');
    const css = /<style>([\s\S]*?)<\/style>/.exec(host)?.[1] ?? '';
    // An author `display` beats the [hidden] attribute, which would leave an invisible layer over the frame.
    for (const [, id] of host.matchAll(/<\w+ id="(\w+)"[^>]*\bhidden\b/g))
      expect(css, `#${id}`).not.toMatch(new RegExp(`#${id}\\{[^}]*\\bdisplay:`));
    expect(host).toMatch(/<p id="failed"[^>]*hidden/);
  });
});
