import type { ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from './Icon';
import type { Theme } from './theme';

// #316 G-a's Settings parts (section titles, grouped rows, the centred alert) and #223's buttons,
// shared by Settings, Settings → Desktop, pairing and the Model page.

export function SectionTitle({ t, children }: { t: Theme; children: string }) {
  return (
    <Text style={[styles.sectionTitle, { color: t.textMuted }]} accessibilityRole="header">
      {children.toUpperCase()}
    </Text>
  );
}

export function Group({ t, children }: { t: Theme; children: ReactNode }) {
  return <View style={[styles.group, { backgroundColor: t.surface, borderColor: t.hairline }]}>{children}</View>;
}

export function Row(props: {
  t: Theme;
  icon?: IconName;
  lead?: ReactNode;
  title: string;
  sub?: string;
  /** Let the second line wrap instead of ending in an ellipsis. */
  wrap?: boolean;
  trailing?: IconName;
  danger?: boolean;
  muted?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean; disabled?: boolean };
  accessibilityRole?: 'button' | 'radio';
  disabled?: boolean;
  after?: ReactNode;
}) {
  const { t, icon, lead, title, sub, wrap, trailing, danger, muted, onPress, after, disabled } = props;
  const content = (
    <>
      {lead ?? (icon ? <Icon name={icon} color={danger ? t.stateFailed : t.textSecondary} /> : null)}
      <View style={styles.rowMain}>
        <Text style={[styles.rowTitle, { color: danger ? t.stateFailed : muted ? t.textMuted : t.textPrimary }]}>{title}</Text>
        {sub ? (
          <Text style={[styles.rowSub, { color: t.textMuted }]} numberOfLines={wrap ? undefined : 1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {trailing ? <Icon name={trailing} color={t.textMuted} size={18} /> : null}
    </>
  );
  const rowStyle = [styles.row, { borderTopColor: t.gridline }];
  if (!onPress)
    return (
      <View style={rowStyle}>
        {content}
        {after}
      </View>
    );
  return (
    <View style={[rowStyle, styles.rowOuter]}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole={props.accessibilityRole ?? 'button'}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={props.accessibilityState}
        style={({ pressed }) => [styles.rowPress, pressed && { backgroundColor: t.wash }]}
      >
        {content}
      </Pressable>
      {after}
    </View>
  );
}

/** A small outlined button inside a row (Cancel, Dismiss, Choose model). */
export function RowButton({ t, label, onPress, disabled, accessibilityLabel }: { t: Theme; label: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: disabled === true }}
      style={({ pressed }) => [styles.rowButton, { borderColor: t.hairline, opacity: disabled ? 0.5 : 1 }, pressed && { backgroundColor: t.wash }]}
    >
      <Text style={{ color: t.textSecondary, fontSize: 14, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

export function Button(props: {
  t: Theme;
  tone?: 'accent' | 'quiet';
  label: string;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const { t, tone = 'accent', label, icon, busy, onPress } = props;
  const fill = tone === 'accent' ? t.accentFill : t.surface;
  const ink = tone === 'accent' ? t.onAccent : t.textPrimary;
  const disabled = busy === true || props.disabled === true || !onPress;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled, busy: busy === true }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: fill, opacity: disabled ? 0.5 : pressed ? 0.92 : 1 },
        tone === 'quiet' && { borderWidth: 1, borderColor: t.hairline },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : icon ? <Icon name={icon} color={ink} /> : null}
      <Text style={[styles.buttonLabel, { color: ink }]}>{label}</Text>
    </Pressable>
  );
}

export function LinkButton({ t, label, onPress }: { t: Theme; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.link}>
      <Text style={{ color: t.accentText, fontSize: 15, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

/** #316's B-confirm: a centred card with two actions side by side; the first is Cancel. */
export function CenteredAlert(props: {
  t: Theme;
  visible: boolean;
  title: string;
  body: ReactNode;
  children?: ReactNode;
  ok: string;
  danger?: boolean;
  okDisabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  wide?: boolean;
}) {
  const { t, visible, title, body, children, ok, danger, okDisabled, onCancel, onConfirm, wide } = props;
  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onCancel}>
      <View style={styles.scrim}>
        <View style={[styles.alert, wide && { width: 312 }, { backgroundColor: t.surface }]} accessibilityViewIsModal>
          <Text style={[styles.alertTitle, { color: t.textPrimary }]} accessibilityRole="header">
            {title}
          </Text>
          <Text style={[styles.alertBody, { color: t.textSecondary }]}>{body}</Text>
          {children ? <View style={styles.alertBlock}>{children}</View> : null}
          <View style={[styles.alertActions, { borderTopColor: t.gridline }]}>
            <Pressable onPress={onCancel} accessibilityRole="button" style={styles.alertButton}>
              <Text style={[styles.alertLabel, { color: t.accentText }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={okDisabled}
              accessibilityRole="button"
              accessibilityState={{ disabled: okDisabled === true }}
              style={[styles.alertButton, { borderLeftWidth: 1, borderLeftColor: t.gridline, opacity: okDisabled ? 0.5 : 1 }]}
            >
              <Text style={[styles.alertLabel, styles.alertStrong, { color: danger ? t.stateFailed : t.accentText }]}>{ok}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

export const styles = StyleSheet.create({
  sectionTitle: { marginTop: 22, marginBottom: 8, marginHorizontal: 4, fontSize: 13, fontWeight: '600', letterSpacing: 0.52 },
  group: { borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowOuter: { paddingVertical: 0, paddingLeft: 0, paddingRight: 8, gap: 8 },
  rowPress: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 14, paddingRight: 4 },
  rowMain: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 15.5, fontWeight: '500', lineHeight: 20 },
  rowSub: { marginTop: 2, fontSize: 13 },
  rowButton: { minHeight: 34, marginVertical: 5, paddingHorizontal: 12, borderWidth: 1, borderRadius: 9, justifyContent: 'center' },
  button: { minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, paddingHorizontal: 16 },
  buttonLabel: { fontSize: 16, fontWeight: '600' },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  scrim: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0, 0, 0, 0.32)' },
  alert: { width: 280, borderRadius: 16, overflow: 'hidden' },
  alertTitle: { marginTop: 20, marginHorizontal: 16, marginBottom: 4, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  alertBody: { marginHorizontal: 16, marginBottom: 18, fontSize: 14, textAlign: 'center' },
  alertBlock: { marginTop: -6, marginHorizontal: 16, marginBottom: 16 },
  alertActions: { flexDirection: 'row', borderTopWidth: 1 },
  alertButton: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  alertLabel: { fontSize: 16 },
  alertStrong: { fontWeight: '600' },
});
