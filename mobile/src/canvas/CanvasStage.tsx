import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { PanResponder, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useTheme } from '../maps/components';
import { allowedCanvasNavigation } from './host';
import { markScript, stageMessage, type Note, type Target } from './feedback';

type Props = {
  html: string;
  frame: RefObject<WebView | null>;
  /** Taps choose an element instead of reaching the prototype. */
  picking: boolean;
  notes: Note[];
  current: Target | null;
  onHit: (target: Target) => void;
  onScale: (scale: number) => void;
  onError: () => void;
};

/** Zooms the option by a factor, or fits it to the screen with 0. */
export const zoomStage = (frame: RefObject<WebView | null>, factor: number) =>
  frame.current?.injectJavaScript(`window.canvasZoom?.(${factor});true;`);

export function CanvasStage({ html, frame, picking, notes, current, onHit, onScale, onError }: Props) {
  const t = useTheme();
  const source = useMemo(() => ({ html }), [html]);
  const [loaded, setLoaded] = useState(0);
  const marks = markScript(picking, notes, current);

  useEffect(() => { frame.current?.injectJavaScript(marks); }, [frame, marks, loaded]);

  const distance = useRef(0);
  const pinch = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: e => e.nativeEvent.touches.length === 2,
    onMoveShouldSetPanResponderCapture: e => e.nativeEvent.touches.length === 2,
    onPanResponderGrant: e => {
      const [a, b] = e.nativeEvent.touches;
      distance.current = a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
    },
    onPanResponderMove: e => {
      const [a, b] = e.nativeEvent.touches;
      if (!a || !b) return;
      const next = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
      if (distance.current && next) zoomStage(frame, next / distance.current);
      distance.current = next;
    },
  }), [frame]);

  return <View style={{ flex: 1 }} {...pinch.panHandlers}>
    <WebView ref={frame} source={source} originWhitelist={['*']}
      javaScriptEnabled domStorageEnabled={false} sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false}
      allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
      javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows onOpenWindow={() => {}}
      onShouldStartLoadWithRequest={request => allowedCanvasNavigation(request.url)}
      onError={onError} onLoad={() => setLoaded(n => n + 1)}
      onMessage={event => {
        const result = stageMessage(event.nativeEvent.data);
        if (result?.kind === 'zoom') onScale(result.scale);
        if (result?.kind === 'hit' && picking && result.items[0]) onHit(result.items[0]);
      }}
      style={{ flex: 1, backgroundColor: t.plane }} />
  </View>;
}
