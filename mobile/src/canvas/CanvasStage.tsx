import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Alert, PanResponder, Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from '../maps/components';
import { allowedCanvasNavigation } from './host';
import { feedbackText, markScript, readNotes, stageMessage, type Note, type Target } from './feedback';

type Props = {
  html: string;
  frame: RefObject<WebView | null>;
  feedbackKey: string;
  feedbackTitle?: string;
  full?: boolean;
  onError?: () => void;
  onPost?: (notes: Note[]) => Promise<void>;
};

export function CanvasStage(props: Props) {
  return <Stage key={props.feedbackKey} {...props} />;
}

function Stage({ html, frame, feedbackKey, feedbackTitle = 'Canvas feedback', full, onError, onPost }: Props) {
  const t = useTheme();
  const source = useMemo(() => ({ html }), [html]);
  const key = 'canvas-feedback:v1:' + feedbackKey;
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [select, setSelect] = useState(false);
  const [list, setList] = useState(false);
  const [chain, setChain] = useState<Target[]>([]);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState('');
  const [scale, setScale] = useState(1);
  const [loaded, setLoaded] = useState(0);
  const current = chain[index];
  const selecting = select && !full;
  const message = feedbackText(feedbackTitle, notes ?? []);

  useEffect(() => {
    let live = true;
    void AsyncStorage.getItem(key).then(readNotes).then(items => {
      if (live) setNotes(items);
    }).catch(() => { if (live) Alert.alert('Could not load saved feedback'); });
    return () => { live = false; };
  }, [key]);

  useEffect(() => {
    frame.current?.injectJavaScript(markScript(selecting, notes ?? [], current));
  }, [frame, selecting, notes, current, loaded]);

  async function persist(items: Note[]) {
    setBusy(true);
    try {
      await AsyncStorage.setItem(key, JSON.stringify(items));
      setNotes(items);
      setDraft('');
      setChain([]);
      setIndex(0);
    } catch { Alert.alert('Could not save feedback'); }
    finally { setBusy(false); }
  }

  async function send(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    try {
      await action();
      if (success) Alert.alert(success);
    } catch { Alert.alert('Could not send feedback'); }
    finally { setBusy(false); }
  }

  const distance = useRef(0);
  const zoom = useMemo(() => (factor: number) => {
    frame.current?.injectJavaScript(`window.canvasZoom?.(${factor});true;`);
  }, [frame]);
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
      if (distance.current && next) zoom(next / distance.current);
      distance.current = next;
    },
  }), [zoom]);

  const button = (text: string, press: () => void, disabled = false, label = text) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={press}
      style={{ paddingHorizontal: 9, minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ color: t.textPrimary, fontSize: 15 }}>{text}</Text>
    </Pressable>;

  return <View style={{ flex: 1 }}>
    <View style={{ flex: 1 }} {...pinch.panHandlers}>
      <WebView ref={frame} source={source} originWhitelist={['*']}
        javaScriptEnabled domStorageEnabled={false} sharedCookiesEnabled={false} thirdPartyCookiesEnabled={false}
        allowFileAccess={false} allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
        javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows onOpenWindow={() => {}}
        onShouldStartLoadWithRequest={request => allowedCanvasNavigation(request.url)}
        onError={() => onError?.()} onLoad={() => setLoaded(n => n + 1)}
        onMessage={event => {
          const result = stageMessage(event.nativeEvent.data);
          if (result?.kind === 'zoom') setScale(result.scale);
          if (result?.kind === 'hit' && selecting && !busy && !list && !draft) {
            setChain(result.items);
            setIndex(0);
          }
        }}
        style={{ flex: 1, backgroundColor: t.plane }} />
    </View>
    {!full && <View style={{ backgroundColor: t.surface, maxHeight: '50%' }}>
      <View><ScrollView horizontal keyboardShouldPersistTaps="handled">
        {button(select ? 'Interact' : 'Select', () => { setSelect(!select); setList(false); }, !!draft)}
        {button('Notes (' + (notes?.length ?? 0) + ')', () => setList(!list), !!draft)}
        {button('−', () => zoom(0.8), false, 'Zoom out')}
        {button(Math.round(scale * 100) + '%', () => zoom(0), false, 'Fit to screen')}
        {button('+', () => zoom(1.25), false, 'Zoom in')}
      </ScrollView></View>
      {list ? <ScrollView keyboardShouldPersistTaps="handled">
        {!notes?.length ? <Text style={{ padding: 10, color: t.textMuted }}>Select an element to add feedback.</Text> : <>
          <View style={{ flexDirection: 'row' }}>
            {button('Copy', () => void send(() => Clipboard.setStringAsync(message), 'Feedback copied'), busy)}
            {button('Share', () => void send(() => Share.share({ message })), busy)}
            {onPost && button('Post', () => Alert.alert('Post feedback to GitHub?', message, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Post', onPress: () => void send(() => onPost(notes), 'Feedback posted') },
            ]), busy)}
          </View>
          {notes.map((note, i) => <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable style={{ flex: 1, padding: 10 }} onPress={() => {
              setSelect(true); setList(false); setChain([note]); setIndex(0);
            }}>
              <Text style={{ color: t.textMuted }}>{note.name}</Text>
              <Text style={{ color: t.textPrimary }}>{note.text}</Text>
            </Pressable>
            {button('Delete', () => Alert.alert('Delete note?', note.text, [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => void persist(notes.filter((_, j) => j !== i)) },
            ]), busy)}
          </View>)}
        </>}
      </ScrollView> : selecting && <View style={{ paddingHorizontal: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ flex: 1, color: t.textPrimary }}>{current?.name ?? 'Tap an element'}</Text>
          {button('Parent', () => setIndex(index + 1), index + 1 >= chain.length)}
          {button('Child', () => setIndex(index - 1), index === 0)}
        </View>
        {current && <View style={{ flexDirection: 'row' }}>
          <TextInput accessibilityLabel="Feedback" value={draft} onChangeText={setDraft} maxLength={2000}
            editable={!busy} placeholder="Add a note" placeholderTextColor={t.textMuted} style={{ flex: 1, color: t.textPrimary }} />
          {button('Save', () => { if (notes) void persist([...notes, { ...current, text: draft.trim() }]); },
            busy || !notes || !draft.trim())}
        </View>}
      </View>}
    </View>}
  </View>;
}
