import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Linking, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../auth/Icon';
import { useTheme } from '../maps/components';
import type { ReviewOption } from './feedback';
import type { SpeechProblem } from './speech';
import type { Review } from './useReview';

export function Button({ label, onPress, quiet, icon, disabled, fit }: {
  label: string; onPress: () => void; quiet?: boolean; icon?: IconName; disabled?: boolean; fit?: boolean;
}) {
  const t = useTheme();
  const color = quiet ? t.textPrimary : t.onAccent;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, fit ? null : styles.grow, { opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      backgroundColor: quiet ? t.surface : t.accentFill, borderColor: quiet ? t.hairline : t.accentFill }]}>
    {icon ? <Icon name={icon} color={color} /> : null}
    <Text style={[styles.buttonText, { color }]}>{label}</Text>
  </Pressable>;
}

export function Link({ label, onPress, name = label, disabled }: { label: string; onPress: () => void; name?: string; disabled?: boolean }) {
  const t = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={disabled} onPress={onPress} style={styles.link}>
    <Text style={{ color: t.accentText, fontSize: 14, fontWeight: '500' }}>{label}</Text>
  </Pressable>;
}

function Mic({ label, onPress, stop, small, disabled }: { label: string; onPress: () => void; stop?: boolean; small?: boolean; disabled?: boolean }) {
  const t = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.mic, small && styles.micSmall, { backgroundColor: stop ? t.stateFailed : t.accentFill, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }]}>
    <Icon name={stop ? 'stop' : 'mic'} color={stop ? t.surface : t.onAccent} size={small ? 22 : 26} />
  </Pressable>;
}

const BARS = [40, 75, 55, 95, 60, 85, 45, 70, 100, 50, 80, 35, 65, 90, 45, 70];
/** How loud it is right now, so the person can see the phone hears them. Still when motion is reduced. */
function Level({ onLevel }: { onLevel: Review['onLevel'] }) {
  const t = useTheme();
  const [level, setLevel] = useState(0);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => { if (live && !reduced) onLevel.current = setLevel; });
    return () => { live = false; onLevel.current = () => {}; };
  }, [onLevel]);
  return <View style={styles.level} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {BARS.map((bar, i) => <View key={i} style={{ width: 3, borderRadius: 2, backgroundColor: t.stateFailed, height: 4 + bar * 0.2 * level }} />)}
  </View>;
}

const PROBLEMS: Partial<Record<SpeechProblem, string>> = {
  network: 'Couldn’t reach the speech service', microphone: 'The microphone stopped',
};

function Message({ title, children }: { title: string; children: string }) {
  const t = useTheme();
  return <View style={styles.message} accessibilityRole="alert" accessibilityLiveRegion="polite">
    <Icon name="micoff" color={t.handoffNeedsYou} />
    <View style={styles.grow}>
      <Text style={[styles.messageText, { color: t.textPrimary, fontWeight: '600' }]}>{title}</Text>
      <Text style={[styles.messageText, { color: t.textPrimary }]}>{children}</Text>
    </View>
  </View>;
}

/** The talk bar under the canvas. */
export function ReviewDock({ review, option }: { review: Review; option: ReviewOption }) {
  const t = useTheme();
  const { dock, heard, ready, stopping, busy, voice } = review;
  const { view, draft, picking } = dock;
  const field = useRef<TextInput>(null);
  const place = draft.target ? `${draft.target.name}, in ${option.item.id}` : `${option.item.id} · ${option.item.name}`;
  const bold = { color: t.textPrimary, fontWeight: '600' } as const;
  const target = (extra?: ReactNode) => <View style={styles.target}>
    <Text numberOfLines={1} style={[styles.targetText, { color: t.textSecondary }]}>Note on <Text style={bold}>{
      picking && !draft.target && view === 'idle' ? 'the element you tap' : place}</Text></Text>
    {extra}
  </View>;

  let body: ReactNode;
  if (view === 'listen') body = <>
    <View style={styles.target}>
      <View style={[styles.dot, { backgroundColor: ready ? t.stateFailed : t.textMuted }]} />
      <Text numberOfLines={1} style={[styles.targetText, { color: t.textSecondary }]}><Text style={bold}>{stopping ? 'Finishing' : ready ? 'Listening' : 'Starting…'}</Text> · {place}</Text>
    </View>
    {/* Not a live region: a screen reader reading the words aloud would be heard as speech. */}
    <Text style={[styles.live, { color: t.textPrimary }]}>{heard.sure}{heard.sure && heard.guess ? ' ' : ''}
      <Text style={{ color: t.textMuted }}>{heard.guess || (ready && !heard.sure ? 'Go ahead, I’m listening…' : '')}</Text></Text>
    <View style={styles.row}>
      <Level onLevel={review.onLevel} />
      <Link label="Cancel" onPress={review.cancel} />
      <Mic stop label="Stop and check the text" disabled={stopping || !ready} onPress={review.stop} />
    </View>
  </>;
  else if (view === 'edit') body = <>
    {target()}
    <TextInput ref={field} key={dock.typing ? 'type' : 'check'} autoFocus={dock.typing} multiline accessibilityLabel="Note" placeholder="Type a note…"
      placeholderTextColor={t.textMuted} value={draft.text} onChangeText={review.write} editable={!busy} textAlignVertical="top"
      style={[styles.field, styles.editor, { color: t.textPrimary, borderColor: t.hairline, backgroundColor: t.plane }]} />
    <View style={[styles.row, { marginTop: 10 }]}>
      {voice ? <Mic small label="Say more" disabled={busy} onPress={() => void review.talk()} /> : null}
      <Button quiet label="Discard" disabled={busy} onPress={review.discard} />
      <Button label="Save note" disabled={busy} onPress={() => { if (draft.text.trim()) void review.save(); else field.current?.focus(); }} />
    </View>
  </>;
  else if (view === 'silent') body = <>
    <Message title={(dock.problem && PROBLEMS[dock.problem]) ?? 'Didn’t catch that'}>No note was saved.</Message>
    <View style={styles.row}>
      <Button quiet label="Type instead" onPress={review.type} />
      <Button icon="mic" label="Try again" onPress={() => void review.talk()} />
    </View>
  </>;
  else if (view === 'denied') body = <>
    <Message title="The microphone is off for Wayfinder">You can still type. To talk, turn it on in your phone’s settings.</Message>
    <View style={styles.row}>
      <Button quiet label="Open settings" onPress={() => void Linking.openSettings().catch(() => review.say('Couldn’t open your phone’s settings.'))} />
      <Button icon="keyboard" label="Type a note" onPress={review.type} />
    </View>
  </>;
  else body = <>
    {target(picking ? <Link label="Whole option" onPress={review.whole} /> : <Link label="Pick an element" onPress={review.pick} />)}
    <View style={[styles.row, { marginTop: 6 }]}>
      <Pressable accessibilityRole="button" onPress={review.type}
        style={[styles.field, styles.grow, { borderColor: t.hairline, backgroundColor: t.plane }]}>
        <Text style={{ color: t.textMuted, fontSize: 15, lineHeight: 21 }}>Type a note…</Text>
      </Pressable>
      {voice ? <Mic label="Talk" onPress={() => void review.talk()} /> : null}
    </View>
  </>;
  return <View style={[styles.dock, { backgroundColor: t.surface, borderColor: t.hairline }]}>{body}</View>;
}

