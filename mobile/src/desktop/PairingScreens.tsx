import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../auth/Icon';
import { Button, CenteredAlert, Group, LinkButton, Row, SectionTitle } from '../auth/rows';
import type { Theme } from '../auth/theme';
import { useTheme } from '../maps/components';
import { PairRefused, useDesktop } from './DesktopProvider';
import { Bar, Fine, Hero, Lead, PairSteps, styles as kit, TileHeading } from './kit';
import { addressLabel, normalizeAddress, normalizeCode, parsePairingPayload } from './pairing';
import { plural } from './state';

// #224's chosen path: B's pairing pages ("Pair a desktop", "Pair with …?", "Paired") with the shared
// scanner, Enter code and failure pages. Each page of the flow replaces the one before, so `depth` is
// how many flow pages sit above where pairing began, and Done or a finished replace dismisses that many.

type FlowParams = { depth?: string; replace?: string; back?: string };
type ErrorKind = 'expired' | 'used' | 'unreachable';

const depthOf = (p: FlowParams) => Math.max(1, Number(p.depth) || 1);
const flowParams = (p: FlowParams) => ({ depth: String(depthOf(p)), ...(p.replace ? { replace: '1' } : {}), ...(p.back ? { back: p.back } : {}) });

/** After a scan or a typed code: name the desktop, then B's check, or the Replace alert. */
function usePairStep(params: FlowParams) {
  const desktop = useDesktop();
  const [found, setFound] = useState<{ address: string; code: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const lookup = useRef(0);
  useFocusEffect(useCallback(() => {
    setBusy(false);
    return () => { lookup.current++; };
  }, []));
  const fail = useCallback(
    (kind: ErrorKind, address: string, code: string, name?: string) =>
      router.replace({ pathname: '/pair-error', params: { ...flowParams(params), kind, address, code, ...(name ? { name } : {}) } }),
    [params],
  );
  const begin = useCallback(
    async (address: string, code: string) => {
      const id = ++lookup.current;
      setBusy(true);
      let name: string;
      try {
        name = await desktop.desktopName(address);
      } catch {
        if (id !== lookup.current) return;
        setBusy(false);
        return fail('unreachable', address, code);
      }
      if (id !== lookup.current) return;
      setBusy(false);
      if (params.replace) return setFound({ address, code, name });
      router.replace({ pathname: '/pair-confirm', params: { ...flowParams(params), address, code, name } });
    },
    [desktop, fail, params],
  );
  const confirmReplace = useCallback(async () => {
    if (!found) return;
    const { address, code, name } = found;
    setFound(null);
    setBusy(true);
    try {
      await desktop.replace(address, code, name);
      router.dismiss(depthOf(params));
    } catch (error) {
      setBusy(false);
      fail(error instanceof PairRefused && error.reason === 'used' ? 'used' : error instanceof PairRefused ? 'expired' : 'unreachable', address, code, name);
    }
  }, [desktop, fail, found, params]);
  return { begin, busy, found, setFound, confirmReplace };
}

/** The Replace alert: "Pair RAMON‑LAPTOP instead?" */
function ReplaceAlert({ t, step, onDecline }: { t: Theme; onDecline?: () => void; step: ReturnType<typeof usePairStep> }) {
  const desktop = useDesktop();
  const old = desktop.pairing?.name ?? 'Your desktop';
  const lost = desktop.state.pending.length;
  const lostText = lost ? ` Its ${plural(lost, 'waiting start')} ${lost === 1 ? 'is' : 'are'} discarded.` : '';
  const pushes = desktop.reach === 'offline' ? ` ${old} can’t be reached, so remove this phone there too to stop its pushes.` : ` ${old} stops sending it pushes.`;
  return (
    <CenteredAlert
      t={t}
      visible={!!step.found}
      title={`Pair ${step.found?.name ?? ''} instead?`}
      body={`This phone pairs with one desktop at a time, so ${old} is unpaired.${lostText}${pushes}`}
      ok="Replace"
      danger
      onCancel={() => { step.setFound(null); onDecline?.(); }}
      onConfirm={() => void step.confirmReplace()}
    />
  );
}

/** B's "Pair a desktop", opened from a ticket's action bar. */
export function PairGuideScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<FlowParams>();
  const next = { depth: '2', ...(params.back ? { back: params.back } : {}) };
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Pair a desktop" back={params.back ?? 'Back'} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={kit.scroll}>
        <TileHeading t={t} icon="desktop" title="Start tickets from here">
          <Lead t={t}>Pair Wayfinder on your desktop. T3 Code runs the tickets there; this phone starts them and watches.</Lead>
        </TileHeading>
        <View style={{ marginTop: 16 }}>
          <PairSteps t={t} />
        </View>
      </ScrollView>
      <View style={kit.foot}>
        <Button t={t} icon="qr" label="Scan pairing code" onPress={() => router.push({ pathname: '/pair-scan', params: next })} />
        <LinkButton t={t} label="Enter code instead" onPress={() => router.push({ pathname: '/pair-code', params: next })} />
      </View>
    </SafeAreaView>
  );
}

