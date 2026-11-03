import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { BackButton } from '../auth/BackButton';
import { Icon, type IconName } from '../auth/Icon';
import type { Theme } from '../auth/theme';

// #224's phone parts (session.css, account.css) drawn in React Native, on the desktop's tokens.

/** "10:24", as the prototype writes times. */
export const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** #316 G-a's bar: title on the true centre, Back on the content edge. */
export function Bar({ t, title, back, onBack }: { t: Theme; title: string; back?: string; onBack?: (() => void) | undefined }) {
  return (
    <View style={styles.bar}>
      <View style={styles.barSide}>{back && onBack ? <BackButton t={t} label={back} onPress={onBack} /> : null}</View>
      <Text style={[styles.barTitle, { color: t.textPrimary }]} accessibilityRole="header" numberOfLines={1}>
        {title}
      </Text>
      <View style={styles.barSide} />
    </View>
  );
}

/** The 64px tile, heading and line under it, as on Settings → Desktop and B's pairing pages. */
export function TileHeading({ t, icon, title, children, muted }: { t: Theme; icon: IconName; title: string; children?: ReactNode; muted?: boolean }) {
  return (
    <View style={styles.profile}>
      <View style={[styles.tile, { backgroundColor: t.surface, borderColor: t.hairline }]}>
        <Icon name={icon} color={muted ? t.textMuted : t.textSecondary} size={32} />
      </View>
      <Text style={[styles.name, { color: t.textPrimary }]} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function Lead({ t, children }: { t: Theme; children: ReactNode }) {
  return <Text style={[styles.lead, { color: t.textMuted }]}>{children}</Text>;
}

export function Fine({ t, children, center }: { t: Theme; children: ReactNode; center?: boolean }) {
  return <Text style={[styles.fine, { color: t.textMuted }, center && { textAlign: 'center' }]}>{children}</Text>;
}

/** #316's notice: a check (or warning) and a bold line, with an optional second line. */
export function Notice({ t, tone, text, more }: { t: Theme; tone: 'ok' | 'warn'; text: string; more?: string | undefined }) {
  return (
    <View style={[styles.notice, { backgroundColor: t.surface, borderColor: t.hairline }]} accessibilityRole="alert">
      <Icon name={tone === 'warn' ? 'alert' : 'check'} color={tone === 'warn' ? t.stateBlocked : t.stateFrontier} size={18} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.textPrimary, fontSize: 14, fontWeight: '700' }}>{text}</Text>
        {more ? <Text style={{ color: t.textSecondary, fontSize: 14, marginTop: 4 }}>{more}</Text> : null}
      </View>
    </View>
  );
}

/** A banner with an accent edge, as #223's .m-banner. */
export function Banner({ t, accent, icon, children }: { t: Theme; accent: string; icon: IconName; children: ReactNode }) {
  return (
    <View style={[styles.banner, { borderColor: accent, backgroundColor: t.surface }]} accessibilityRole="text">
      <Icon name={icon} color={accent} size={18} />
      <Text style={{ flex: 1, color: t.textPrimary, fontSize: 14.5, lineHeight: 20 }}>{children}</Text>
    </View>
  );
}

export type Reachability = 'checking' | 'online' | 'offline' | 'none';

export function Dot({ t, reach }: { t: Theme; reach: Reachability }) {
  const color = reach === 'online' ? t.stateFrontier : reach === 'offline' ? t.stateBlocked : t.textMuted;
  return <View style={[styles.dot, { backgroundColor: color }]} />;
}

/** The connection line above Start: "RAMON‑PC · Online", "Can’t reach RAMON‑PC · last reached 10:14", "Checking RAMON‑PC…". */
export function ConnLine({ t, reach, name, lastReached }: { t: Theme; reach: Reachability; name: string; lastReached: number | null }) {
  return (
    <View style={styles.conn}>
      {reach === 'checking' ? <ActivityIndicator size="small" color={t.textMuted} /> : <Dot t={t} reach={reach} />}
      <Text style={{ flex: 1, color: t.textSecondary, fontSize: 13.5, lineHeight: 18 }}>
        {reach === 'checking' ? (
          `Checking ${name}…`
        ) : reach === 'offline' ? (
          <>
            <Text style={{ color: t.textPrimary, fontWeight: '600' }}>Can’t reach {name}</Text>
            {lastReached ? ` · last reached ${clock(lastReached)}` : ''}
          </>
        ) : (
          <>
            <Text style={{ color: t.textPrimary, fontWeight: '600' }}>{name}</Text> · Online
          </>
        )}
      </Text>
    </View>
  );
}

