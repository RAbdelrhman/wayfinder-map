import { Stack, router, useGlobalSearchParams, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useIncomingShare } from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { DesktopProvider } from '../desktop/DesktopProvider';
import { DesktopToast } from '../desktop/Toast';
import { ownsSignInDestination } from '../links/resume';
import { BrowseProvider } from '../maps/BrowseProvider';

function Navigation() {
  const { state, tokens, rejectSession } = useAuth();
  const signedIn = state.phase === 'signedIn';
  const path = usePathname();
  const params = useGlobalSearchParams();
  const previous = useRef<{ pathname: string; params: typeof params; login: string } | null>(null);
  const resume = useRef<typeof previous.current>(null);
  useEffect(() => {
    if (!signedIn && ownsSignInDestination(path)) {
      previous.current = resume.current = null;
    } else if (state.phase === 'reconnect') {
      resume.current = previous.current;
    } else if (state.phase === 'signedIn') {
      const pending = resume.current;
      resume.current = null;
      if (pending && pending.login === state.session.login && !ownsSignInDestination(path)) {
        router.replace({ pathname: pending.pathname, params: pending.params });
      }
      previous.current = ['/ticket', '/canvas', '/map', '/public-maps', '/'].includes(path)
        ? { pathname: path, params, login: state.session.login } : null;
    } else if (state.phase === 'signedOut' && state.signedOutLogin) {
      previous.current = resume.current = null;
    }
  }, [path, params, state, signedIn]);
  const { sharedPayloads, clearSharedPayloads, refreshSharePayloads } =
    useIncomingShare();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    const payload = sharedPayloads.find(
      (item) => item.shareType === 'text' || item.shareType === 'url',
    );
    if (!payload) {
      handled.current = null;
      return;
    }
    const key = `${payload.shareType}:${payload.value}`;
    if (signedIn && handled.current !== key) {
      handled.current = key;
      router.push({
        pathname: '/public-maps',
        params: { shared: payload.value },
      });
      clearSharedPayloads();
      refreshSharePayloads();
    }
  }, [signedIn, sharedPayloads, clearSharedPayloads, refreshSharePayloads]);
  const stack = (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" />
        <Stack.Screen name="ticket" />
        <Stack.Screen name="canvas" />
        <Stack.Screen name="public-maps" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="desktop" />
        <Stack.Screen name="model" />
        <Stack.Screen name="pair" />
        <Stack.Screen name="pair-scan" />
        <Stack.Screen name="pair-code" />
        <Stack.Screen name="pair-confirm" />
        <Stack.Screen name="paired" options={{ gestureEnabled: false }} />
        <Stack.Screen name="pair-error" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="signin" />
      </Stack.Protected>
      <Stack.Screen name="map" />
      <Stack.Screen name="open/[kind]/[id]" />
    </Stack>
  );
  return signedIn && tokens ? (
    <BrowseProvider key={state.session.login} session={state.session} tokens={tokens} rejectSession={rejectSession}>
      <DesktopProvider>
        {stack}
        <DesktopToast />
      </DesktopProvider>
    </BrowseProvider>
  ) : (
    stack
  );
}
export default function Layout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="auto" />
        <Navigation />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
