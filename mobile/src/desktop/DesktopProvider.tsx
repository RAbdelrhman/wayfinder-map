import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';
import { createDesktopClient, DesktopRevoked, DesktopUnreachable, PairRefused } from './client';
import type { Pairing, PhoneCatalog } from './client';
import { exactChoice, resolve } from './models';
import type { StartChoice } from './models';
import { sendPending, roundSummary } from './sender';
import { cancel, dismiss, emptyState, enqueue, forget, parseState, plural, sameTicket } from './state';
import type { DesktopNotice, DesktopState, PendingStart, TicketRef } from './state';

const PAIRING_KEY = 'wayfinder.desktop.pairing';
const STATE_KEY = 'wayfinder.desktop.state';
const CHECK_EVERY_MS = 30_000;
const secure = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export type Reach = 'checking' | 'online' | 'offline';

/** A start being set up: the alert's model choice, kept while the Model page is open. */
export type StartDraft = TicketRef & { title: string; choice: StartChoice; alert: boolean };

type Desktop = {
  ready: boolean;
  pairing: Pairing | null;
  reach: Reach;
  state: DesktopState;
  /** The toast after a round of waiting starts or a cancel. */
  toast: string | null;
  clearToast: () => void;
  draft: StartDraft | null;
  setDraft: (draft: StartDraft | null) => void;
  /** Start now when reachable, or save the start to send later. Resolves with what happened. */
  start: (ref: TicketRef & { title: string }, choice: StartChoice) => Promise<'started' | 'waiting' | 'turned-down'>;
  /** The start being sent right now, if any. */
  sending: TicketRef | null;
  cancelStart: (ref: TicketRef) => void;
  dismissTurnedDown: (ref: TicketRef) => void;
  tryNow: () => Promise<void>;
  desktopName: (address: string) => Promise<string>;
  pair: (address: string, code: string, name: string) => Promise<void>;
  unpair: () => Promise<void>;
  replace: (address: string, code: string, name: string) => Promise<void>;
  clearNotice: () => void;
};

const DesktopContext = createContext<Desktop | null>(null);

export function useDesktop(): Desktop {
  const value = useContext(DesktopContext);
  if (!value) throw new Error('useDesktop outside DesktopProvider');
  return value;
}

function parsePairing(raw: string | null): Pairing | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.address !== 'string' || typeof v.token !== 'string' || typeof v.phoneId !== 'string' || typeof v.name !== 'string' || typeof v.pairedAt !== 'number') return null;
    return { address: v.address, token: v.token, phoneId: v.phoneId, name: v.name, pairedAt: v.pairedAt };
  } catch {
    return null;
  }
}