export type PillKind = 'starting' | 'waiting' | 'sending' | 'rejected';
const PILL: Record<PillKind, { label: string; icon: IconName | null }> = {
  starting: { label: 'Starting', icon: null },
  waiting: { label: 'Waiting to send', icon: 'clock' },
  sending: { label: 'Sending', icon: null },
  rejected: { label: 'Didn’t start', icon: 'ban' },
};

/** The desktop's .handoff-pill: a run's status word with its icon. */
export function Pill({ t, kind }: { t: Theme; kind: PillKind }) {
  const look = PILL[kind];
  const color = kind === 'rejected' ? t.stateFailed : kind === 'waiting' ? t.textSecondary : t.handoffWorking;
  return (
    <View style={[styles.pill, { borderColor: kind === 'waiting' ? t.hairline : color, backgroundColor: t.surface }]}>
      {look.icon ? <Icon name={look.icon} color={color} size={14} /> : <ActivityIndicator size="small" color={color} style={{ transform: [{ scale: 0.6 }], width: 14, height: 14 }} />}
      <Text style={{ color, fontSize: 12.5, fontWeight: '600' }}>{look.label}</Text>
    </View>
  );
}

/** "Turn on Tailscale…", "Open Wayfinder…", "Scan it here…": the same three steps everywhere pairing starts. */
export function PairSteps({ t }: { t: Theme }) {
  const steps = [
    'Turn on Tailscale on this phone and on your desktop, signed in to the same account.',
    'Open Wayfinder on your desktop and show a pairing code.',
    'Scan it here. Each code works once and expires after a few minutes.',
  ];
  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.hairline }]}>
      {steps.map((step, i) => (
        <View key={step} style={[styles.step, i > 0 && { borderTopWidth: 1, borderTopColor: t.gridline }]}>
          <View style={[styles.stepMark, { borderColor: t.gridline }]}>
            <Text style={{ color: t.textMuted, fontSize: 13, fontWeight: '600' }}>{i + 1}</Text>
          </View>
          <Text style={{ flex: 1, color: t.textPrimary, fontSize: 15, lineHeight: 21 }}>{step}</Text>
        </View>
      ))}
    </View>
  );
}

/** A centred hero: the pairing result and error pages. */
export function Hero({ t, icon, tone, title, children }: { t: Theme; icon: IconName; tone: 'ok' | 'warn'; title: string; children: ReactNode }) {
  return (
    <View style={styles.hero} accessibilityRole={tone === 'warn' ? 'alert' : undefined}>
      <View style={[styles.logo, { backgroundColor: tone === 'ok' ? t.stateFrontier : t.stateBlocked }]}>
        <Icon name={icon} color={tone === 'ok' ? '#ffffff' : '#000000'} size={40} />
      </View>
      <Text style={[styles.heroTitle, { color: t.textPrimary }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={{ color: t.textSecondary, fontSize: 16, textAlign: 'center' }}>{children}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  bar: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  barSide: { flex: 1, alignItems: 'flex-start' },
  barTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center', maxWidth: '60%' },
  scroll: { paddingHorizontal: 16, paddingBottom: 24 },
  profile: { alignItems: 'center', paddingTop: 12, paddingBottom: 4 },
  tile: { width: 64, height: 64, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  name: { marginTop: 10, marginBottom: 2, fontSize: 20, fontWeight: '600', textAlign: 'center' },
  lead: { maxWidth: 300, marginTop: 4, fontSize: 13.5, lineHeight: 19.5, textAlign: 'center' },
  fine: { marginTop: 8, marginHorizontal: 4, fontSize: 13, lineHeight: 18 },
  notice: { flexDirection: 'row', gap: 10, marginTop: 8, marginBottom: 4, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1 },
  banner: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  conn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 26, paddingVertical: 3, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, alignSelf: 'flex-start' },
  card: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 2 },
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 12 },
  stepMark: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  logo: { width: 72, height: 72, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { marginTop: 20, marginBottom: 8, fontSize: 28, fontWeight: '700', letterSpacing: -0.28, textAlign: 'center' },
  foot: { gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 },
  actions: { gap: 4, marginTop: 16 },
});
