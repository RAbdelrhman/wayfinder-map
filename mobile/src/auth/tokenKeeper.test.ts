import { describe, expect, it, vi } from 'vitest';

import { GithubNetworkError, MobileGithub } from '../maps/github';
import type { Session } from './deviceFlow';
import { createSessionStore, SESSION_KEY } from './sessionStore';
import { createTokenKeeper, RENEW_MARGIN_MS } from './tokenKeeper';

const HOUR = 60 * 60_000;
const SIGNED_IN = 1_000_000;
const signedIn: Session = {
  token: 'gho_1',
  login: 'octocat',
  name: null,
  signedInAt: SIGNED_IN,
  refresh: { token: 'ghr_1', expiresAt: SIGNED_IN + 8 * HOUR },
};

/** GitHub as documented: tokens last eight hours, and each refresh token works once. */
async function setup(session: Session = signedIn) {
  const data = new Map<string, string>();
  let locked = false;
  let held: Promise<void> | undefined;
  let writing = false;
  const store = createSessionStore({
    get: async key => data.get(key) ?? null,
    set: async (key, value) => {
      if (locked) throw new Error('locked');
      writing = true;
      await held;
      data.set(key, value);
    },
    remove: async key => void data.delete(key),
  });
  await store.save(session);

  const clock = { now: SIGNED_IN };
  const github = { serial: 1, token: 'gho_1', refresh: 'ghr_1', expiresAt: SIGNED_IN + 8 * HOUR };
  const refreshes: string[] = [];
  let intercept: (() => Promise<Response>) | undefined;
  const fetcher = vi.fn(async (input: unknown, init?: { headers?: unknown; body?: unknown }) => {
    const url = String(input);
    if (url === 'https://github.com/login/oauth/access_token') {
      refreshes.push(String(init?.body));
      if (intercept) return intercept();
      if (new URLSearchParams(String(init?.body)).get('refresh_token') !== github.refresh)
        return Response.json({ error: 'bad_refresh_token' });
      github.serial++;
      github.token = `gho_${github.serial}`;
      github.refresh = `ghr_${github.serial}`;
      github.expiresAt = clock.now + 8 * HOUR;
      return Response.json({ access_token: github.token, refresh_token: github.refresh, expires_in: 28_800, token_type: 'bearer' });
    }
    const sent = new Headers(init?.headers as Record<string, string>).get('Authorization');
    if (sent !== `Bearer ${github.token}` || clock.now >= github.expiresAt) return new Response('', { status: 401 });
    return Response.json(url.endsWith('/user') ? { login: 'octocat' } : []);
  });
  const rejected = vi.fn();
  /** What the app builds on launch, from the session it finds in storage. */
  const launch = (from: Session) => {
    const keeper = createTokenKeeper(from, {
      clientId: 'client-123', fetch: fetcher, now: () => clock.now, requestTimeoutMs: 1000, saveRenewed: store.saveRenewed,
    });
    return { keeper, api: new MobileGithub(keeper, fetcher as typeof fetch, rejected) };
  };
  return {
    ...launch(session), launch, clock, github, store, data, refreshes, rejected, fetcher,
    lock: (value: boolean) => { locked = value; },
    holdWrites: () => {
      let open!: () => void;
      writing = false;
      held = new Promise(resolve => { open = resolve; });
      return { waiting: () => writing, now: open };
    },
    answerRefreshWith: (reply: (() => Promise<Response>) | undefined) => { intercept = reply; },
  };
}

describe('staying signed in past the eight-hour expiry', () => {
  it('renews once for concurrent requests, stores the new pair, and never asks for a sign-in', async () => {
    const { api, clock, store, refreshes, rejected, fetcher } = await setup();
    clock.now += 11 * HOUR;
    await Promise.all(['/issues', '/repos', '/notifications'].map(path => expect(api.githubRead(path)).resolves.toEqual([])));
    expect(refreshes).toEqual(['client_id=client-123&grant_type=refresh_token&refresh_token=ghr_1']);
    // One renewal and three reads: no request went out with the lapsed token.
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(rejected).not.toHaveBeenCalled();
    expect(await store.load()).toEqual({
      ...signedIn, token: 'gho_2', refresh: { token: 'ghr_2', expiresAt: clock.now + 8 * HOUR },
    });
  });

  it('keeps working over days of use and app restarts', async () => {
    const { launch, clock, store, refreshes, rejected } = await setup();
    for (let day = 0; day < 5; day++) {
      clock.now += 24 * HOUR;
      const saved = await store.load();
      if (!saved) throw new Error('signed out');
      await expect(launch(saved).api.githubRead('/issues')).resolves.toEqual([]);
    }
    expect(refreshes).toHaveLength(5);
    expect(rejected).not.toHaveBeenCalled();
  });

  it('renews just before the expiry and not earlier', async () => {
    const { keeper, clock, refreshes } = await setup();
    clock.now = SIGNED_IN + 8 * HOUR - RENEW_MARGIN_MS - 1;
    expect(await keeper.token()).toBe('gho_1');
    expect(refreshes).toHaveLength(0);
    clock.now += 1;
    expect(await keeper.token()).toBe('gho_2');
  });

  it('renews after a 401 when the phone clock hides the expiry', async () => {
    const { api, github, rejected, fetcher } = await setup();
    github.expiresAt = 0;
    await expect(api.githubRead('/issues')).resolves.toEqual([]);
    expect(github.serial).toBe(2);
    expect(rejected).not.toHaveBeenCalled();
    // The old token went out and was refused twice before the renewal.
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.github.com/issues',
      'https://api.github.com/user',
      'https://github.com/login/oauth/access_token',
      'https://api.github.com/issues',
    ]);
  });

  it('sends nothing with the new token until it is stored', async () => {
    const { api, clock, fetcher, store, holdWrites } = await setup();
    const release = holdWrites();
    clock.now += 11 * HOUR;
    const read = api.githubRead('/issues');
    await vi.waitFor(() => expect(release.waiting()).toBe(true));
    expect(fetcher).toHaveBeenCalledTimes(1);
    release.now();
    await expect(read).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await store.load()).toMatchObject({ token: 'gho_2' });
  });
});

