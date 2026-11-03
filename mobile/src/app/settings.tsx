import { router } from 'expo-router';
import { SettingsScreen } from '../auth/SettingsScreen';
import { useDesktop } from '../desktop/DesktopProvider';
import { desktopRowSub } from '../desktop/DesktopScreen';
import { useBrowse } from '../maps/BrowseProvider';

export default function Settings() {
  const { session } = useBrowse();
  const desktop = useDesktop();
  return (
    <SettingsScreen
      session={session}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      desktop={{
        sub: desktopRowSub(desktop.pairing?.name ?? null, desktop.reach, desktop.state.pending.length),
        onPress: () => router.push('/desktop'),
      }}
    />
  );
}
