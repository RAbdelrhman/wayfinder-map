import { parseRepoPagePath } from '../repoRoutes.js';
import { isOpenableLink } from '../appLinks.js';
import { parseObjectWebPath } from '../objectLinks.js';

export class DesktopLifecycle {
  private quitPromise: Promise<void> | null = null;

  get isQuitting(): boolean {
    return this.quitPromise !== null;
  }

  shouldHideOnWindowClose(): boolean {
    return !this.isQuitting;
  }

  quit(closeRuntime: () => Promise<void>): Promise<void> {
    this.quitPromise ??= Promise.resolve().then(closeRuntime).catch((error: unknown) => {
      this.quitPromise = null;
      throw error;
    });
    return this.quitPromise;
  }
}

export function isInternalUrl(target: string, expectedOrigin: string | null): boolean {
  if (expectedOrigin === null) return false;
  try {
    return new URL(target).origin === expectedOrigin;
  } catch {
    return false;
  }
}

/**
 * An app page the main window may show: the routes the server answers with a page, as `server.ts` maps them.
 * Anything else is a raw file, asset or API response, and the window has no menu or Back to leave one.
 */
export function isAppPageUrl(target: string, expectedOrigin: string | null): boolean {
  if (!isInternalUrl(target, expectedOrigin)) return false;
  const { pathname, search } = new URL(target);
  return ['/', '/new-map', '/settings', '/prototypes'].includes(pathname) || parseRepoPagePath(pathname) !== null || parseObjectWebPath(pathname + search) !== null;
}

/**
 * The one permission the window grants. A Copy button's `navigator.clipboard.writeText` asks for
 * 'clipboard-sanitized-write', so denying every request left each in-page copy silently failing.
 * Only an app page in the top-level frame on the app's own origin gets it. Prototype frames run at
 * an opaque origin from `/proto/` files, which are never app pages, and clipboard read stays denied.
 */
export function allowsPermissionRequest(
  permission: string,
  details: { isMainFrame: boolean; requestingUrl: string },
  appOrigin: string | null,
): boolean {
  return permission === 'clipboard-sanitized-write' && details.isMainFrame && isAppPageUrl(details.requestingUrl, appOrigin);
}

export function isSafeExternalUrl(target: string): boolean {
  return isOpenableLink(target);
}

/**
 * localStorage is scoped to the page origin, so the desktop server needs the same port every launch
 * or saved settings vanish on restart. Try the stable port first; only a busy port falls back to a free one.
 */
export const DESKTOP_PORT = 4479;

export async function startOnStablePort<T>(start: (port: number) => Promise<T>, port = DESKTOP_PORT): Promise<T> {
  try {
    return await start(port);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== 'EADDRINUSE') throw error;
    return start(0);
  }
}
