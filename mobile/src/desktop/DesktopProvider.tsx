import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Alert, AppState, Platform } from 'react-native';
import { desktopWrites } from './desktopWrites';
import type { Change } from './desktopWrites';
import { normalizeAddress } from './pairing';
import { useBrowse } from '../maps/BrowseProvider';
import { createDesktopClient, DesktopRevoked, DesktopUnreachable, PairRefused } from './client';
import type { Pairing, PhoneCatalog } from './client';
import { exactChoice, resolve } from './models';
import type { StartChoice } from './models';
import { sendPending, roundSummary } from './sender';
import { cancel, dismiss, emptyState, enqueue, forget, parseState, plural, sameTicket } from './state';
import type { DesktopNotice, DesktopState, PendingStart, TicketRef } from './state';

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
    if (normalizeAddress(v.address) !== v.address) return null;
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
  const login = useBrowse().session.login.toLowerCase();
  const PAIRING_KEY = 'wayfinder.desktop.pairing.' + login;
  const STATE_KEY = 'wayfinder.desktop.state.' + login;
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
  const writes = useRef<ReturnType<typeof desktopWrites> | null>(null);
  // Only IDs read back on launch or included in a completed disk write may
  // leave this device. An overlapping refresh can see a provisional enqueue.
  const durable = useRef(new Set<string>());
  const persisted = useCallback((id: string) => durable.current.has(id), []);
  const inFlight = useRef<TicketRef | null>(null);
  const markSending = useCallback((ref: TicketRef | null) => {
    inFlight.current = ref;
    setSending(ref);
  }, []);
  const busy = useRef(false);

  const commit = useCallback(async (change: Change, authoritative = false) => {
    if (!writes.current) return false;
    const saved = await writes.current.commit(change, authoritative);
    if (!saved) Alert.alert('Couldn’t save desktop changes', 'Check the waiting list before trying again. Your last change may not have been saved.');
    return saved;
  }, []);

  useEffect(() => {
    let active = true;
    setReady(false);
    async function restore() {
      if (!active) return;
      let raw: string | null;
      let saved: Pairing | null;
      try {
        saved = parsePairing(await SecureStore.getItemAsync(PAIRING_KEY, secure));
        raw = await AsyncStorage.getItem(STATE_KEY);
      } catch {
        if (active) Alert.alert('Couldn’t load desktop changes', 'Unlock the phone and try again.', [
          { text: 'Retry', onPress: () => void restore() },
        ], { cancelable: false });
        return;
      }
      if (!active) return;
      const restored = parseState(raw, saved?.phoneId ?? null);
      durable.current = new Set(restored.pending.map(p => p.requestId));
      writes.current = desktopWrites(restored, async next => {
        await AsyncStorage.setItem(STATE_KEY, JSON.stringify(next));
        if (active) durable.current = new Set(next.pending.map(p => p.requestId));
      }, next => {
        if (!active) return;
        live.current.state = next;
        setState(next);
      });
      live.current = { pairing: saved, state: restored };
      setPairing(saved);
      setState(restored);
      setReady(true);
    }
    void restore();
    return () => {
      active = false;
      writes.current = null;
      live.current.pairing = null;
    };
  }, [PAIRING_KEY, STATE_KEY]);

  /** The desktop removed this phone (#335), or a confirmed 401: forget everything of this pairing. */
  const revoked = useCallback(async () => {
    const was = live.current.pairing;
    const lost = live.current.state.pending.length;
    live.current.pairing = null;
    setPairing(null);
    await SecureStore.deleteItemAsync(PAIRING_KEY, secure).catch(() => undefined);
    commit(
      base => forget(base, {
        tone: 'warn',
        text: `${was?.name ?? 'Your desktop'} removed this phone.`,
        more: `${lost ? `The ${plural(lost, 'start')} waiting for it ${lost === 1 ? 'was' : 'were'} discarded. ` : ''}Pair again to start tickets from here.`,
      }), true,
    );
  }, [commit, PAIRING_KEY]);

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
        if (live.current.pairing !== current) return;
        if (error instanceof DesktopRevoked) return void (await revoked());
        setReach('offline');
        return;
      }
      if (live.current.pairing?.phoneId !== current.phoneId) return;
      const at = Date.now();
      if (!await commit(base => ({ ...base, catalog: { data: catalog, at }, lastReachedAt: at }))) return;
      if (live.current.pairing !== current) return;
      setReach('online');
      if (!live.current.state.pending.length) return;
      const out = await sendPending(client, current, live.current.state, {
        now: Date.now,
        sentLater: true,
        persisted,
        onDispatch: markSending,
        current: () => live.current.pairing === current ? live.current.state : null,
        onProgress: (_, apply) => commit(apply, true),
      });
      if (live.current.pairing !== current) return;
      if (out.revoked) return void (await revoked());
      // Each completed start was persisted by onProgress. Rewriting the
      // original batch could restore a cancelled or failed concurrent enqueue.
      if (!await writes.current?.finished()) return;
      const summary = roundSummary(out, current.name);
      if (summary) setToast(summary);
    } finally {
      markSending(null);
      busy.current = false;
    }
  }, [client, commit, revoked, markSending, persisted]);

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
      if (!await commit(base => enqueue(base, pendingStart))) return 'turned-down';
      if (live.current.pairing !== current) return 'turned-down';
      if (reach === 'offline' || busy.current) return 'waiting';
      busy.current = true;
      markSending(ref);
      try {
        const out = await sendPending(client, current, live.current.state, {
          now: Date.now, only: pendingStart.requestId, sentLater: false,
          persisted,
          onProgress: (_, apply) => commit(apply, true),
          current: () => live.current.pairing === current ? live.current.state : null,
        });
        if (live.current.pairing !== current) return 'turned-down';
        if (out.revoked) {
          await revoked();
          return 'turned-down';
        }
        await writes.current?.finished();
        if (out.sent.length) {
          setReach('online');
          return 'started';
        }
        if (out.turnedDown.length || out.unknown.length) return 'turned-down';
        setReach('offline');
        return 'waiting';
      } finally {
        busy.current = false;
        markSending(null);
      }
    },
    [client, commit, reach, revoked, markSending, persisted],
  );

  const savePairing = useCallback(
    async (next: Pairing) => {
      try {
        if (!writes.current) throw new Error('Desktop data unavailable');
        await SecureStore.setItemAsync(PAIRING_KEY, JSON.stringify(next), secure);
      } catch (error) {
        await client.unpair(next).catch(() => {
          Alert.alert('Couldn’t remove the new pairing', 'Remove this phone from ' + next.name + ' too.');
        });
        throw error;
      }
      live.current.pairing = next;
      await commit(() => emptyState(next.phoneId), true);
      setPairing(next);
      setReach('checking');
    },
    [client, commit, PAIRING_KEY],
  );

  const pair = useCallback<Desktop['pair']>(
    async (address, code, name) => {
      const { token, phoneId } = await client.pair(address, code, phoneIdentity());
      await savePairing({ address, token, phoneId, name, pairedAt: Date.now() });
    },
    [client, savePairing],
  );

  const unpair = useCallback(async () => {
    const was = live.current.pairing;
    if (!was) return;
    const lost = live.current.state.pending.length;
    live.current.pairing = null;
    try {
      await SecureStore.deleteItemAsync(PAIRING_KEY, secure);
      if (await SecureStore.getItemAsync(PAIRING_KEY, secure) !== null) throw new Error('Deletion failed');
    } catch {
      live.current.pairing = was;
      Alert.alert('Couldn’t unpair this phone', 'Unlock the phone and try again. The pairing may still be saved.');
      return;
    }
    setPairing(null);
    const remote = await client.unpair(was).then(() => true, () => false);
    if (live.current.pairing) return;
    await commit(base => forget(base, remote
      ? { tone: 'ok', text: `Unpaired ${was.name}.`, ...(lost ? { more: `Discarded ${plural(lost, 'waiting start')}.` } : {}) }
      : { tone: 'warn', text: 'Removed the pairing from this phone.', more: `Couldn’t reach ${was.name}. Remove this phone there too.` }), true);
  }, [client, commit, PAIRING_KEY]);

  const replace = useCallback<Desktop['replace']>(
    async (address, code, name) => {
      const was = live.current.pairing;
      const lost = live.current.state.pending.length;
      const { token, phoneId } = await client.pair(address, code, phoneIdentity());
      const next = { address, token, phoneId, name, pairedAt: Date.now() };
      await savePairing(next);
      const removed = was ? await client.unpair(was).then(() => true, () => false) : true;
      if (live.current.pairing !== next) return;
      const notice: DesktopNotice = { tone: removed ? 'ok' : 'warn', text: `Paired with ${name}.`, more: removed
          ? `The old desktop is unpaired.${lost ? ` Discarded ${plural(lost, 'waiting start')}.` : ''}`
          : `Remove this phone from ${was?.name ?? 'the previous desktop'} too.` };
      await commit(base => ({ ...base, notice }));
    },
    [client, commit, savePairing],
  );

  const clearNotice = useCallback(() => {
    if (live.current.state.notice) commit(base => ({ ...base, notice: null }));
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
        if (isSending(inFlight.current, ref) || !live.current.state.pending.some(p => sameTicket(p, ref))) return;
        void commit(base => cancel(base, ref)).then(saved => {
          if (saved) setToast(`Removed #${ref.ticket} from the waiting list.`);
        });
      },
      dismissTurnedDown: (ref) => commit(base => dismiss(base, ref)),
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
