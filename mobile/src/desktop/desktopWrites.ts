import type { DesktopState } from './state';

export type Change = (state: DesktopState) => DesktopState;

// Replay optimistic changes after each write. Only desktop replies and
// pairing transitions remain authoritative when local persistence fails.
export function desktopWrites(
  initial: DesktopState,
  save: (state: DesktopState) => Promise<void>,
  publish: (state: DesktopState) => void,
) {
  let base = initial;
  let tail = Promise.resolve(true);
  const pending: Change[] = [];
  const render = () => publish(pending.reduce((state, change) => change(state), base));
  return {
    commit(change: Change, authoritative = false) {
      pending.push(change);
      render();
      tail = tail.then(async () => {
        const next = change(base);
        let saved = false;
        try {
          await save(next);
          saved = true;
        } catch {
          // The caller reports the failure after the optimistic view is corrected.
        }
        if (saved || authoritative) base = next;
        pending.shift();
        render();
        return saved;
      });
      return tail;
    },
    finished: () => tail,
  };
}