/** Shown once, before the phone asks for the microphone. */
export function VoiceSheet({ review }: { review: Review }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const fact = (icon: IconName, text: string) => <View style={styles.fact}>
    <Icon name={icon} color={t.textMuted} />
    <Text style={[styles.grow, { color: t.textPrimary, fontSize: 14, lineHeight: 21 }]}>{text}</Text>
  </View>;
  return <Modal visible={review.asking} transparent animationType="slide" onRequestClose={review.notNow}>
    <View style={styles.scrim}>
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: t.surface, paddingBottom: insets.bottom + 24 }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: t.textPrimary }]}>Leave notes by voice</Text>
        <Text style={{ color: t.textSecondary, fontSize: 14, lineHeight: 20 }}>Your words turn into text as you talk. You check the text before it is saved.</Text>
        <View style={styles.facts}>
          {fact('shield', 'Wayfinder keeps no audio, only the text.')}
          {fact('alert', 'Your phone does the listening. On Android, speech may go to Google unless an offline model is installed.')}
        </View>
        <View style={styles.row}>
          <Button quiet label="Type instead" onPress={review.type} />
          <Button label="Continue" onPress={review.allow} />
        </View>
      </View>
    </View>
  </Modal>;
}

export function ReviewToast({ review }: { review: Review }) {
  const t = useTheme();
  if (!review.toast) return null;
  return <View pointerEvents="none" style={styles.toastWrap}>
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.toast, { backgroundColor: t.textPrimary }]}>
      <Text style={{ color: t.plane, fontSize: 14, fontWeight: '500', textAlign: 'center' }}>{review.toast.text}</Text>
    </View>
  </View>;
}

/** How many notes, on Review and on each option. */
export function Badge({ count }: { count: number }) {
  const t = useTheme();
  return <View style={[styles.badge, { backgroundColor: t.accentFill }]}>
    <Text style={{ color: t.onAccent, fontSize: 11, fontWeight: '700' }}>{count}</Text>
  </View>;
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dock: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, borderTopWidth: 1 },
  target: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 26 },
  targetText: { flex: 1, minWidth: 0, fontSize: 13 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  live: { fontSize: 18, lineHeight: 26, minHeight: 78, paddingVertical: 6 },
  level: { flex: 1, height: 24, flexDirection: 'row', alignItems: 'center', gap: 3, overflow: 'hidden' },
  link: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  mic: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  micSmall: { width: 48, height: 48, borderRadius: 24 },
  field: { minHeight: 48, paddingVertical: 13, paddingHorizontal: 14, borderWidth: 1, borderRadius: 14, justifyContent: 'center' },
  editor: { minHeight: 90, maxHeight: 150, fontSize: 15, lineHeight: 21 },
  button: { minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { flexShrink: 1, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  message: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 4, marginBottom: 12 },
  messageText: { fontSize: 14.5, lineHeight: 21 },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
  sheet: { padding: 20, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '600', marginBottom: 8 },
  facts: { gap: 12, marginTop: 14, marginBottom: 20 },
  fact: { flexDirection: 'row', gap: 12 },
  toastWrap: { position: 'absolute', top: 8, left: 16, right: 16, alignItems: 'center' },
  toast: { maxWidth: 360, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
});
