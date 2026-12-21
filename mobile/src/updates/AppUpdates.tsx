import { useState } from 'react';
import { NativeModules, Platform, Pressable, Text, useColorScheme, View } from 'react-native';

import { Group, SectionTitle } from '../auth/rows';
import { themes } from '../auth/theme';
import { findUpdate, type Update } from './releases';

type AndroidUpdates = {
  version: string;
  supported: boolean;
  releases(page: number): Promise<string>;
  install(url: string, digest: string, version: string): Promise<'permission' | 'installer'>;
};

const android = Platform.OS === 'android' ? NativeModules.WayfinderUpdates as AndroidUpdates | undefined : undefined;

export function AppUpdates({ compact = false }: { compact?: boolean }) {
  const t = themes[useColorScheme() === 'dark' ? 'dark' : 'light'];
  const [update, setUpdate] = useState<Update>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');
  if (!android?.supported) return null;
  const api = android;

  async function run() {
    setBusy(true);
    setFailed(false);
    setMessage(update ? 'Preparing update…' : 'Checking for updates…');
    try {
      if (update) {
        const result = await api.install(update.url, update.digest, update.version);
        if (result === 'permission') {
          setMessage('Allow installs from Wayfinder in Android settings, then tap Update again.');
        } else {
          setMessage('Installer opened. Confirm the update in Android.');
          setUpdate(undefined);
        }
      } else {
        const next = await findUpdate(api.version, page => api.releases(page));
        setUpdate(next);
        setMessage(next ? `Version ${next.version} is available.` : 'Wayfinder is up to date.');
      }
    } catch {
      setFailed(true);
      setMessage(update ? 'Couldn’t download, verify or open the update.' : 'Couldn’t check for updates. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function action(label: string, press: () => void) {
    return (
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy}
        onPress={press} style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
        <Text style={{ color: t.handoffWorking, fontWeight: '600', fontSize: 16 }}>{label}</Text>
      </Pressable>
    );
  }

  const content = (
    <View style={{ paddingHorizontal: 16, paddingTop: compact ? 4 : 14 }}>
      <Text style={{ color: t.textSecondary, fontSize: 14 }}>Installed version {api.version}</Text>
      {message ? <Text accessibilityLiveRegion="polite" style={{ marginTop: 6, color: failed ? t.stateFailed : t.textPrimary }}>{message}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 28 }}>
        {action(failed ? 'Retry' : update ? 'Update' : 'Check for updates', () => void run())}
        {update && action('Later', () => { setUpdate(undefined); setMessage(''); setFailed(false); })}
      </View>
    </View>
  );
  return compact ? content : (
    <>
      <SectionTitle t={t}>App updates</SectionTitle>
      <Group t={t}>{content}</Group>
    </>
  );
}
