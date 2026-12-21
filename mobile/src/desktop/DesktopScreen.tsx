import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatSince } from '../auth/copy';
import { Button, CenteredAlert, Group, LinkButton, Row, RowButton, SectionTitle } from '../auth/rows';
import { useTheme } from '../maps/components';
import { useDesktop } from './DesktopProvider';
import type { Reach } from './DesktopProvider';
import { Bar, clock, Dot, Fine, Lead, Notice, PairSteps, styles as kit, TileHeading } from './kit';
import { defaultChoice } from './models';
import { addressLabel } from './pairing';
import { plural } from './state';
import type { TicketRef } from './state';

/** The Desktop row's second line on Settings. */
export function desktopRowSub(name: string | null, reach: Reach, waiting: number): string {
  if (!name) return 'Not paired';
  if (waiting) return `${name} · ${waiting} waiting to send`;
  return `${name} · ${reach === 'checking' ? 'Checking\u2026' : reach === 'offline' ? 'Can’t reach' : 'Online'}`;
}

const openTicket = (ref: TicketRef) =>
  router.push({ pathname: '/ticket', params: { repo: ref.repo, number: ref.ticket, mapNumber: ref.map } });

/** Settings → Desktop, the same in A, B and C (#224); not paired, it keeps the shared page (#231 decision). */
export function DesktopScreen() {
  const t = useTheme();
  const desktop = useDesktop();
  const { pairing, state, reach } = desktop;
  const [confirm, setConfirm] = useState(false);
  const [unpairing, setUnpairing] = useState(false);
  // A notice is read once: leaving the page clears it.
  const { clearNotice } = desktop;
  useEffect(() => () => clearNotice(), [clearNotice]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));
  const notice = state.notice ? <Notice t={t} tone={state.notice.tone} text={state.notice.text} more={state.notice.more} /> : null;

  if (!pairing) {
    return (
      <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
        <Bar t={t} title="Desktop" back="Settings" onBack={back} />
        <ScrollView contentContainerStyle={kit.scroll}>
          {notice}
          <TileHeading t={t} icon="desktop" title="No desktop paired" muted>
            <Lead t={t}>Pair Wayfinder on your desktop to start tickets there and watch them run here.</Lead>
          </TileHeading>
          <SectionTitle t={t}>How to pair</SectionTitle>
          <PairSteps t={t} />
          <View style={kit.actions}>
            <Button t={t} icon="qr" label="Scan pairing code" onPress={() => router.push({ pathname: '/pair-scan', params: { depth: '1', back: 'Desktop' } })} />
            <LinkButton t={t} label="Enter code instead" onPress={() => router.push({ pathname: '/pair-code', params: { depth: '1', back: 'Desktop' } })} />
          </View>
          <Fine t={t} center>
            Maps load straight from GitHub, so they work without a desktop.
          </Fine>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const name = pairing.name;
  const lost = state.pending.length;
  const lostText = lost ? ` Its ${plural(lost, 'waiting start')} ${lost === 1 ? 'is' : 'are'} discarded.` : '';
  const pushes = reach === 'offline' ? ` ${name} can’t be reached, so remove this phone there too to stop its pushes.` : ` ${name} stops sending it pushes.`;
  // M2: a start turned down because its model is gone asks again, on its ticket.
  const chooseAgain = (d: TicketRef & { title: string }) => {
    desktop.dismissTurnedDown(d);
    desktop.setDraft({ repo: d.repo, map: d.map, ticket: d.ticket, title: d.title, choice: defaultChoice(), alert: true });
    openTicket(d);
  };
  const unpair = async () => {
    setConfirm(false);
    setUnpairing(true);
    await desktop.unpair();
    setUnpairing(false);
  };
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Desktop" back="Settings" onBack={back} />
      <ScrollView contentContainerStyle={kit.scroll}>
        {notice}
        <TileHeading t={t} icon="desktop" title={name}>
          <View style={local.connRow}>
            {reach === 'checking' ? <ActivityIndicator size="small" color={t.textMuted} /> : <Dot t={t} reach={reach} />}
            <Text style={{ color: t.textSecondary, fontSize: 13.5 }}>
              {reach === 'checking'
                ? 'Checking…'
                : reach === 'offline'
                  ? `Can’t reach${state.lastReachedAt ? ` · last reached ${clock(state.lastReachedAt)}` : ''}`
                  : 'Online · through Tailscale'}
            </Text>
          </View>
          {reach === 'offline' ? <LinkButton t={t} label="Try now" onPress={() => void desktop.tryNow()} /> : null}
        </TileHeading>

        {state.pending.length ? (
          <>
            <SectionTitle t={t}>Waiting to send</SectionTitle>
            <Group t={t}>
              {[...state.pending]
                .sort((a, b) => a.createdAt - b.createdAt)
                .map((p) => {
                  const busy = !!desktop.sending && desktop.sending.ticket === p.ticket && desktop.sending.repo === p.repo;
                  return (
                    <Row
                      key={p.requestId}
                      t={t}
                      title={`#${p.ticket} ${p.title}`}
                      sub={`${busy ? 'Sending…' : `Waiting since ${clock(p.createdAt)}`} · ${p.label}`}
                      onPress={() => openTicket(p)}
                      after={<RowButton t={t} label="Cancel" disabled={busy} accessibilityLabel={`Cancel the start of #${p.ticket}`} onPress={() => desktop.cancelStart(p)} />}
                    />
                  );
                })}
            </Group>
            <Fine t={t}>
              They stay on this phone, even if Wayfinder closes, until they’re sent or cancelled. They send by themselves, oldest first, the next time Wayfinder is open and reaches {name}, which checks each ticket is still ready. Each sends its ticket and the exact model. {name} checks the model is still offered, and turns the start down if it isn’t.
            </Fine>
          </>
        ) : null}

        {state.turnedDown.length ? (
          <>
            <SectionTitle t={t}>Needs attention</SectionTitle>
            <Group t={t}>
              {state.turnedDown.map((d) => (
                <Row
                  key={`${d.repo}#${d.map}#${d.ticket}`}
                  t={t}
                  title={`#${d.ticket} ${d.title}`}
                  sub={d.why}
                  wrap
                  onPress={() => openTicket(d)}
                  after={
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {d.model ? <RowButton t={t} label="Choose model" accessibilityLabel={`Choose a model for #${d.ticket}`} onPress={() => chooseAgain(d)} /> : null}
                      <RowButton t={t} label="Dismiss" accessibilityLabel={`Dismiss #${d.ticket}`} onPress={() => desktop.dismissTurnedDown(d)} />
                    </View>
                  }
                />
              ))}
            </Group>
          </>
        ) : null}

        <SectionTitle t={t}>Connection</SectionTitle>
        <Group t={t}>
          <Row t={t} icon="check" title={`Paired since ${formatSince(pairing.pairedAt, Date.now())}`} sub={`Starts and watching go through ${name}`} />
          <Row t={t} icon="link" title="Through Tailscale" sub={addressLabel(pairing.address)} />
          <Row
            t={t}
            icon="swap"
            title="Pair a different desktop"
            sub="This phone pairs with one desktop at a time"
            trailing="chevron"
            onPress={() => router.push({ pathname: '/pair-scan', params: { depth: '1', replace: '1', back: 'Desktop' } })}
          />
        </Group>
        <View style={{ height: 24 }} />
        <Group t={t}>
          <Row t={t} icon="unlink" title={unpairing ? 'Unpairing…' : 'Unpair'} sub={`Forgets ${name} on this phone`} danger disabled={unpairing} onPress={() => setConfirm(true)} />
        </Group>
        <Fine t={t}>Maps load straight from GitHub, so they work while {name} is off.</Fine>
      </ScrollView>
      <CenteredAlert
        t={t}
        visible={confirm}
        title={`Unpair ${name}?`}
        body={`This phone stops starting and watching tickets on ${name}.${lostText}${pushes}`}
        ok="Unpair"
        danger
        onCancel={() => setConfirm(false)}
        onConfirm={() => void unpair()}
      />
    </SafeAreaView>
  );
}

const local = StyleSheet.create({
  fill: { flex: 1 },
  connRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
});
