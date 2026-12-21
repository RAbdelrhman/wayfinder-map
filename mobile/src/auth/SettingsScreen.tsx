import { useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppUpdates } from '../updates/AppUpdates';
import { useAuth } from './AuthProvider';
import { Avatar } from './Avatar';
import { BackButton } from './BackButton';
import { displayName, formatSince, initialOf } from './copy';
import type { Session } from './deviceFlow';
import { CenteredAlert, Group, Row, SectionTitle } from './rows';
import { themes } from './theme';

// The Settings page picked in #316 (G-a): profile, Account, Preferences, and Sign out alone at the bottom.
// Preferences holds #224's Desktop row; the Notifications row arrives with #234.
export function SettingsScreen({
  session,
  onBack,
  desktop,
}: {
  session: Session;
  onBack: () => void;
  desktop: { sub: string; onPress: () => void };
}) {
  const { signOut } = useAuth();
  const t = themes[useColorScheme() === 'dark' ? 'dark' : 'light'];
  const [confirming, setConfirming] = useState(false);

  const confirmSignOut = async () => {
    setConfirming(false);
    try {
      await signOut();
    } catch {
      Alert.alert('Couldn’t sign out', 'Wayfinder couldn’t clear the sign-in from this phone’s secure storage. Try again.');
    }
  };

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: t.plane }]}>
      <View style={styles.bar}>
        <View style={styles.barSide}>
          <BackButton t={t} label="Maps" onPress={onBack} />
        </View>
        <Text style={[styles.barTitle, { color: t.textPrimary }]} accessibilityRole="header">
          Settings
        </Text>
        <View style={styles.barSide} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.profile}>
          <Avatar t={t} initial={initialOf(session)} size={72} />
          <Text style={[styles.name, { color: t.textPrimary }]}>{displayName(session)}</Text>
          <Text style={[styles.login, { color: t.textMuted }]}>@{session.login}</Text>
        </View>

        <SectionTitle t={t}>Account</SectionTitle>
        <Group t={t}>
          <Row
            t={t}
            icon="check"
            title="Signed in"
            sub={`With a device code · since ${formatSince(session.signedInAt, Date.now())}`}
          />
          <Row
            t={t}
            icon="github"
            title="Open profile on GitHub"
            trailing="external"
            onPress={() => void Linking.openURL(`https://github.com/${session.login}`)}
          />
        </Group>

        <SectionTitle t={t}>Preferences</SectionTitle>
        <Group t={t}>
          <Row t={t} icon="desktop" title="Desktop" sub={desktop.sub} trailing="chevron" onPress={desktop.onPress} />
        </Group>

        <AppUpdates />
        <View style={styles.gap} />
        <Group t={t}>
          <Row
            t={t}
            icon="signout"
            title="Sign out"
            sub="Forgets your GitHub sign-in on this phone"
            danger
            onPress={() => setConfirming(true)}
          />
        </Group>
      </ScrollView>
      <CenteredAlert
        t={t}
        visible={confirming}
        title="Sign out?"
        body={`Wayfinder will forget @${session.login}’s GitHub sign-in on this phone.`}
        ok="Sign out"
        danger
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirmSignOut()}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  barSide: { flex: 1, alignItems: 'flex-start' },
  barTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  scroll: { paddingHorizontal: 16, paddingBottom: 24 },
  profile: { alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  name: { marginTop: 10, marginBottom: 2, fontSize: 20, fontWeight: '600' },
  login: { fontSize: 13.5 },
  gap: { height: 24 },
});