describe('when a renewal does not go through', () => {
  it('asks for a sign-in only once GitHub refuses the refresh token', async () => {
    const { api, clock, github, rejected } = await setup();
    clock.now += 11 * HOUR;
    github.refresh = 'revoked';
    await expect(api.githubRead('/issues')).rejects.toMatchObject({ status: 401 });
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it('asks for a sign-in when an older session has no refresh token', async () => {
    const { refresh: _none, ...old } = signedIn;
    const { api, clock, refreshes, rejected } = await setup(old);
    clock.now += 11 * HOUR;
    await expect(api.githubRead('/issues')).rejects.toMatchObject({ status: 401 });
    expect(refreshes).toHaveLength(0);
    expect(rejected).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => Promise<Response>]>([
    ['a dropped connection', async () => { throw new TypeError('Network request failed'); }],
    ['a 503', async () => Response.json({ error: 'unavailable' }, { status: 503 })],
    ['a rate limit', async () => Response.json({ message: 'Too many requests' }, { status: 429 })],
    ['slow_down', async () => Response.json({ error: 'slow_down' })],
    ['an error about something else', async () => Response.json({ error: 'incorrect_client_credentials' })],
  ])('stays signed in through %s and recovers', async (_label, reply) => {
    const { api, clock, store, rejected, answerRefreshWith } = await setup();
    clock.now += 11 * HOUR;
    answerRefreshWith(reply);
    await expect(api.githubRead('/issues')).rejects.toBeInstanceOf(GithubNetworkError);
    expect(rejected).not.toHaveBeenCalled();
    expect(await store.load()).toEqual(signedIn);
    answerRefreshWith(undefined);
    await expect(api.githubRead('/issues')).resolves.toEqual([]);
  });

  it('keeps the new token when secure storage is locked, and saves it on the next request', async () => {
    const { api, clock, store, refreshes, lock } = await setup();
    clock.now += 11 * HOUR;
    lock(true);
    await expect(api.githubRead('/issues')).resolves.toEqual([]);
    expect(await store.load()).toEqual(signedIn);
    lock(false);
    await expect(api.githubRead('/issues')).resolves.toEqual([]);
    expect(refreshes).toHaveLength(1);
    expect(await store.load()).toMatchObject({ token: 'gho_2', refresh: { token: 'ghr_2' } });
  });

  it('does not sign back in when the user signs out during a renewal', async () => {
    const { keeper, clock, store, data, answerRefreshWith } = await setup();
    let answer!: (response: Response) => void;
    answerRefreshWith(() => new Promise(resolve => { answer = resolve; }));
    clock.now += 11 * HOUR;
    const token = keeper.token();
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    await store.clear();
    answer(Response.json({ access_token: 'gho_2', refresh_token: 'ghr_2', expires_in: 28_800 }));
    await token;
    expect(data.has(SESSION_KEY)).toBe(false);
  });

  it('finishes a renewal whose caller left the screen', async () => {
    const { api, clock, store, answerRefreshWith } = await setup();
    let answer!: (response: Response) => void;
    answerRefreshWith(() => new Promise(resolve => { answer = resolve; }));
    clock.now += 11 * HOUR;
    const caller = new AbortController();
    const read = expect(api.githubRead('/issues', caller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    caller.abort();
    await read;
    answer(Response.json({ access_token: 'gho_2', refresh_token: 'ghr_2', expires_in: 28_800 }));
    await vi.waitFor(async () => expect(await store.load()).toMatchObject({ token: 'gho_2' }));
  });
});
