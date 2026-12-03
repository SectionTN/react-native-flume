import { useMemo, useRef, useState } from 'react';
import { Button, FlatList, type FlatListProps, Text, View, type ViewStyle } from 'react-native';
import { type CellNode, cell, Flume } from 'react-native-flume';

type Item = { id: string; n: number };
type Case = {
  name: string;
  tile: ViewStyle;
  uneven?: boolean;
  // No height: the text runs one to three lines, so a row's tiles differ until the row stretches them.
  auto?: boolean;
  // A footer with flex: 1 that a flexGrow content lets take the space the rows leave.
  footer?: boolean;
  // The footer keeps its own height.
  fixedFooter?: boolean;
  columnWrapperStyle?: ViewStyle;
  contentContainerStyle?: ViewStyle;
  columns?: number;
  count?: number;
  // A ListEmptyComponent with flex: 1, the usual way to center an empty state.
  empty?: boolean;
  // Where the list opens. FlatList takes the index, then scrolls with the same params once it has its layout.
  opening?: { index: number; viewPosition: number; viewOffset: number } | 'end';
  // ScrollView's contentOffset in dp, which FlatList passes on, with the estimate that lands Flume on the same row.
  contentOffset?: number;
  estimate?: number;
};

const FIRST: Case = { name: 'flex 1', tile: { flex: 1 } };

const CASES: Case[] = [
  FIRST,
  { name: 'flex 1, margin 4', tile: { flex: 1, margin: 4 } },
  { name: "width '33%'", tile: { width: '33%' } },
  { name: "flex 1, maxWidth '33%'", tile: { flex: 1, maxWidth: '33%' } },
  { name: 'width 100', tile: { width: 100 } },
  { name: 'aspectRatio 1', tile: { aspectRatio: 1 } },
  { name: 'wrapper gap 8', tile: { flex: 1 }, columnWrapperStyle: { gap: 8 } },
  { name: 'wrapper padding 16', tile: { flex: 1 }, columnWrapperStyle: { paddingHorizontal: 16 } },
  {
    name: 'wrapper space-between',
    tile: { width: 100 },
    columnWrapperStyle: { justifyContent: 'space-between' },
  },
  {
    name: 'content padding 8, gap 8',
    tile: { flex: 1 },
    contentContainerStyle: { padding: 8, gap: 8 },
  },
  { name: 'uneven heights', tile: { flex: 1 }, uneven: true },
  { name: 'auto heights', tile: { flex: 1 }, auto: true },
  {
    name: "content '5%', background",
    tile: { flex: 1 },
    contentContainerStyle: { padding: '5%', backgroundColor: '#fff59d' },
  },
  {
    name: 'flexGrow, center',
    tile: { flex: 1 },
    contentContainerStyle: { flexGrow: 1, justifyContent: 'center' },
  },
  {
    name: 'flexGrow, end',
    tile: { flex: 1 },
    contentContainerStyle: { flexGrow: 1, justifyContent: 'flex-end' },
  },
  {
    name: 'flexGrow, end, long column',
    tile: {},
    columns: 1,
    count: 40,
    contentContainerStyle: { flexGrow: 1, justifyContent: 'flex-end' },
  },
  {
    name: 'flexGrow, growing footer',
    tile: { flex: 1 },
    contentContainerStyle: { flexGrow: 1 },
    footer: true,
  },
  {
    name: 'flexGrow, empty and growing footer',
    tile: { flex: 1 },
    count: 0,
    contentContainerStyle: { flexGrow: 1 },
    footer: true,
    empty: true,
  },
  {
    name: 'flexGrow, gap, empty and growing footer',
    tile: { flex: 1 },
    count: 0,
    contentContainerStyle: { flexGrow: 1, gap: 24 },
    footer: true,
    empty: true,
  },
  {
    name: 'flexGrow, gap, empty and footer',
    tile: { flex: 1 },
    count: 0,
    contentContainerStyle: { flexGrow: 1, gap: 24 },
    footer: true,
    fixedFooter: true,
    empty: true,
  },
  {
    name: 'opens at 50, centered, offset 20',
    tile: {},
    columns: 1,
    count: 100,
    uneven: true,
    opening: { index: 50, viewPosition: 0.5, viewOffset: 20 },
  },
  {
    name: 'opens at the end, footer, padding 24',
    tile: {},
    columns: 1,
    count: 100,
    uneven: true,
    footer: true,
    fixedFooter: true,
    contentContainerStyle: { paddingBottom: 24 },
    opening: 'end',
  },
  {
    name: 'contentOffset 1200, estimate 60',
    tile: {},
    columns: 1,
    count: 100,
    contentOffset: 1200,
    estimate: 60,
  },
];

