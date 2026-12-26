import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Animated, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from './components';
import { tableLayout } from './ticketText';
import type { Cell } from './ticketText';

/** A table in its own frame. A wide one scrolls sideways with the first column held, and fades where there is more. */
export function TicketTable({ head, rows, cell }: { head: Cell[] | null; rows: Cell[][]; cell: (cell: Cell, column: number, header: boolean) => ReactNode }) {
  const t = useTheme();
  const { width: screen, fontScale } = useWindowDimensions();
  const [frame, setFrame] = useState(screen - 34);
  const [more, setMore] = useState(true);
  const [x] = useState(() => new Animated.Value(0));
  const { widths, scrolls } = useMemo(() => tableLayout(head, rows, frame, fontScale), [head, rows, frame, fontScale]);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const fade = `fade${useId().replace(/\W/g, '')}`;
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
        useNativeDriver: true,
        listener: (event: { nativeEvent: { contentOffset: { x: number } } }) => setMore(event.nativeEvent.contentOffset.x + frame < total - 2),
      }),
    [x, frame, total],
  );
  const row = (cells: Cell[], index: number, header: boolean) => (
    <View
      key={header ? 'head' : index}
      style={{ flexDirection: 'row', borderBottomWidth: header || index < rows.length - 1 ? 1 : 0, borderBottomColor: t.gridline }}
    >
      {cells.map((content, column) => {
        const held = scrolls && column === 0;
        return (
          <Animated.View
            key={column}
            style={[
              { width: widths[column], backgroundColor: t.surface },
              held && { zIndex: 1, borderRightWidth: 1, borderRightColor: t.gridline, transform: [{ translateX: x }] },
            ]}
          >
            <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 6, backgroundColor: header ? t.wash : undefined }}>
              {cell(content, column, header)}
            </View>
          </Animated.View>
        );
      })}
    </View>
  );
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return (
    <View
      onLayout={(event) => setFrame(event.nativeEvent.layout.width - 2)}
      style={{ marginVertical: 12, borderWidth: 1, borderColor: t.hairline, borderRadius: 12, overflow: 'hidden', backgroundColor: t.surface }}
    >
      <Animated.ScrollView
        horizontal
        scrollEnabled={scrolls}
        // Past the edge the held column would come loose.
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        onScroll={onScroll}
        accessibilityLabel={`Table, ${count(rows.length, 'row')}, ${count(widths.length, 'column')}${scrolls ? ', scrolls sideways' : ''}`}
      >
        <View style={{ width: total }}>
          {head ? row(head, 0, true) : null}
          {rows.map((cells, index) => row(cells, index, false))}
        </View>
      </Animated.ScrollView>
      {scrolls && more ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 32 }}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={fade} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={t.surface} stopOpacity={0} />
                <Stop offset="1" stopColor={t.surface} stopOpacity={1} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${fade})`} />
          </Svg>
        </View>
      ) : null}
    </View>
  );
}
