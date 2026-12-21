import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../maps/components';
import { useDesktop } from './DesktopProvider';

/** The prototype's toast: one line about what just happened to a start, for a few seconds. */
export function DesktopToast() {
  const t = useTheme();
  const { toast, clearToast } = useDesktop();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(clearToast, 4000);
    return () => clearTimeout(timer);
  }, [toast, clearToast]);
  if (!toast) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 8 }]}>
      <View style={[styles.toast, { backgroundColor: t.textPrimary }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <Text style={{ color: t.plane, fontSize: 14, fontWeight: '500', textAlign: 'center' }}>{toast}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: { maxWidth: 360, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
});