const IMPLS = ['FlatList', 'Flume React', 'Flume worklet'] as const;
type Impl = (typeof IMPLS)[number];

const COLORS = ['#ef9a9a', '#90caf9', '#a5d6a7'];
const DATA: Item[] = Array.from({ length: 100 }, (_, n) => ({ id: `i${n}`, n }));

// The tile's own height: aspectRatio or its text decides it in those cases, the row's index otherwise.
function tileStyle(c: Case, n: number): ViewStyle {
  const height =
    c.tile.aspectRatio !== undefined || c.auto ? undefined : c.uneven ? 40 + (n % 3) * 20 : 60;
  return {
    ...c.tile,
    ...(height === undefined ? {} : { height }),
    backgroundColor: COLORS[n % 3],
    justifyContent: 'center',
    alignItems: 'center',
  };
}

const Divider = () => <View style={{ height: 4, backgroundColor: '#333333' }} />;

const Empty = () => (
  <View
    testID="empty"
    accessible
    accessibilityLabel="empty"
    style={{ flex: 1, minHeight: 50, backgroundColor: '#fff59d', justifyContent: 'center' }}
  >
    <Text style={{ textAlign: 'center' }}>empty</Text>
  </View>
);

const Footer = () => (
  <View
    testID="footer"
    accessible
    accessibilityLabel="footer"
    style={{ flex: 1, minHeight: 20, backgroundColor: '#ce93d8' }}
  />
);

// The shown rows' exact layout with their separators, so FlatList lands where the heights put a row, not where an average does.
function unevenLayout(
  data: ArrayLike<Item> | null | undefined,
  index: number,
  separatorPx: number,
) {
  const length = (i: number) => 40 + ((data?.[i]?.n ?? 0) % 3) * 20;
  let offset = 0;
  for (let i = 0; i < index; i++) offset += length(i) + separatorPx;
  return { length: length(index), offset, index };
}

type Opening = NonNullable<Case['opening']>;

// FlatList opens at the index or the end, then scrolls with the same params once, after its own index scroll on the first content size change.
function OpenedFlatList(props: FlatListProps<Item> & { opening: Opening }) {
  const { opening, ...rest } = props;
  const ref = useRef<FlatList<Item>>(null);
  const placed = useRef(false);
  const size = useRef({ content: 0, viewport: 0 });
  // An empty list waits for its rows. FlatList's scrollToEnd leaves out the bottom padding, so the end comes from the content height.
  const place = () => {
    const { content, viewport } = size.current;
    if (placed.current || !rest.data?.length || content === 0 || viewport === 0) return;
    placed.current = true;
    if (opening === 'end') {
      ref.current?.scrollToOffset({ offset: Math.max(0, content - viewport), animated: false });
    } else {
      ref.current?.scrollToIndex({ ...opening, animated: false });
    }
  };
  return (
    <FlatList
      ref={ref}
      {...rest}
      initialScrollIndex={opening === 'end' ? undefined : opening.index}
      getItemLayout={(data, index) =>
        unevenLayout(data, index, rest.ItemSeparatorComponent ? 4 : 0)
      }
      onLayout={(e) => {
        size.current.viewport = e.nativeEvent.layout.height;
        place();
      }}
      onContentSizeChange={(_, height) => {
        size.current.content = height;
        place();
      }}
    />
  );
}

function label(c: Case, n: number): string {
  return c.auto ? [String(n), ...Array<string>(n % 3).fill('more')].join('\n') : String(n);
}

