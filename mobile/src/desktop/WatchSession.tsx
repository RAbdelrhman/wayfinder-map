import { useCallback, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTheme } from '../maps/components';
import { Button } from '../auth/rows';
import { useDesktop } from './DesktopProvider';
import { createDesktopClient, DesktopRevoked } from './client';
import { sameTicket } from './state';
import type { TicketRef } from './state';
import type { WatchSnapshot } from './Watch';

const client = createDesktopClient((url, init) => fetch(url, init));
type Result = { key: string; data: WatchSnapshot | null; error: boolean };

export function useWatch(ref: TicketRef, enabled: boolean, selected: boolean) {
  const { pairing, ready, state, tryNow } = useDesktop();
  const { repo, map, ticket } = ref;
  const started = state.started.find(item => sameTicket(item, ref));
  const key = ready && enabled && pairing && pairing.phoneId === state.phoneId
    ? JSON.stringify([pairing.phoneId, repo, map, ticket, started?.at]) : '';
  const [result, setResult] = useState<Result>();
  const [attempt, setAttempt] = useState(0);
  const current = key && result?.key === key ? result : null;
  const known = !!key && (!!started || !!current?.data);
  useFocusEffect(useCallback(() => {
    if (!key || !pairing) {
      setResult(undefined);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    async function read(id: number, retries = 2) {
      try {
        const data = await client.watch(pairing!, { repo, map, ticket });
        if (id !== generation) return;
        setResult({ key, data, error: false });
      } catch (error) {
        if (id !== generation) return;
        if (error instanceof DesktopRevoked) {
          setResult(undefined);
          void tryNow();
          return;
        }
        if (!known && retries > 0) {
          timer = setTimeout(() => void read(id, retries - 1), 4000);
        }
        setResult(old => ({ key, data: old?.key === key ? old.data : null, error: true }));
      }
      if (known) timer = setTimeout(() => void read(id), selected ? 4000 : 15000);
    }
    function stop() {
      generation++;
      clearTimeout(timer);
    }
    const sub = AppState.addEventListener('change', next => {
      stop();
      if (next === 'active') void read(generation);
    });
    if (AppState.currentState === 'active') void read(generation);
    return () => { stop(); sub.remove(); };
  }, [key, pairing, repo, map, ticket, selected, known, attempt, tryNow]));
  return {
    known, key, data: current?.data, desktop: pairing?.name,
    status: current?.error ? 'Disconnected' : current?.data?.status ?? 'Starting',
    error: current?.error, retry: () => setAttempt(n => n + 1),
  };
}

export function WatchSession({ watch }: { watch: ReturnType<typeof useWatch> }) {
  const t = useTheme();
  const scroll = useRef<ScrollView>(null);
  const follow = useRef(true);
  return (
    <>
      <View style={{ padding: 16, gap: 8 }}>
        <Text accessibilityLiveRegion="polite" style={{ color: t.textPrimary, fontWeight: '600' }}>
          {watch.status} · {watch.desktop}
        </Text>
        {watch.error ? <>
          <Text style={{ color: t.textSecondary }}>Session unavailable. Retrying automatically.{watch.data ? ' Showing the last update.' : ''}</Text>
          <Button t={t} tone="quiet" label="Reconnect" onPress={watch.retry} />
        </> : null}
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 18 }}
        onScroll={({ nativeEvent: e }) => {
          follow.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 40;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => { if (follow.current) scroll.current?.scrollToEnd({ animated: false }); }}>
        {watch.data?.rows.length ? watch.data.rows.map((row, index) => (
          <View key={index} style={{ gap: 4 }}>
            <Text style={{ color: t.textMuted, fontWeight: '600' }}>
              {row.label}{row.time ? ' · ' + new Date(row.time).toLocaleString() : ''}
            </Text>
            <Text selectable style={{ color: t.textPrimary, fontSize: 16, lineHeight: 23 }}>{row.text}</Text>
          </View>
        )) : <Text style={{ color: t.textMuted }}>Waiting for activity…</Text>}
      </ScrollView>
      <Text style={{ padding: 16, color: t.textSecondary, backgroundColor: t.surface }}>
        Watch only. Replies and approvals stay in T3 Code.
      </Text>
    </>
  );
}
