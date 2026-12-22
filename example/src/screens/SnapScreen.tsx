import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Button,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { type CellNode, cell, Flume, type FlumeRef } from 'react-native-flume';

type Card = { id: string; title: string; color: string; width: number; height: number };

const COUNT = 40;
const GAP = 12;
const COLORS = ['#0066ff', '#00856f', '#b3261e', '#7a4dff', '#8a5a00'];

const SHAPES = ['cards', 'pages'] as const;
const LISTS = ['worklet', 'react', 'flatlist'] as const;
const FORMS = ['interval', 'offsets', 'indices', 'rows', 'paging', 'none'] as const;
const ALIGNS = ['start', 'center', 'end'] as const;
const SIZES = ['same', 'mixed', 'tall'] as const;

// Every fourth tall card is longer than the list.
const lengthOf = (i: number, base: number, sizes: (typeof SIZES)[number]) => {
  if (sizes === 'mixed') return Math.round(base * (0.5 + (i % 4) * 0.15));
  return sizes === 'tall' && i % 4 === 1 ? Math.round(base * 1.8) : base;
};

const renderCard = (item: Card): CellNode => {
  'worklet';
  return cell.view(
    {
      width: item.width,
      height: item.height,
      borderRadius: 24,
      backgroundColor: item.color,
      justifyContent: 'center',
      alignItems: 'center',
    },
    [cell.text(item.title, { fontSize: 40, fontWeight: '700', color: '#ffffff' })],
  );
};

const ReactCard = ({ item }: { item: Card }) => (
  <View
    style={[styles.card, { width: item.width, height: item.height, backgroundColor: item.color }]}
  >
    <Text style={styles.title}>{item.title}</Text>
  </View>
);

const renderItem = ({ item }: { item: Card }) => <ReactCard item={item} />;

const next = <T,>(values: readonly T[], value: T): T =>
  values[(values.indexOf(value) + 1) % values.length] as T;