// The same data and props through FlatList and both Flume row kinds, one at a time at the same place.
export default function CompareScreen() {
  const [index, setIndex] = useState(0);
  const [impl, setImpl] = useState<Impl>('FlatList');
  const [separated, setSeparated] = useState(false);
  // Removing tile 2 re-forms the rows, so a grid row loses its tallest tile in the uneven case.
  const [removed, setRemoved] = useState(false);
  // Emptying the data and filling it again must not run the opening a second time.
  const [cleared, setCleared] = useState(false);
  const [moved, setMoved] = useState(false);
  const c = CASES[index] ?? FIRST;
  const opening = c.opening;
  const renderItem = ({ item }: { item: Item }) => (
    <View
      testID={`tile-${item.n}`}
      accessible
      accessibilityLabel={`tile-${item.n}`}
      style={tileStyle(c, item.n)}
    >
      <Text>{label(c, item.n)}</Text>
    </View>
  );
  const styles = useMemo(() => DATA.map((item) => tileStyle(c, item.n)), [c]);
  const labels = useMemo(() => DATA.map((item) => label(c, item.n)), [c]);
  const renderCell = useMemo(
    () =>
      (item: Item): CellNode => {
        'worklet';
        return {
          type: 'view',
          testID: `tile-${item.n}`,
          accessible: true,
          accessibilityLabel: `tile-${item.n}`,
          style: styles[item.n] as CellNode['style'],
          children: [cell.text(labels[item.n] ?? '')],
        };
      },
    [styles, labels],
  );
  const renderSeparatorCell = () => {
    'worklet';
    return cell.view({ height: 4, backgroundColor: '#333333' });
  };
  const shared = {
    data: cleared ? [] : DATA.slice(0, c.count ?? 10).filter((item) => !removed || item.n !== 2),
    numColumns: c.columns ?? 3,
    keyExtractor: (item: Item) => item.id,
    contentContainerStyle: c.contentContainerStyle,
    contentOffset:
      c.contentOffset === undefined ? undefined : { x: 0, y: moved ? 600 : c.contentOffset },
    columnWrapperStyle: c.columnWrapperStyle,
    ListFooterComponent: c.footer ? Footer : undefined,
    ListFooterComponentStyle: c.footer && !c.fixedFooter ? { flex: 1 } : undefined,
    ListEmptyComponent: c.empty ? Empty : undefined,
    ItemSeparatorComponent: separated ? Divider : undefined,
    style: { flex: 1 },
  };
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: 4 }}
      >
        <Button
          title="Prev"
          onPress={() => setIndex((i) => (i + CASES.length - 1) % CASES.length)}
        />
        <Button title="Next" onPress={() => setIndex((i) => (i + 1) % CASES.length)} />
        <Button
          title={impl}
          onPress={() => setImpl((v) => IMPLS[(IMPLS.indexOf(v) + 1) % IMPLS.length] ?? 'FlatList')}
        />
        <Button
          title={separated ? 'Separators on' : 'Separators off'}
          onPress={() => setSeparated((s) => !s)}
        />
        <Button title={removed ? 'Restore 2' : 'Remove 2'} onPress={() => setRemoved((r) => !r)} />
        <Button title={cleared ? 'Refill' : 'Clear'} onPress={() => setCleared((v) => !v)} />
        {c.contentOffset !== undefined && (
          <Button
            title={moved ? 'Move to 1200' : 'Move to 600'}
            onPress={() => setMoved((v) => !v)}
          />
        )}
      </View>
      <Text testID="compare-case" style={{ textAlign: 'center', paddingBottom: 4 }}>
        {`${index + 1}/${CASES.length} ${c.name}`}
      </Text>
      {impl === 'FlatList' ? (
        opening === undefined ? (
          <FlatList key={`flat-${index}`} {...shared} renderItem={renderItem} />
        ) : (
          <OpenedFlatList
            key={`flat-${index}`}
            {...shared}
            opening={opening}
            renderItem={renderItem}
          />
        )
      ) : impl === 'Flume React' ? (
        <Flume
          key={`react-${index}`}
          {...shared}
          initialScrollIndex={opening === 'end' ? undefined : opening}
          initialScrollAtEnd={opening === 'end'}
          estimatedItemSize={c.estimate}
          renderItem={renderItem}
        />
      ) : (
        <Flume
          key={`worklet-${index}`}
          {...shared}
          initialScrollIndex={opening === 'end' ? undefined : opening}
          initialScrollAtEnd={opening === 'end'}
          estimatedItemSize={c.estimate}
          renderCell={renderCell}
          renderSeparatorCell={separated ? renderSeparatorCell : null}
        />
      )}
    </View>
  );
}
