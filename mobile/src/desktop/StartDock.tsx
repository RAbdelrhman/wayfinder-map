import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Icon } from '../auth/Icon';
import { Button, CenteredAlert } from '../auth/rows';
import type { Theme } from '../auth/theme';
import { useTheme } from '../maps/components';
import type { TicketState } from '../shared';
import { isSending, useDesktop } from './DesktopProvider';
import { Banner, clock, ConnLine, Pill } from './kit';
import { defaultChoice, pickRowCopy, resolve } from './models';
import { sameTicket } from './state';
import type { TicketRef } from './state';

type Ref = TicketRef & { title: string };

/** Why Start is off: blocked and closed tickets show the button disabled, with the reason under it. */
export function startableReason(state: TicketState, blockers: number[]): string | null {
  if (state === 'done') return 'This ticket is closed.';
  if (state === 'blocked') return `Waiting on ${blockers.map((n) => `#${n}`).join(' and ')}.`;
  return null;
}

/** M2's Model row: the model, where it comes from, and a chevron to change it. */
function ModelRow({ t, value, sub, warn, onPress }: { t: Theme; value: string; sub: string; warn: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Model: ${value}. ${sub} Change`}
      style={({ pressed }) => [local.pick, { borderColor: warn ? t.stateBlocked : t.hairline, backgroundColor: pressed ? t.wash : t.surface }]}
    >
      <Icon name={warn ? 'alert' : 'terminal'} color={warn ? t.stateBlocked : t.textSecondary} size={18} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.textMuted, fontSize: 12.5, fontWeight: '600' }}>Model</Text>
        <Text style={{ color: t.textPrimary, fontSize: 15, fontWeight: '500' }} numberOfLines={1}>
          {value}
        </Text>
        <Text style={{ color: t.textMuted, fontSize: 12.5 }}>{sub}</Text>
      </View>
      <Icon name="chevron" color={t.textMuted} size={16} />
    </Pressable>
  );
}

/** A's action bar on the ticket (#224 chosen path), with M2's start alert. */
export function StartDock({ ticket, state, blockers, watch, openSession }: { watch: string | null; openSession: () => void; ticket: Ref; state: TicketState; blockers: number[] }) {
  const t = useTheme();
  const desktop = useDesktop();
  const { pairing, reach } = desktop;
  if (!desktop.ready) return null;
  const n = ticket.ticket;

  if (!pairing)
    return (
      <View style={[local.bar, { backgroundColor: t.surface, borderTopColor: t.hairline }]}>
        <View style={local.conn}>
          <View style={[local.dot, { backgroundColor: t.textMuted }]} />
          <Text style={{ flex: 1, color: t.textSecondary, fontSize: 13.5 }}>
            <Text style={{ color: t.textPrimary, fontWeight: '600' }}>No desktop paired.</Text> Pair one to start tickets from here.
          </Text>
        </View>
        <Button t={t} tone="quiet" icon="desktop" label="Pair a desktop" onPress={() => router.push({ pathname: '/pair', params: { back: `#${n}` } })} />
      </View>
    );

  const name = pairing.name;
  const catalog = desktop.state.catalog;
  const draft = desktop.draft && sameTicket(desktop.draft, ticket) ? desktop.draft : null;
  const offline = reach === 'offline';
  const askStart = () => desktop.setDraft({ ...ticket, choice: draft?.choice ?? defaultChoice(), alert: true });
  const alert = (() => {
    if (!draft?.alert) return null;
    const r = catalog ? resolve(catalog.data, draft.choice, name) : null;
    const row = r ? pickRowCopy(r, name) : { value: 'Choose a model', sub: `${name} hasn’t sent its models yet.` };
    const send = () => {
      desktop.setDraft(null);
      void desktop.start(ticket, draft.choice).then(result => {
        if (result === 'started') openSession();
      });
    };
    return (
      <CenteredAlert
        t={t}
        wide
        visible
        title={offline ? `Can’t reach ${name}` : `Start #${n} on ${name}?`}
        body={
          offline
            ? `It may be asleep, or Tailscale may be off. Wayfinder can keep this start and send it when this phone reaches ${name}.`
            : 'T3 Code opens a new thread for it there. You can watch it here.'
        }
        ok={offline ? 'Send later' : 'Start'}
        okDisabled={!r?.exact}
        onCancel={() => desktop.setDraft(null)}
        onConfirm={send}
      >
        <ModelRow
          t={t}
          value={row.value}
          sub={row.sub}
          warn={!r?.live}
          onPress={() => {
            desktop.setDraft({ ...draft, alert: false });
            router.push('/model');
          }}
        />
        {offline && catalog ? (
          <View style={local.line}>
            <Icon name="clock" color={t.textMuted} size={16} />
            <Text style={{ flex: 1, color: t.textSecondary, fontSize: 13.5, lineHeight: 18 }}>
              From the list {name} sent at {clock(catalog.at)}. If the model is gone when the start arrives, it’s turned down.
            </Text>
          </View>
        ) : null}
      </CenteredAlert>
    );
  })();

  const turnedDown = desktop.state.turnedDown.find((d) => sameTicket(d, ticket));
  const pending = desktop.state.pending.find((p) => sameTicket(p, ticket));
  const started = desktop.state.started.find((s) => sameTicket(s, ticket));
  const sending = isSending(desktop.sending, ticket);
  const bar = [local.bar, { backgroundColor: t.surface, borderTopColor: t.hairline }];

  let body;
  if (turnedDown)
    body = (
      <>
        <Banner t={t} accent={t.stateFailed} icon="ban">
          <Text style={{ fontWeight: '700' }}>
            {turnedDown.unknown ? `Check #${n} on ${name} before trying again.` : `${name} didn’t start #${n}.`}
          </Text>{' '}
          {turnedDown.why}
        </Banner>
        <View style={local.row}>
          <View style={{ flex: 1 }}>
            <Button t={t} tone="quiet" label="OK" onPress={() => desktop.dismissTurnedDown(ticket)} />
          </View>
          {turnedDown.model ? (
            <View style={{ flex: 1 }}>
              <Button
                t={t}
                icon="terminal"
                label="Choose a model"
                onPress={() => {
                  desktop.dismissTurnedDown(ticket);
                  askStart();
                }}
              />
            </View>
          ) : null}
        </View>
      </>
    );
  else if (sending)
    body = (
      <>
        <ConnLine t={t} reach={reach} name={name} lastReached={desktop.state.lastReachedAt} />
        <Button t={t} tone="quiet" label={`Starting on ${name}…`} busy />
      </>
    );
  else if (pending)
    body = (
      <>
        <View style={local.runline}>
          <Pill t={t} kind="waiting" />
          <Text style={[local.meta, { color: t.textSecondary }]}>
            To {name} · since {clock(pending.createdAt)}. It sends when this phone can reach {name}.
          </Text>
        </View>
        <View style={local.line}>
          <Icon name="terminal" color={t.textMuted} size={14} />
          <Text style={{ flex: 1, color: t.textSecondary, fontSize: 13, lineHeight: 18 }}>
            Sends {pending.label}. Chosen from the list {name} sent at {clock(pending.catalogAt)}.
          </Text>
        </View>
        <Button t={t} tone="quiet" icon="close" label="Cancel start" onPress={() => desktop.cancelStart(ticket)} />
      </>
    );
  else if (started || watch)
    body = (
      <>
        {started?.sentLater ? (
          <View style={local.line}>
            <Icon name="send" color={t.handoffPrReady} size={16} />
            <Text style={{ flex: 1, color: t.textSecondary, fontSize: 13.5 }}>
              Sent at {clock(started.at)}, when this phone reached {name} again.
            </Text>
          </View>
        ) : null}
        <View style={local.runline}>
          <Text style={{ color: t.textPrimary, fontWeight: '600' }}>{watch || 'Starting'}</Text>
          <Text style={[local.meta, { color: t.textSecondary }]}>On {name}.</Text>
        </View>
      </>
    );
  else {
    const reason = startableReason(state, blockers);
    body = (
      <>
        <ConnLine t={t} reach={reach} name={name} lastReached={desktop.state.lastReachedAt} />
        <Button t={t} icon={offline ? 'clock' : 'play'} label={offline ? `Start when ${name} is back` : `Start on ${name}`} disabled={!!reason} onPress={askStart} />
        {reason ? <Text style={{ color: t.textSecondary, fontSize: 13, textAlign: 'center' }}>{reason}</Text> : null}
      </>
    );
  }
  return (
    <View style={bar}>
      {body}
      {watch || started ? <Button t={t} tone="quiet" label="Watch session" onPress={openSession} /> : null}
      {alert}
    </View>
  );
}

const local = StyleSheet.create({
  bar: { gap: 8, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 12, borderTopWidth: 1 },
  conn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { flexDirection: 'row', gap: 10 },
  runline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  meta: { flex: 1, minWidth: 0, fontSize: 13.5, lineHeight: 18 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 4 },
  pick: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingLeft: 12, paddingRight: 10, borderWidth: 1, borderRadius: 12 },
});