export default function SnapScreen() {
  const { width } = useWindowDimensions();
  const [box, setBox] = useState(0);
  const [shape, setShape] = useState<(typeof SHAPES)[number]>('cards');
  const [list, setList] = useState<(typeof LISTS)[number]>('worklet');
  const [form, setForm] = useState<(typeof FORMS)[number]>('interval');
  const [align, setAlign] = useState<(typeof ALIGNS)[number]>('start');
  const [oneStep, setOneStep] = useState(false);
  const [sizes, setSizes] = useState<(typeof SIZES)[number]>('same');
  const [inverted, setInverted] = useState(false);
  const [opensAt, setOpensAt] = useState(0);
  const [rest, setRest] = useState({ offset: 0, drags: 0, momentums: 0 });
  const flume = useRef<FlumeRef<Card>>(null);
  const flatList = useRef<FlatList<Card>>(null);

  const horizontal = shape === 'cards';
  const viewport = horizontal ? width : box;
  const base = horizontal ? Math.round(width * 0.8) : box;
  const gap = horizontal ? GAP : 0;
  const padding = horizontal ? (width - base) / 2 : 0;
  const cards = useMemo(
    () =>
      Array.from({ length: COUNT }, (_, i): Card => {
        const length = lengthOf(i, base, sizes);
        return {
          id: `c${i}`,
          title: `${i}`,
          color: COLORS[i % COLORS.length] ?? '#0066ff',
          width: horizontal ? length : width,
          height: horizontal ? 320 : length,
        };
      }),
    [base, horizontal, sizes, width],
  );

  // The offsets the list may rest at, and how far it is from the nearest one.
  const starts = useMemo(() => {
    let at = padding;
    return cards.map((card) => {
      const start = at;
      at += (horizontal ? card.width : card.height) + gap;
      return start;
    });
  }, [cards, gap, horizontal, padding]);
  const nearest = useMemo(() => {
    const shift = (length: number) =>
      align === 'start' ? 0 : (viewport - length) / (align === 'center' ? 2 : 1);
    const pointAt = (i: number) => {
      if (form === 'interval') return i * (base + gap) - shift(base + gap);
      if (form === 'offsets') return (starts[i] ?? 0) - padding;
      if (form === 'paging') return i * viewport;
      const card = cards[i];
      const start = i === 0 && align === 'start' ? 0 : (starts[i] ?? 0);
      return start - shift((horizontal ? card?.width : card?.height) ?? 0);
    };
    let best = { card: -1, off: Number.POSITIVE_INFINITY };
    for (let i = 0; i < cards.length; i += form === 'indices' ? 3 : 1) {
      const off = rest.offset - Math.max(0, pointAt(i));
      if (Math.abs(off) < Math.abs(best.off)) best = { card: i, off };
    }
    return best;
  }, [align, base, cards, form, gap, horizontal, padding, rest.offset, starts, viewport]);

  const count = useCallback(
    (key: 'drags' | 'momentums') => (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { x, y } = e.nativeEvent.contentOffset;
      setRest((r) => ({ ...r, offset: horizontal ? x : y, [key]: r[key] + 1 }));
    },
    [horizontal],
  );
  // Another list starts from its own top.
  const change = (apply: () => void) => () => {
    setRest({ offset: 0, drags: 0, momentums: 0 });
    apply();
  };
  const shared = {
    data: cards,
    horizontal,
    inverted,
    keyExtractor: (card: Card) => card.id,
    pagingEnabled: form === 'rows' || form === 'paging',
    snapToInterval: form === 'interval' ? base + gap : undefined,
    snapToOffsets: form === 'offsets' ? starts.map((start) => start - padding) : undefined,
    snapToAlignment: form === 'paging' ? undefined : align,
    disableIntervalMomentum: oneStep,
    decelerationRate: 'fast' as const,
    showsHorizontalScrollIndicator: false,
    onScrollEndDrag: count('drags'),
    onMomentumScrollEnd: count('momentums'),
    contentContainerStyle: (horizontal
      ? { gap, paddingHorizontal: padding, paddingVertical: 24 }
      : undefined) as StyleProp<ViewStyle>,
    style: styles.list,
  };
  const indices =
    form === 'indices' ? cards.map((_, i) => i).filter((i) => i % 3 === 0) : undefined;
  // A list keeps nothing of the one before it.
  const key = `${shape}${list}${form}${align}${sizes}${inverted}${opensAt}`;
  const jump = () =>
    list === 'flatlist'
      ? flatList.current?.scrollToOffset({ offset: (starts[20] ?? 0) - padding, animated: false })
      : flume.current?.scrollToIndex({ index: 20, animated: false });

  return (
    <View style={styles.screen}>
      <View style={styles.chips}>
        <Button
          title={`Shape: ${shape}`}
          onPress={change(() => setShape((v) => next(SHAPES, v)))}
        />
        <Button title={`List: ${list}`} onPress={change(() => setList((v) => next(LISTS, v)))} />
        <Button title={`Snap: ${form}`} onPress={change(() => setForm((v) => next(FORMS, v)))} />
        <Button
          title={`Align: ${align}`}
          onPress={change(() => setAlign((v) => next(ALIGNS, v)))}
        />
        <Button
          title={`One step: ${oneStep ? 'on' : 'off'}`}
          onPress={() => setOneStep((v) => !v)}
        />
        <Button title={`Sizes: ${sizes}`} onPress={change(() => setSizes((v) => next(SIZES, v)))} />
        <Button title={inverted ? 'Upright' : 'Inverted'} onPress={() => setInverted((v) => !v)} />
        <Button title="Card 20" onPress={jump} />
        <Button
          title={`Opens at: ${opensAt}`}
          onPress={change(() => setOpensAt((v) => (v === 0 ? 5 : 0)))}
        />
      </View>
      <Text style={styles.status} testID="snap-status">
        offset {rest.offset.toFixed(1)} card {nearest.card} off {nearest.off.toFixed(1)} drags{' '}
        {rest.drags} momentums {rest.momentums}
      </Text>
      <View style={styles.list} onLayout={(e) => setBox(e.nativeEvent.layout.height)}>
        {box === 0 ? null : list === 'flatlist' ? (
          <FlatList key={key} ref={flatList} {...shared} renderItem={renderItem} />
        ) : (
          <Flume
            key={key}
            ref={flume}
            {...shared}
            snapToIndices={indices}
            initialScrollIndex={opensAt}
            {...(list === 'react' ? { renderItem } : { renderCell: renderCard })}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    padding: 8,
  },
  status: { padding: 8, fontVariant: ['tabular-nums'] },
  list: { flex: 1 },
  card: { borderRadius: 24, justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: 40, fontWeight: '700', color: '#ffffff' },
});