/** The camera view, dark in both themes. */
export function PairScanScreen() {
  const params = useLocalSearchParams<FlowParams>();
  const [permission, requestPermission] = useCameraPermissions();
  const step = usePairStep(params);
  const [bad, setBad] = useState(false);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);
  const onScan = ({ data }: { data: string }) => {
    if (step.busy || step.found || seen.current === data) return;
    seen.current = data;
    const code = parsePairingPayload(data);
    if (!code) return setBad(true);
    setBad(false);
    void step.begin(code.address, code.code);
  };
  const caption = step.busy
    ? 'Checking the desktop…'
    : bad
      ? 'That isn’t a Wayfinder pairing code. Show the code from Settings → Phones in Wayfinder on your desktop.'
      : permission && !permission.granted
        ? 'Camera access is off for Wayfinder. Enter the code instead, or allow the camera in this phone’s settings.'
        : 'Point the camera at the pairing code in Wayfinder on your desktop.';
  return (
    <View style={[local.fill, { backgroundColor: '#000000' }]}>
      <SafeAreaView style={local.fill}>
        <View style={local.scanBar}>
          <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Close" style={local.scanClose}>
            <Icon name="close" color="#ffffff" />
          </Pressable>
          <Text style={local.scanTitle} accessibilityRole="header">
            {params.replace ? 'Scan the new desktop’s code' : 'Scan pairing code'}
          </Text>
          <View style={local.scanClose} />
        </View>
        <View style={local.cam}>
          <View style={local.finder}>
            {permission?.granted ? (
              <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={step.busy || step.found ? undefined : onScan} />
            ) : null}
            {step.busy ? (
              <View style={local.finderBusy}>
                <ActivityIndicator color="#ffffff" />
              </View>
            ) : null}
          </View>
          <Text style={local.scanCap} accessibilityRole="text" accessibilityLiveRegion="polite">
            {caption}
          </Text>
        </View>
        <View style={local.scanFoot}>
          <Pressable
            onPress={() => router.replace({ pathname: '/pair-code', params: flowParams(params) })}
            disabled={step.busy}
            accessibilityRole="button"
            style={[local.scanAlt, step.busy && { opacity: 0.5 }]}
          >
            <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '500' }}>Enter code instead</Text>
          </Pressable>
        </View>
      </SafeAreaView>
      <ReplaceAlert t={useTheme()} step={step} onDecline={() => { seen.current = null; }} />
    </View>
  );
}

/** For a phone with camera access off: the desktop's address and code, typed. */
export function PairCodeScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<FlowParams>();
  const step = usePairStep(params);
  const [host, setHost] = useState('');
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = () => {
    const address = normalizeAddress(host);
    const exact = normalizeCode(code);
    if (!address) return setProblem('Type the address Wayfinder shows on your desktop, like http://100.101.102.103:4479.');
    if (!exact) return setProblem('A pairing code is eight letters and numbers, like ABCD-EF23.');
    setProblem(null);
    void step.begin(address, exact);
  };
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Enter code" back="Back" onBack={() => router.back()} />
      <KeyboardAvoidingView style={local.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={kit.scroll} keyboardShouldPersistTaps="handled">
          <Text style={{ color: t.textSecondary, fontSize: 15, lineHeight: 21, marginTop: 12, marginHorizontal: 4, marginBottom: 4 }}>
            Type the address and pairing code that Wayfinder shows on your desktop.
          </Text>
          <Text style={[local.label, { color: t.textSecondary }]} nativeID="pc-host">
            Desktop address
          </Text>
          <TextInput
            accessibilityLabelledBy="pc-host"
            accessibilityLabel="Desktop address"
            value={host}
            onChangeText={setHost}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="ramon-pc.tail5c2e.ts.net"
            placeholderTextColor={t.textMuted}
            style={[local.field, { backgroundColor: t.wash, color: t.textPrimary }]}
          />
          <Text style={[local.label, { color: t.textSecondary }]} nativeID="pc-code">
            Pairing code
          </Text>
          <TextInput
            accessibilityLabelledBy="pc-code"
            accessibilityLabel="Pairing code"
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="one-time-code"
            placeholder="XXXX-XXXX"
            placeholderTextColor={t.textMuted}
            style={[local.field, local.mono, { backgroundColor: t.wash, color: t.textPrimary }]}
            onSubmitEditing={submit}
          />
          <Fine t={t}>{problem ?? 'Each code works once and expires after a few minutes.'}</Fine>
          <View style={kit.actions}>
            <Button t={t} icon="link" label="Pair" busy={step.busy} onPress={submit} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <ReplaceAlert t={t} step={step} />
    </SafeAreaView>
  );
}

