import * as Clipboard from 'expo-clipboard';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import { Linking } from 'react-native';

import {
  authReducer,
  initialAuthState,
  REQUEST_TIMEOUT_MS,
  runDeviceFlow,
  type AuthState,
  type FlowDeps,
  type Session,
} from './deviceFlow';
import { ReconnectRequired, restoreSession } from './sessionStore';
import { sessionStore } from './secureStorage';

const clientId = process.env.EXPO_PUBLIC_GITHUB_CLIENT_ID ?? '';

const sleep: FlowDeps['sleep'] = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

type Auth = {
  retryLoad: () => void;
  rejectSession: (session: Session) => void;
  state: AuthState;
  /** Starts a sign-in: asks GitHub for a code and waits for approval. */
  signIn: () => void;
  /** Copies the code, opens GitHub's device page, and moves to the waiting screen. */
  copyCodeAndOpenGitHub: () => void;
  /** Backs out of a sign-in in progress. */
  cancel: () => void;
  /** Deletes the session from secure storage and returns to the welcome screen. Rejects if storage can't be cleared. */
  signOut: () => Promise<void>;
};

const AuthContext = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(authReducer, initialAuthState);
  const attempt = useRef<AbortController | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const loading = state.phase === 'loading';
  const retryLoad = useCallback(() => dispatch({ type: 'retryLoad' }), []);
  const rejectSession = useCallback((session: Session) => {
    if (stateRef.current.phase !== 'signedIn' || stateRef.current.session !== session) return;
    dispatch({ type: 'rejectedSession', session });
    void sessionStore.reject(session).catch(() => {
      // Keep reconnect visible. An inaccessible keychain must never clear a later sign-in.
    });
  }, []);
  useEffect(() => {
    if (!loading) return;
    let live = true;
    void restoreSession(sessionStore).then((session) => {
      if (live) dispatch({ type: 'sessionLoaded', session });
    }).catch(error => {
      if (live) dispatch(error instanceof ReconnectRequired
        ? { type: 'reconnectRequired', login: error.login } : { type: 'locked' });
    });
    return () => {
      live = false;
    };
  }, [loading]);

  useEffect(() => () => attempt.current?.abort(), []);

  const signIn = useCallback(() => {
    attempt.current?.abort();
    dispatch({ type: 'start' });
    if (!clientId) {
      dispatch({ type: 'failed', reason: 'rejected' });
      return;
    }
    const controller = new AbortController();
    attempt.current = controller;
    void runDeviceFlow(
      {
        clientId,
        fetch,
        now: Date.now,
        sleep,
        requestTimeoutMs: REQUEST_TIMEOUT_MS,
        saveSession: sessionStore.save,
      },
      dispatch,
      controller.signal,
    );
  }, []);

  const copyCodeAndOpenGitHub = useCallback(() => {
    const current = stateRef.current;
    if (current.phase !== 'code' && current.phase !== 'waiting') return;
    void Clipboard.setStringAsync(current.grant.userCode);
    void Linking.openURL(current.grant.verificationUri);
    dispatch({ type: 'openedGitHub' });
  }, []);

  const cancel = useCallback(() => {
    attempt.current?.abort();
    dispatch({ type: 'cancel' });
  }, []);

  const signOut = useCallback(async () => {
    attempt.current?.abort();
    await sessionStore.clear();
    dispatch({ type: 'signOut' });
  }, []);

  const value = useMemo(
    () => ({ state, signIn, copyCodeAndOpenGitHub, cancel, signOut, rejectSession, retryLoad }),
    [state, signIn, copyCodeAndOpenGitHub, cancel, signOut, rejectSession, retryLoad],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth must be used inside AuthProvider');
  return auth;
}