const requestId = (): string => `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;

const phoneIdentity = () => ({
  name: (Constants.deviceName ?? `Wayfinder on ${Platform.OS === 'ios' ? 'iPhone' : 'Android'}`).slice(0, 100),
  model: `${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${String(Platform.Version)}`.slice(0, 100),
});

export function DesktopProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => createDesktopClient((url, init) => fetch(url, init)), []);
  const [ready, setReady] = useState(false);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [state, setState] = useState<DesktopState>(emptyState());
  const [reach, setReach] = useState<Reach>('checking');
  const [toast, setToast] = useState<string | null>(null);
  const [draft, setDraft] = useState<StartDraft | null>(null);
  const [sending, setSending] = useState<TicketRef | null>(null);
  // The latest values for async work; React state is the rendered copy.
  const live = useRef({ pairing, state });
  const writes = useRef<Promise<void>>(Promise.resolve());
  const busy = useRef(false);

  const commit = useCallback((next: DesktopState) => {
    live.current.state = next;
    setState(next);
    const raw = JSON.stringify(next);
    writes.current = writes.current.then(() => AsyncStorage.setItem(STATE_KEY, raw)).catch(() => undefined);
  }, []);

  useEffect(() => {
    void (async () => {
      let saved: Pairing | null = null;
      try {
        saved = parsePairing(await SecureStore.getItemAsync(PAIRING_KEY, secure));
      } catch {
        saved = null;
      }
      let raw: string | null = null;
      try {
        raw = await AsyncStorage.getItem(STATE_KEY);
      } catch {
        raw = null;
      }
      const restored = parseState(raw, saved?.phoneId ?? null);
      live.current = { pairing: saved, state: restored };
      setPairing(saved);
      setState(restored);
      setReady(true);
    })();
  }, []);

  /** The desktop removed this phone (#335), or a confirmed 401: forget everything of this pairing. */
  const revoked = useCallback(async () => {
    const was = live.current.pairing;
    const lost = live.current.state.pending.length;
    live.current.pairing = null;
    setPairing(null);
    await SecureStore.deleteItemAsync(PAIRING_KEY, secure).catch(() => undefined);
    commit(
      forget(live.current.state, {
        tone: 'warn',
        text: `${was?.name ?? 'Your desktop'} removed this phone.`,
        more: `${lost ? `The ${plural(lost, 'start')} waiting for it ${lost === 1 ? 'was' : 'were'} discarded. ` : ''}Pair again to start tickets from here.`,
      }),
    );
  }, [commit]);

  /** Reach the desktop: refresh its catalog, then send what waits, oldest first. */
  const check = useCallback(async () => {
    const current = live.current.pairing;
    if (!current || busy.current) return;
    busy.current = true;
    setReach('checking');
    try {
      let catalog: PhoneCatalog;
      try {
        catalog = await client.models(current);
      } catch (error) {
        if (error instanceof DesktopRevoked) return void (await revoked());
        setReach('offline');
        return;
      }
      if (live.current.pairing?.phoneId !== current.phoneId) return;
      const at = Date.now();
      commit({ ...live.current.state, catalog: { data: catalog, at }, lastReachedAt: at });
      setReach('online');
      if (!live.current.state.pending.length) return;
      const out = await sendPending(client, current, live.current.state, {
        now: Date.now,
        sentLater: true,
        onProgress: (next) => commit(next),
      });
      if (out.revoked) return void (await revoked());
      commit(out.state);
      const summary = roundSummary(out, current.name);
      if (summary) setToast(summary);
    } finally {
      busy.current = false;
    }
  }, [client, commit, revoked]);

  // Reach it when the app opens or comes back, and every 30 s while it is open.
  useEffect(() => {
    if (!ready || !pairing) return;
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void check();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [ready, pairing, check]);

  const start = useCallback<Desktop['start']>(
    async (ref, choice) => {
      const current = live.current.pairing;
      const catalog = live.current.state.catalog;
      if (!current || !catalog) throw new Error('Not paired');
      const resolved = resolve(catalog.data, choice, current.name);
      const model = resolved.exact ?? exactChoice(catalog.data, resolved.ref);
      if (!model) throw new Error('No model');
      const pendingStart: PendingStart = {
        requestId: requestId(),
        repo: ref.repo,
        map: ref.map,
        ticket: ref.ticket,
        title: ref.title,
        model,
        label: resolved.text ?? model.model,
        catalogAt: catalog.at,
        createdAt: Date.now(),
      };
      // Saved first, so a start survives the app closing mid-send.
      commit(enqueue(live.current.state, pendingStart));
      if (reach === 'offline' || busy.current) return 'waiting';
      busy.current = true;
      setSending(ref);
      try {
        const out = await sendPending(client, current, live.current.state, { now: Date.now, only: pendingStart.requestId, sentLater: false });
        if (out.revoked) {
          await revoked();
          return 'turned-down';
        }
        commit(out.state);
        if (out.sent.length) {
          setReach('online');
          return 'started';
        }
        if (out.turnedDown.length) return 'turned-down';
        setReach('offline');
        return 'waiting';
      } finally {
        busy.current = false;
        setSending(null);
      }
    },
    [client, commit, reach, revoked],
  );

  const savePairing = useCallback(
    async (next: Pairing, notice: DesktopNotice | null) => {
      await SecureStore.setItemAsync(PAIRING_KEY, JSON.stringify(next), secure);
      live.current.pairing = next;
      commit({ ...emptyState(next.phoneId), notice });
      setPairing(next);
      setReach('checking');
    },
    [commit],
  );

  const pair = useCallback<Desktop['pair']>(
    async (address, code, name) => {
      const { token, phoneId } = await client.pair(address, code, phoneIdentity());
      await savePairing({ address, token, phoneId, name, pairedAt: Date.now() }, null);
    },
    [client, savePairing],
  );

  const unpair = useCallback(async () => {
    const was = live.current.pairing;
    if (!was) return;
    const lost = live.current.state.pending.length;
    // Best effort: an unreachable desktop is told nothing, and the alert said so.
    await client.unpair(was).catch(() => undefined);
    await SecureStore.deleteItemAsync(PAIRING_KEY, secure).catch(() => undefined);
    live.current.pairing = null;
    setPairing(null);
    commit(forget(live.current.state, { tone: 'ok', text: `Unpaired ${was.name}.`, ...(lost ? { more: `Discarded ${plural(lost, 'waiting start')}.` } : {}) }));
  }, [client, commit]);

  const replace = useCallback<Desktop['replace']>(
    async (address, code, name) => {
      const was = live.current.pairing;
      const lost = live.current.state.pending.length;
      const { token, phoneId } = await client.pair(address, code, phoneIdentity());
      if (was) await client.unpair(was).catch(() => undefined);
      await savePairing(
        { address, token, phoneId, name, pairedAt: Date.now() },
        { tone: 'ok', text: `Paired with ${name}.`, more: `${was?.name ?? 'The old desktop'} is unpaired.${lost ? ` Discarded ${plural(lost, 'waiting start')}.` : ''}` },
      );
    },
    [client, savePairing],
  );

  const clearNotice = useCallback(() => {
    if (live.current.state.notice) commit({ ...live.current.state, notice: null });
  }, [commit]);

  const value = useMemo<Desktop>(
    () => ({
      ready,
      pairing,
      reach: pairing ? reach : 'offline',
      state,
      toast,
      clearToast: () => setToast(null),
      draft,
      setDraft,
      start,
      sending,
      cancelStart: (ref) => {
        commit(cancel(live.current.state, ref));
        setToast(`Cancelled. #${ref.ticket} won’t be sent.`);
      },
      dismissTurnedDown: (ref) => commit(dismiss(live.current.state, ref)),
      tryNow: check,
      desktopName: (address) => client.desktopName(address),
      pair,
      unpair,
      replace,
      clearNotice,
    }),
    [ready, pairing, reach, state, toast, draft, start, sending, commit, check, client, pair, unpair, replace, clearNotice],
  );
  return <DesktopContext.Provider value={value}>{children}</DesktopContext.Provider>;
}

export const isSending = (sending: TicketRef | null, ref: TicketRef): boolean => !!sending && sameTicket(sending, ref);
export { DesktopUnreachable, PairRefused };
