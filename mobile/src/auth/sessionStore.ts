// The GitHub session (token, login, name, sign-in time) lives only in the phone's secure storage:
// Keychain on iOS, Keystore on Android.
import type { Refresh, Session } from './deviceFlow';

export type KeyValueStore = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

export const SESSION_KEY = 'wayfinder.github.session';
export class ReconnectRequired extends Error {
  constructor(readonly login: string) { super('GitHub authorization required'); }
}

export type SessionStore = {
  load: () => Promise<Session | null>;
  save: (session: Session) => Promise<void>;
  /** Replaces the stored token of this same sign-in. Writes nothing after a sign-out or a newer sign-in. */
  saveRenewed: (session: Session) => Promise<void>;
  reject: (session: Session) => Promise<void>;
  clear: () => Promise<void>;
};

function parseRefresh(value: unknown): Refresh | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { token, expiresAt } = value as Record<string, unknown>;
  return typeof token === 'string' && token && typeof expiresAt === 'number' ? { token, expiresAt } : undefined;
}

function parseSession(raw: string): Session | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { token, login, name, signedInAt, refresh: storedRefresh } = value as Record<string, unknown>;
    if ('reconnect' in value && value.reconnect === true && typeof login === 'string' && login)
      throw new ReconnectRequired(login);
    if (typeof token !== 'string' || !token || typeof login !== 'string' || !login) return null;
    if (typeof signedInAt !== 'number') return null;
    const refresh = parseRefresh(storedRefresh);
    return { token, login, name: typeof name === 'string' ? name : null, signedInAt, ...(refresh && { refresh }) };
  } catch (error) {
    if (error instanceof ReconnectRequired) throw error;
    return null;
  }
}

export function createSessionStore(store: KeyValueStore): SessionStore {
  let writes = Promise.resolve();
  function serialize(operation: () => Promise<void>) {
    const next = writes.then(operation);
    writes = next.catch(() => undefined);
    return next;
  }
  async function write(session: Session) {
    const raw = JSON.stringify(session);
    await store.set(SESSION_KEY, raw);
    if ((await store.get(SESSION_KEY)) !== raw) throw new Error('Session write could not be verified');
  }
  return {
    async load() {
      const raw = await store.get(SESSION_KEY);
      if (raw === null) return null;
      const session = parseSession(raw);
      if (!session) throw new Error('Unreadable GitHub session');
      return session;
    },
    save: session => serialize(() => write(session)),
    saveRenewed: session => serialize(async () => {
      const raw = await store.get(SESSION_KEY);
      if (raw === null) return;
      const stored = parseSession(raw);
      if (!stored) throw new Error('Unreadable GitHub session');
      if (stored.login === session.login && stored.signedInAt === session.signedInAt) await write(session);
    }),
    reject: session => serialize(async () => {
      const raw = await store.get(SESSION_KEY);
      if (raw && parseSession(raw)?.token === session.token)
        await store.set(SESSION_KEY, JSON.stringify({ reconnect: true, login: session.login }));
    }),
    clear: () => serialize(() => store.remove(SESSION_KEY)),
  };
}

// Secure storage can be temporarily unavailable while the device is unlocking.
export async function restoreSession(
  store: Pick<SessionStore, 'load'>,
  pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  for (const delay of [250, 750]) {
    try {
      return await store.load();
    } catch (error) {
      if (error instanceof ReconnectRequired) throw error;
      await pause(delay);
    }
  }
  return store.load();
}
