// Keeps a signed-in session's GitHub token usable. GitHub expires it after eight hours and sends a refresh token to
// replace it. Pure TypeScript with injected fetch, clock and storage, so Vitest runs it without a device.
import { refreshAccessToken, type HttpDeps, type Session } from './deviceFlow';

/** Renew this long before the expiry, so a request never leaves with a token that lapses on the way. */
export const RENEW_MARGIN_MS = 5 * 60_000;

/** `refused`: only a new sign-in helps. `unavailable`: GitHub couldn't be asked, so the session still stands. */
export type RenewOutcome = 'renewed' | 'refused' | 'unavailable';

export type TokenSource = {
  /** The token to send now, renewed first when it is about to expire. Never rejects. */
  token: () => Promise<string>;
  /** Replaces `stale` after GitHub refused it. Never rejects. */
  renew: (stale: string) => Promise<RenewOutcome>;
};

export type TokenKeeper = TokenSource & {
  /** The session as it is now, holding the latest token. */
  session: () => Session;
};

type KeeperDeps = HttpDeps & {
  clientId: string;
  now: () => number;
  saveRenewed: (session: Session) => Promise<void>;
};

export const fixedToken = (token: string): TokenSource => ({
  token: async () => token,
  renew: async () => 'refused',
});

/** Create one per sign-in: a refresh token works once, so two keepers for one session would refuse each other. */
export function createTokenKeeper(signedIn: Session, deps: KeeperDeps): TokenKeeper {
  let current = signedIn;
  let renewing: Promise<RenewOutcome> | undefined;
  let unsaved = false;

  async function save() {
    const saving = current;
    try {
      await deps.saveRenewed(saving);
      if (saving === current) unsaved = false;
    } catch {
      // The keychain can be locked. The new token still works from memory; the next request saves it again.
      unsaved = true;
    }
  }

  async function exchange(refreshToken: string): Promise<RenewOutcome> {
    const result = await refreshAccessToken(deps, refreshToken);
    if (result.kind !== 'renewed') return result.kind;
    const { refresh: _spent, ...identity } = current;
    current = { ...identity, ...result.grant };
    // GitHub has already dropped the old pair, so store the new one before anyone uses it.
    await save();
    return 'renewed';
  }

  async function renew(stale: string): Promise<RenewOutcome> {
    if (renewing) return renewing;
    if (current.token !== stale) return 'renewed';
    if (!current.refresh) return 'refused';
    renewing = exchange(current.refresh.token).finally(() => {
      renewing = undefined;
    });
    return renewing;
  }

  return {
    session: () => current,
    renew,
    async token() {
      if (unsaved) await save();
      if (renewing || (current.refresh && deps.now() >= current.refresh.expiresAt - RENEW_MARGIN_MS))
        await renew(current.token);
      return current.token;
    },
  };
}
