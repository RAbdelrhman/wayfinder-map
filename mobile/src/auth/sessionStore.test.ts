import { describe, expect, it } from 'vitest';

import type { Session } from './deviceFlow';
import { createSessionStore, restoreSession, SESSION_KEY, type KeyValueStore } from './sessionStore';

const session: Session = { token: 'gho_abc', login: 'octocat', name: 'Mona Lisa', signedInAt: 1_000_000 };

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => void data.set(key, value),
    remove: async (key) => void data.delete(key),
  };
}

describe('createSessionStore', () => {
  it('remembers confirmed rejection over restart without retaining the token or invalidating a later login', async () => {
    const kv = memoryStore();
    const store = createSessionStore(kv);
    await store.save(session);
    await store.reject(session);
    expect(kv.data.get(SESSION_KEY)).not.toContain(session.token);
    await expect(restoreSession(createSessionStore(kv))).rejects.toMatchObject({ login: session.login });
    const newer = { ...session, token: 'different' };
    await store.save(newer);
    await store.reject(session);
    expect(await store.load()).toEqual(newer);
  });
  it('saves the session under one key and loads it back', async () => {
    const kv = memoryStore();
    const store = createSessionStore(kv);
    expect(await store.load()).toBeNull();
    await store.save(session);
    expect([...kv.data.keys()]).toEqual([SESSION_KEY]);
    expect(await store.load()).toEqual(session);
  });

  it('keeps a missing profile name as null', async () => {
    const store = createSessionStore(memoryStore());
    await store.save({ ...session, name: null });
    expect(await store.load()).toEqual({ ...session, name: null });
  });

  it('keeps the refresh token over a restart and drops an unreadable one', async () => {
    const kv = memoryStore();
    const expiring = { ...session, refresh: { token: 'ghr_abc', expiresAt: 2_000_000 } };
    await createSessionStore(kv).save(expiring);
    expect(await createSessionStore(kv).load()).toEqual(expiring);
    kv.data.set(SESSION_KEY, JSON.stringify({ ...session, refresh: { token: 'ghr_abc' } }));
    expect(await createSessionStore(kv).load()).toEqual(session);
  });

  it('stores a renewed token only for the sign-in it belongs to', async () => {
    const kv = memoryStore();
    const store = createSessionStore(kv);
    const renewed = { ...session, token: 'gho_new' };
    await store.save(session);
    await store.saveRenewed(renewed);
    expect(await store.load()).toEqual(renewed);

    const later = { ...session, token: 'gho_later', signedInAt: 2_000_000 };
    await store.save(later);
    await store.saveRenewed(renewed);
    expect(await store.load()).toEqual(later);

    await store.clear();
    await store.saveRenewed(renewed);
    expect(await store.load()).toBeNull();
  });

  it('does not report a renewed token as saved over an unreadable entry', async () => {
    const kv = memoryStore();
    kv.data.set(SESSION_KEY, 'garbled');
    await expect(createSessionStore(kv).saveRenewed(session)).rejects.toThrow('Unreadable');
    expect(kv.data.get(SESSION_KEY)).toBe('garbled');
  });

  it('clear removes the session', async () => {
    const kv = memoryStore();
    const store = createSessionStore(kv);
    await store.save(session);
    await store.clear();
    expect(kv.data.size).toBe(0);
    expect(await store.load()).toBeNull();
  });

  it('distinguishes locked storage from an absent session', async () => {
    const store = createSessionStore({
      ...memoryStore(),
      get: async () => {
        throw new Error('key invalidated');
      },
    });
    await expect(restoreSession(store, async () => {})).rejects.toThrow('key invalidated');
  });

  it('restores a previous install after two transient keychain failures without writing', async () => {
    const kv = memoryStore();
    kv.data.set(SESSION_KEY, JSON.stringify(session));
    let reads = 0;
    const store = createSessionStore({ ...kv, get: async key => {
      if (++reads < 3) throw new Error('locked');
      return kv.get(key);
    } });
    expect(await restoreSession(store, async () => {})).toEqual(session);
    expect(reads).toBe(3);
    expect(kv.data.get(SESSION_KEY)).toBe(JSON.stringify(session));
  });

  it('does not claim a successful sign-in when the write was lost', async () => {
    const store = createSessionStore({ ...memoryStore(), set: async () => {} });
    await expect(store.save(session)).rejects.toThrow('verified');
  });

  it.each([
    ['an empty value', ''],
    ['text that is not JSON', 'gho_abc'],
    ['JSON that is not an object', '"gho_abc"'],
    ['a session without a token', JSON.stringify({ login: 'octocat', signedInAt: 1 })],
    ['a session without a login', JSON.stringify({ token: 'gho_abc', signedInAt: 1 })],
    ['a session without a sign-in time', JSON.stringify({ token: 'gho_abc', login: 'octocat' })],
  ])('keeps %s separate from an empty keychain', async (_label, raw) => {
    const kv = memoryStore();
    kv.data.set(SESSION_KEY, raw);
    await expect(createSessionStore(kv).load()).rejects.toThrow('Unreadable');
    expect(kv.data.get(SESSION_KEY)).toBe(raw);
  });

  it('lets a save failure reach the caller', async () => {
    const store = createSessionStore({
      ...memoryStore(),
      set: async () => {
        throw new Error('disk full');
      },
    });
    await expect(store.save(session)).rejects.toThrow('disk full');
  });
});