/** B's check after the scan: the desktop's name and address, and what this phone will be able to do. */
export function PairConfirmScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<FlowParams & { address: string; code: string; name: string }>();
  const desktop = useDesktop();
  const [busy, setBusy] = useState(false);
  const name = params.name;
  const pair = async () => {
    setBusy(true);
    try {
      await desktop.pair(params.address, params.code, name);
      router.replace({ pathname: '/paired', params: { ...flowParams(params), name } });
    } catch (error) {
      setBusy(false);
      const kind: ErrorKind = error instanceof PairRefused ? (error.reason === 'used' ? 'used' : 'expired') : 'unreachable';
      router.replace({ pathname: '/pair-error', params: { ...flowParams(params), kind, address: params.address, code: params.code, name } });
    }
  };
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Pair a desktop" back={params.back ?? 'Back'} onBack={busy ? undefined : () => router.back()} />
      <ScrollView contentContainerStyle={kit.scroll}>
        <TileHeading t={t} icon="desktop" title={`Pair with ${name}?`}>
          <Text style={{ color: t.textMuted, fontSize: 13.5, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>{addressLabel(params.address)}</Text>
        </TileHeading>
        <SectionTitle t={t}>This phone will</SectionTitle>
        <Group t={t}>
          <Row t={t} icon="play" title={`Start tickets on ${name}`} sub="T3 Code runs them there" />
          <Row t={t} icon="eye" title="Watch their sessions live" sub="History, tools, status and outcome" />
        </Group>
        <Fine t={t}>Replies and approvals stay in T3 Code on {name}. You can unpair in Settings → Desktop.</Fine>
      </ScrollView>
      <View style={kit.foot}>
        <Button t={t} icon="link" label={busy ? 'Pairing…' : `Pair with ${name}`} busy={busy} onPress={() => void pair()} />
        <Button t={t} tone="quiet" label="Cancel" disabled={busy} onPress={() => router.back()} />
      </View>
    </SafeAreaView>
  );
}

/** B's Paired. Done returns to where pairing began: the ticket, or Settings → Desktop. */
export function PairedScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<FlowParams & { name: string }>();
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Hero t={t} icon="check" tone="ok" title={`Paired with ${params.name}`}>
        Start a next-up ticket from its page. Settings → Desktop shows this pairing.
      </Hero>
      <View style={kit.foot}>
        <Button t={t} label="Done" onPress={() => router.dismiss(depthOf(params))} />
      </View>
    </SafeAreaView>
  );
}

/** In the style of S-A’s “That code expired”, with a way on from each. */
export function PairErrorScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<FlowParams & { kind: ErrorKind; address: string; code: string; name?: string }>();
  const step = usePairStep(params);
  const name = params.name ?? addressLabel(params.address ?? '');
  const copy = {
    expired: { icon: 'refresh', title: 'That pairing code expired', body: 'Pairing codes only last a few minutes. Show a new one in Wayfinder on your desktop, then scan it.', main: 'Scan again', alt: 'Enter code instead' },
    used: { icon: 'qr', title: 'That code was already used', body: 'Each pairing code works once. Show a new one in Wayfinder on your desktop.', main: 'Scan again', alt: 'Enter code instead' },
    unreachable: {
      icon: 'desktop',
      title: `Can’t reach ${name}`,
      body: `Check that Tailscale is on, on this phone and on ${name}, signed in to the same account, and that ${name} is awake.`,
      main: 'Try again',
      alt: 'Scan a different code',
    },
  }[params.kind ?? 'expired'] as { icon: 'refresh' | 'qr' | 'desktop'; title: string; body: string; main: string; alt: string };
  const scan = () => router.replace({ pathname: '/pair-scan', params: flowParams(params) });
  const main = params.kind === 'unreachable' ? () => void step.begin(params.address, params.code) : scan;
  const alt = params.kind === 'unreachable' ? scan : () => router.replace({ pathname: '/pair-code', params: flowParams(params) });
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Pair" back="Back" onBack={() => router.back()} />
      <Hero t={t} icon={copy.icon} tone="warn" title={copy.title}>
        {copy.body}
      </Hero>
      <View style={kit.foot}>
        <Button t={t} label={copy.main} busy={step.busy} onPress={main} />
        <LinkButton t={t} label={copy.alt} onPress={alt} />
      </View>
      <ReplaceAlert t={t} step={step} />
    </SafeAreaView>
  );
}

const local = StyleSheet.create({
  fill: { flex: 1 },
  label: { marginTop: 14, marginBottom: 6, marginHorizontal: 4, fontSize: 13.5, fontWeight: '600' },
  field: { minHeight: 48, borderRadius: 11, paddingHorizontal: 12, fontSize: 16 },
  mono: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', letterSpacing: 1 },
  scanBar: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  scanClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  scanTitle: { flex: 1, color: '#ffffff', fontSize: 17, fontWeight: '600', textAlign: 'center' },
  cam: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  finder: { width: 260, height: 260, borderRadius: 18, overflow: 'hidden', borderWidth: 3, borderColor: '#ffffff', backgroundColor: '#111111' },
  finderBusy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' },
  scanCap: { marginTop: 20, color: '#ffffff', fontSize: 15, lineHeight: 21, textAlign: 'center', maxWidth: 300 },
  scanFoot: { paddingHorizontal: 20, paddingBottom: 24, alignItems: 'center' },
  scanAlt: { minHeight: 44, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
});
