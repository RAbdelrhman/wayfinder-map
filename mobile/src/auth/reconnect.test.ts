import { describe, expect, it, vi } from 'vitest';
import { GithubError, GithubNetworkError, MobileGithub } from '../maps/github';
import { authReducer, initialAuthState } from './deviceFlow';
import { feedbackComment } from '../canvas/feedback';

const session = { token: 'test', login: 'octocat', name: null, signedInAt: 1 };
const signedIn = authReducer(initialAuthState, { type: 'sessionLoaded', session });

describe('GitHub recovery', () => {
  it('replaces stale signed-in status only after a second 401, then accepts a fresh device grant', async () => {
    const reject = vi.fn();
    const fetcher = vi.fn(async () => new Response('', { status: 401 }));
    const api = new MobileGithub(session.token, fetcher, reject);
    await Promise.all(['/issues', '/repos'].map(path => expect(api.githubRead(path)).rejects.toBeInstanceOf(GithubError)));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenLastCalledWith('https://api.github.com/user', expect.anything());
    expect(reject).toHaveBeenCalledTimes(1);
    const reconnect = authReducer(signedIn, { type: 'rejectedSession', session });
    expect(reconnect).toEqual({ phase: 'reconnect', login: session.login });
    const requesting = authReducer(reconnect, { type: 'start' });
    const code = authReducer(requesting, { type: 'codeIssued', grant: {
      deviceCode: 'device', userCode: 'code', verificationUri: 'https://github.com/login/device',
      expiresAt: 10000, intervalSeconds: 5,
    } });
    const fresh = { ...session, token: 'replacement' };
    const restored = authReducer(code, { type: 'approved', session: fresh });
    expect(restored).toEqual({ phase: 'signedIn', session: fresh });
    expect(authReducer(restored, { type: 'rejectedSession', session })).toBe(restored);
  });

  it('retries a read once when the stored token still works', async () => {
    const reject = vi.fn();
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(Response.json({ login: session.login })).mockResolvedValueOnce(Response.json([]));
    expect(await new MobileGithub(session.token, fetcher, reject).githubRead('/issues')).toEqual([]);
    expect(reject).not.toHaveBeenCalled();
  });

  it.each([403, 429, 500])('does not disconnect on an inconclusive profile check (%i)', async status => {
    const reject = vi.fn();
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status }));
    await expect(new MobileGithub(session.token, fetcher, reject).githubRead('/issues')).rejects.toBeInstanceOf(GithubNetworkError);
    expect(reject).not.toHaveBeenCalled();
  });

  it('does not resend a comment when a profile check succeeds', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(Response.json({ login: session.login }));
    const option = { key: 'a', page: { id: 'page', title: 'Layout' }, item: { id: 'A', name: 'Alpha' } };
    const message = feedbackComment({ branch: 'prototype/1', sha: 'a'.repeat(40) }, [option],
      [{ option, notes: [{ name: 'Back', path: ['#back'], text: 'Move' }] }]);
    expect(message).toContain('<!-- wayfinder:notes v1 ');
    expect(message).toContain('"selector":"#back"');
    await expect(new MobileGithub(session.token, fetcher, vi.fn()).postCanvasFeedback('me/repo', 1, message)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('offers a retry if the keystore is locked and restores the old session', () => {
    const locked = authReducer(initialAuthState, { type: 'locked' });
    expect(locked.phase).toBe('locked');
    expect(authReducer(authReducer(locked, { type: 'retryLoad' }), { type: 'sessionLoaded', session })).toEqual(signedIn);
  });
});
