import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Animated, Image, Modal, PanResponder, Pressable, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../auth/Icon';
import { useBrowse } from './BrowseProvider';
import { openExternal, styles, useTheme } from './components';
import type { MobileGithub } from './github';
import { saveTicketImage } from './ticketImageFiles';
import { imagePage, TicketImages } from './ticketImages';
import type { TicketImage as Picture } from './ticketText';
import { fit, FITTED, limit, zoomAt } from './zoom';
import type { Point, Size, Zoom } from './zoom';

const loaders = new WeakMap<MobileGithub, TicketImages>();
function useLoader(): TicketImages {
  const { api, session } = useBrowse();
  let loader = loaders.get(api);
  if (!loader) {
    loader = new TicketImages(api, (url) => saveTicketImage(session.login, url));
    loaders.set(api, loader);
  }
  return loader;
}

export type ImageSource = {
  /** The API path of the issue or comment the image is in; GitHub signs its images there. */
  page: string;
  /** The same issue or comment on github.com. */
  url: string;
};

/** A screenshot in the text: cropped to a set height, enlarged on tap. `small` is the version inside a table cell. */
export function TicketImage({ image, total, source, small = false }: { image: Picture; total: number; source: ImageSource; small?: boolean }) {
  const t = useTheme();
  const loader = useLoader();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState<Size | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let active = true;
    loader.load(source.page, image.src, attempt > 0).then(
      (saved) => {
        if (active) setUri(saved);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [loader, source.page, image.src, attempt]);

  const caption = image.alt || 'Image';
  const github = () => void openExternal(imagePage(image.src, source.url));
  const fail = () => {
    setOpen(false);
    setUri(null);
    setFailed(true);
  };
  const crop = small ? 120 : 260;

  if (failed && !uri)
    return (
      <View
        style={{
          marginVertical: small ? 0 : 12,
          padding: small ? 8 : 16,
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: t.textMuted,
          borderRadius: 12,
          backgroundColor: t.surface,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="image" color={t.textPrimary} size={18} />
          <Text accessibilityRole="alert" style={{ flex: 1, color: t.textPrimary, fontSize: 14, fontWeight: '600' }}>
            Can’t load this image
          </Text>
        </View>
        <Text style={{ color: t.textMuted, fontSize: 12, lineHeight: 17, marginTop: 4 }}>{caption}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 }}>
          <Link
            label="Try again"
            spoken={`Try again: ${caption}`}
            onPress={() => {
              setFailed(false);
              setAttempt(attempt + 1);
            }}
          />
          <Link label="Open on GitHub" spoken={`Open on GitHub: ${caption}`} onPress={github} />
        </View>
      </View>
    );
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={uri ? `Enlarge: ${caption}` : `Loading image: ${caption}`}
        accessibilityState={{ disabled: !size, busy: !size }}
        disabled={!size}
        onPress={() => setOpen(true)}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{
          marginVertical: small ? 0 : 12,
          borderWidth: 1,
          borderColor: t.hairline,
          borderRadius: small ? 8 : 12,
          overflow: 'hidden',
          backgroundColor: t.surface,
        }}
      >
        {uri ? (
          <Image
            source={{ uri }}
            accessible={false}
            resizeMode="cover"
            resizeMethod="resize"
            onLoad={({ nativeEvent }) => {
              const { width: w, height: h } = nativeEvent.source;
              if (w > 0 && h > 0) setSize({ width: w, height: h });
              else fail();
            }}
            onError={fail}
            // A wide, short picture shows whole instead of losing its sides to the crop.
            style={{ width: '100%', height: size && width ? Math.min(crop, (width * size.height) / size.width) : crop }}
          />
        ) : (
          <View style={{ height: crop, justifyContent: 'center', backgroundColor: t.wash }}>
            <ActivityIndicator color={t.textMuted} />
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: small ? 8 : 12, paddingVertical: small ? 6 : 10 }}>
          <Text numberOfLines={small ? 1 : 3} style={{ flex: 1, color: t.textSecondary, fontSize: small ? 12 : 13, lineHeight: small ? 16 : 18 }}>
            {caption}
          </Text>
          <Icon name="expand" color={t.textSecondary} size={14} />
        </View>
      </Pressable>
      {open && uri && size ? (
        <Viewer uri={uri} size={size} caption={caption} count={`${image.index + 1} of ${total}`} onClose={() => setOpen(false)} onError={fail} onGithub={github} />
      ) : null}
    </>
  );
}

function Link({ label, spoken, onPress }: { label: string; spoken: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} onPress={onPress} style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: t.accentText, fontSize: 14, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  );
}

