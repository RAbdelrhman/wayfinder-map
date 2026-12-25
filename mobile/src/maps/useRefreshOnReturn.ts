import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

const FRESH_MS = 60_000;

/**
 * Refreshes a screen once after the app comes back, unless it loaded under 60 seconds ago. A screen under another one
 * remembers the return and checks when it is next focused. `loadedAt` is when the latest load started or finished, or 0
 * after a failure, so a refresh that is still running counts as fresh.
 */
export function useRefreshOnReturn(loadedAt: RefObject<number>, refresh: () => void) {
  const focused = useRef(false);
  const returned = useRef(false);
  const check = useCallback(() => {
    if (!focused.current || !returned.current) return;
    returned.current = false;
    if (Date.now() - loadedAt.current >= FRESH_MS) refresh();
  }, [loadedAt, refresh]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      returned.current = true;
      check();
    });
    return () => subscription.remove();
  }, [check]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      check();
      return () => {
        focused.current = false;
      };
    }, [check]),
  );
}
