import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../auth/Icon';
import { Button, Group, Row, SectionTitle } from '../auth/rows';
import type { Theme } from '../auth/theme';
import { useTheme } from '../maps/components';
import { useDesktop } from './DesktopProvider';
import { Banner, Bar, clock, Fine, Lead, styles as kit, TileHeading } from './kit';
import { effortOf, lookup, modelSub, modelText, resolve, TIER_LABEL, TIERS } from './models';
import type { StartChoice } from './models';

function Mark({ t, checked, off }: { t: Theme; checked: boolean; off: boolean }) {
  return (
    <View style={[local.mark, { borderColor: off ? t.hairline : t.textMuted }, checked && { backgroundColor: t.accentText, borderColor: t.accentText }]}>
      {checked ? <Icon name="check" color={t.surface} size={14} /> : null}
    </View>
  );
}

/** M2's Model page, laid out as B's "Pair a desktop": tile, heading, grouped rows, actions at the foot. */
export function ModelScreen() {
  const t = useTheme();
  const desktop = useDesktop();
  const start = desktop.draft;
  const catalog = desktop.state.catalog;
  const [draft, setDraft] = useState<StartChoice | null>(start?.choice ?? null);
  const name = desktop.pairing?.name ?? 'your desktop';
  // Back and Cancel return to the alert with its earlier choice; Use returns with this one.
  const leave = (choice: StartChoice | null) => {
    if (start) desktop.setDraft({ ...start, choice: choice ?? start.choice, alert: true });
    if (router.canGoBack()) router.back();
  };
  if (!start || !catalog || !draft)
    return (
      <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
        <Bar t={t} title="Model" back="Back" onBack={() => leave(null)} />
      </SafeAreaView>
    );
  const data = catalog.data;
  const r = resolve(data, draft, name);
  const pickedModel = draft.pick ? lookup(data, draft.pick)?.model : null;
  const offline = desktop.reach === 'offline';
  const radio = (key: string, checked: boolean, off: boolean, title: string, sub: string, choose: () => void) => (
    <Row
      key={key}
      t={t}
      lead={<Mark t={t} checked={checked} off={off} />}
      title={title}
      sub={sub}
      muted={off}
      disabled={off}
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: off }}
      onPress={choose}
    />
  );
  return (
    <SafeAreaView style={[local.fill, { backgroundColor: t.plane }]}>
      <Bar t={t} title="Model" back="Back" onBack={() => leave(null)} />
      <ScrollView contentContainerStyle={kit.scroll}>
        <TileHeading t={t} icon="terminal" title={`Model for #${start.ticket}`}>
          <Lead t={t}>
            T3 Code on {name} runs #{start.ticket} with it.
          </Lead>
        </TileHeading>
        {offline ? (
          <View style={{ marginTop: 12 }}>
            <Banner t={t} accent={t.stateBlocked} icon="clock">
              <Text style={{ fontWeight: '700' }}>Can’t reach {name}.</Text> This is the list it sent at {clock(catalog.at)}. If the model is gone when the start arrives, the start is turned down.
            </Banner>
          </View>
        ) : null}
        <SectionTitle t={t}>{`Tier defaults, set on ${name}`}</SectionTitle>
        <Group t={t}>
          {TIERS.map((tier) => {
            const ref = data.tiers[tier];
            const found = lookup(data, ref);
            const text = modelText(data, ref);
            const sub = !ref ? `Not set on ${name}` : found?.provider.ready ? (text ?? '') : `${text ?? ref.model} isn’t ready`;
            return radio(`tier-${tier}`, !draft.pick && draft.tier === tier, false, `${TIER_LABEL[tier]} default`, sub, () => setDraft({ tier, pick: null }));
          })}
        </Group>
        {data.providers.map((p) => (
          <View key={p.instanceId}>
            <SectionTitle t={t}>{`${p.name}${p.ready ? '' : ' · not ready'}`}</SectionTitle>
            <Group t={t}>
              {p.models.map((m) =>
                radio(
                  `${p.instanceId}:${m.slug}`,
                  draft.pick?.instanceId === p.instanceId && draft.pick.model === m.slug,
                  !p.ready,
                  m.name,
                  modelSub(p, m, name),
                  () => setDraft({ tier: draft.tier, pick: { instanceId: p.instanceId, model: m.slug } }),
                ),
              )}
            </Group>
          </View>
        ))}
        {pickedModel?.effort && draft.pick ? (
          <>
            <SectionTitle t={t}>{pickedModel.effort.label}</SectionTitle>
            <View style={[local.seg, { backgroundColor: t.wash }]} accessibilityRole="radiogroup" accessibilityLabel={pickedModel.effort.label}>
              {pickedModel.effort.options.map((o) => {
                const on = effortOf(pickedModel, draft.pick!) === o.id;
                return (
                  <Pressable
                    key={o.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setDraft({ tier: draft.tier, pick: { ...draft.pick!, effort: { id: pickedModel.effort!.id, value: o.id } } })}
                    style={[local.segButton, on && { backgroundColor: t.surface }]}
                  >
                    <Text style={{ color: on ? t.textPrimary : t.textSecondary, fontWeight: on ? '600' : '500', fontSize: 14 }}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}
        <Fine t={t}>For this start only. Tier defaults change in Settings → Tasks in Wayfinder on {name}.</Fine>
      </ScrollView>
      <View style={kit.foot}>
        <Button t={t} icon="check" label={`Use ${r.text ?? 'this model'}`} disabled={!r.exact} onPress={() => leave(draft)} />
        <Button t={t} tone="quiet" label="Cancel" onPress={() => leave(null)} />
      </View>
    </SafeAreaView>
  );
}

const local = StyleSheet.create({
  fill: { flex: 1 },
  mark: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  seg: { flexDirection: 'row', padding: 3, borderRadius: 12 },
  segButton: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
});