/** The whole picture, on black in both themes. Android's back button closes it. */
function Viewer({ uri, size, caption, count, onClose, onError, onGithub }: { uri: string; size: Size; caption: string; count: string; onClose: () => void; onError: () => void; onGithub: () => void }) {
  const button = (label: string, onPress: () => void, icon: ReactNode) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.iconTouch}>
      {icon}
    </Pressable>
  );
  return (
    <Modal
      visible
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
    >
      <StatusBar style="light" />
      <SafeAreaProvider>
        <SafeAreaView accessibilityViewIsModal style={{ flex: 1, backgroundColor: '#0b0b0b' }}>
          <View style={{ minHeight: 52, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center' }}>
            {button('Close', onClose, <Icon name="close" color="#fff" />)}
            <Text style={{ flex: 1, color: '#fff', fontSize: 14, fontWeight: '600', textAlign: 'center' }}>{count}</Text>
            {button('Open on GitHub', onGithub, <Icon name="external" color="#fff" />)}
          </View>
          <ZoomImage uri={uri} size={size} label={caption} onError={onError} />
          <Text style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 26, color: '#cfcec8', fontSize: 13, textAlign: 'center' }} numberOfLines={4}>
            {caption}
          </Text>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

/** Pinch, drag and double tap. */
function ZoomImage({ uri, size, label, onError }: { uri: string; size: Size; label: string; onError: () => void }) {
  const pane = useRef<View>(null);
  const [box, setBox] = useState<Size | null>(null);
  const picture = box ? fit(size, box) : null;
  const measured = useRef({ box, picture, centre: { x: 0, y: 0 } });
  measured.current = { ...measured.current, box, picture };
  const [moving] = useState(() => ({ scale: new Animated.Value(1), at: new Animated.ValueXY() }));
  const zoom = useRef(FITTED);

  const control = useMemo(() => {
    const show = (next: Zoom) => {
      const { box: room, picture: whole } = measured.current;
      if (!room || !whole) return;
      zoom.current = limit(next, whole, room);
      moving.scale.setValue(zoom.current.scale);
      moving.at.setValue(zoom.current);
    };
    const toggle = (at: Point) => show(zoom.current.scale > 1 ? FITTED : zoomAt(zoom.current, 2.5, at));
    let from: { zoom: Zoom; at: Point; apart: number; touches: number } | null = null;
    let began = { time: 0, at: { x: 0, y: 0 }, tap: true };
    let lastTap = { time: 0, at: { x: 0, y: 0 } };
    const read = (touches: readonly { pageX: number; pageY: number }[]) => {
      const [a, b = a] = touches;
      if (!a || !b) return null;
      const { centre } = measured.current;
      return {
        at: { x: (a.pageX + b.pageX) / 2 - centre.x, y: (a.pageY + b.pageY) / 2 - centre.y },
        apart: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY),
        touches: Math.min(2, touches.length),
      };
    };
    const far = (a: Point, b: Point, distance: number) => Math.hypot(a.x - b.x, a.y - b.y) > distance;
    const responder = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: ({ nativeEvent }) => {
        const now = read(nativeEvent.touches);
        from = now && { ...now, zoom: zoom.current };
        began = { time: Date.now(), at: now?.at ?? { x: 0, y: 0 }, tap: now?.touches === 1 };
      },
      onPanResponderMove: ({ nativeEvent }) => {
        const now = read(nativeEvent.touches);
        if (!now) return;
        if (now.touches > 1 || far(now.at, began.at, 10)) began.tap = false;
        // A finger added or lifted starts a new movement from here, so the picture does not jump.
        if (!from || from.touches !== now.touches) from = { ...now, zoom: zoom.current };
        else show(zoomAt(from.zoom, from.apart > 0 ? (from.zoom.scale * now.apart) / from.apart : from.zoom.scale, from.at, now.at));
      },
      onPanResponderRelease: () => {
        from = null;
        const time = Date.now();
        if (!began.tap || time - began.time > 250) return;
        if (time - lastTap.time < 350 && !far(began.at, lastTap.at, 40)) {
          toggle(began.at);
          lastTap = { time: 0, at: began.at };
        } else lastTap = { time, at: began.at };
      },
    });
    return { toggle, show, responder };
  }, [moving]);
  // Turning the phone changes how far the picture may move.
  useEffect(() => control.show(zoom.current), [control, box]);

  return (
    <View
      ref={pane}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      accessibilityActions={[{ name: 'zoom', label: 'Zoom in or out' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (nativeEvent.actionName === 'zoom') control.toggle({ x: 0, y: 0 });
      }}
      onLayout={({ nativeEvent: { layout } }) => {
        setBox({ width: layout.width, height: layout.height });
        pane.current?.measureInWindow((x, y, width, height) => {
          measured.current.centre = { x: x + width / 2, y: y + height / 2 };
        });
      }}
      style={{ flex: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
      {...control.responder.panHandlers}
    >
      {picture ? (
        <Animated.View style={{ position: 'absolute', transform: [{ translateX: moving.at.x }, { translateY: moving.at.y }, { scale: moving.scale }] }}>
          {/* Drawn at twice the size and halved, so Android decodes enough detail to zoom into. */}
          <Image
            source={{ uri }}
            resizeMode="contain"
            resizeMethod="resize"
            onError={onError}
            style={{
              width: picture.width * 2,
              height: picture.height * 2,
              marginHorizontal: -picture.width / 2,
              marginVertical: -picture.height / 2,
              transform: [{ scale: 0.5 }],
            }}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}
