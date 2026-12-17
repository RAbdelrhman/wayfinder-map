import { describe, expect, it, vi } from 'vitest';

import { DESKTOP_PORT, DesktopLifecycle, allowsPermissionRequest, isAppPageUrl, isInternalUrl, isSafeExternalUrl, startOnStablePort } from './lifecycle.js';

describe('DesktopLifecycle', () => {
  it('keeps window-close behavior and permits retry when quit preparation fails', async () => {
    const lifecycle = new DesktopLifecycle();
    const closeRuntime = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Runtime close failed'))
      .mockResolvedValue(undefined);
    await expect(lifecycle.quit(closeRuntime)).rejects.toThrow(
      'Runtime close failed',
    );
    expect(lifecycle.isQuitting).toBe(false);
    expect(lifecycle.shouldHideOnWindowClose()).toBe(true);
    await lifecycle.quit(closeRuntime);
    expect(closeRuntime).toHaveBeenCalledTimes(2);
    expect(lifecycle.isQuitting).toBe(true);
  });

  it('hides ordinary window closes and lets a requested quit close the window', async () => {
    const lifecycle = new DesktopLifecycle();
    const closeRuntime = vi.fn(async () => undefined);
    expect(lifecycle.shouldHideOnWindowClose()).toBe(true);
    await Promise.all([lifecycle.quit(closeRuntime), lifecycle.quit(closeRuntime)]);
    expect(lifecycle.shouldHideOnWindowClose()).toBe(false);
    expect(closeRuntime).toHaveBeenCalledTimes(1);
  });
});

describe('desktop navigation boundary', () => {
  it('accepts only the active loopback origin as internal', () => {
    expect(isInternalUrl('http://127.0.0.1:4481/repos/owner/repo', 'http://127.0.0.1:4481')).toBe(true);
    expect(isInternalUrl('http://127.0.0.1:4482/', 'http://127.0.0.1:4481')).toBe(false);
    expect(isInternalUrl('https://example.com/', 'http://127.0.0.1:4481')).toBe(false);
  });

  it('keeps the window off raw files and API responses, which it has no way back from', () => {
    const origin = 'http://127.0.0.1:4481';
    for (const path of ['/', '/new-map', '/settings', '/prototypes', '/prototypes?repo=owner%2Frepo', '/repos/owner/repo?view=archived', '/repos/owner/repo/maps/5?canvas=x', '/repos/owner/repo/prototypes'])
      expect(isAppPageUrl(origin + path, origin)).toBe(true);
    for (const path of ['/open/map/abc', '/open/prototype/id?canvas=prototypes/a.html', '/proto-shot/owner/repo/5-B.jpg', '/proto/owner/repo/prototype%2F5/index.html', '/api/maps', '/app.js', '/styles.css', '/index.html'])
      expect(isAppPageUrl(origin + path, origin)).toBe(false);
    expect(isAppPageUrl('https://example.com/', origin)).toBe(false);
  });

  it('allows only web URLs through the operating-system browser', () => {
    expect(isSafeExternalUrl('https://github.com/owner/repo')).toBe(true);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('startOnStablePort', () => {
  it('uses the stable port when it is free', async () => {
    const start = vi.fn(async (port: number) => port);
    await expect(startOnStablePort(start)).resolves.toBe(DESKTOP_PORT);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('falls back to a free port only when the stable one is busy', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'EADDRINUSE' });
    const start = vi.fn(async (port: number) => {
      if (port !== 0) throw busy;
      return port;
    });
    await expect(startOnStablePort(start)).resolves.toBe(0);
    expect(start.mock.calls).toEqual([[DESKTOP_PORT], [0]]);
  });

  it('rethrows other startup failures', async () => {
    const start = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(startOnStablePort(start)).rejects.toThrow('boom');
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe('desktop permission requests', () => {
  const origin = 'http://127.0.0.1:4479';
  const top = (url: string) => ({ isMainFrame: true, requestingUrl: url });

  it('lets the app’s own top-level pages write the clipboard, so Copy buttons work', () => {
    for (const path of ['/', '/settings', '/repos/octo/repo/maps/7']) {
      expect(allowsPermissionRequest('clipboard-sanitized-write', top(origin + path), origin)).toBe(true);
    }
  });

  it('refuses clipboard writes from other origins and before the server is up', () => {
    expect(allowsPermissionRequest('clipboard-sanitized-write', top('http://127.0.0.1:4480/'), origin)).toBe(false);
    expect(allowsPermissionRequest('clipboard-sanitized-write', top('https://example.com/'), origin)).toBe(false);
    expect(allowsPermissionRequest('clipboard-sanitized-write', top('data:text/html,x'), origin)).toBe(false);
    expect(allowsPermissionRequest('clipboard-sanitized-write', top(origin + '/'), null)).toBe(false);
  });

  it('refuses sandboxed prototype frames, as a subframe or loaded on their own', () => {
    const proto = origin + '/proto/octo/repo/prototype%2F1/index.html';
    expect(allowsPermissionRequest('clipboard-sanitized-write', { isMainFrame: false, requestingUrl: proto }, origin)).toBe(false);
    expect(allowsPermissionRequest('clipboard-sanitized-write', { isMainFrame: false, requestingUrl: origin + '/' }, origin)).toBe(false);
    expect(allowsPermissionRequest('clipboard-sanitized-write', top(proto), origin)).toBe(false);
  });

  it('keeps every other permission denied, clipboard read included', () => {
    for (const permission of ['clipboard-read', 'deprecated-sync-clipboard-read', 'media', 'notifications', 'geolocation', 'openExternal', 'unknown']) {
      expect(allowsPermissionRequest(permission, top(origin + '/'), origin)).toBe(false);
    }
  });
});
