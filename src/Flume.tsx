import {
  type ComponentRef,
  type ComponentType,
  createElement,
  forwardRef,
  isValidElement,
  type ReactElement,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Dimensions,
  type LayoutChangeEvent,
  type StyleProp,
  View,
  type ViewStyle,
} from 'react-native';
import { createSerializable } from 'react-native-worklets';
import { cellKinds, itemComponentCell, type ResolvedCell, resolveCell } from './cells';
import { createScrollCommands } from './commands';
import { type DataState, diffData, itemOf, type NativeItems, typeOf } from './data';
import { isDev } from './dev';
import { FlumePart, FlumeSlot } from './FlumeSlot';
import { contentLength, type Fit, fitLengthOf } from './fit';
import { hostProps, missingProps, unneededProps } from './foreign';
import { sendImages } from './images';
import { useKeyboardEvent } from './keyboard';
import { itemAtOffset, type Lengths, meanLength, type RowShape, useLengths } from './lengths';
import { MAX_ROWS, measureFirst, sizeOf } from './measure';
import {
  FIRST_ROWS,
  openingOf,
  openingWindow,
  opensAtRow,
  rowsToFill,
  screenRows,
  stacksFromBottom,
} from './opening';
import { partComponent } from './parts';
import {
  ascendingIndices,
  borderOf,
  gapsOf,
  hasFlex,
  hasHeight,
  hasPercent,
  holdsRows,
  isMasonry,
  listPadding,
  listStyle,
  nativeProps,
  refreshOf,
  resolvePadding,
  settleProps,
} from './props';
import { layoutReader, rowsInView, type SentData, sentData } from './reading';
import { canRunRows, nativeRows } from './rows/NativeRows';
import { inScrollComponent } from './scroller';
import { createSeparatorLinks, type SeparatorOf } from './separators';
import {
  applySnapshot,
  fillsColumn,
  firstShown,
  gridCellWidth,
  PART_KIND,
  placesShown,
  prerender,
  type SlotEntry,
  SlotKind,
  type SlotLayout,
  type SlotTable,
  slotsInFlow,
} from './slots';
import { gridRowsOf, spansOf } from './spans';
import FlumeViewNativeComponent, {
  Commands,
  type NativeProps,
  type PressEvent,
  type SlotsEvent,
  type ViewabilityEvent,
} from './specs/FlumeViewNativeComponent';
import { logSetData, statsEnabled } from './stats';
import { expoApp, getHost } from './store';
import { withTag } from './tag';
import type {
  CellRendererProps,
  FlumeInternals,
  FlumeProps,
  FlumeRef,
  ListRef,
  PressInfo,
  ReactCell,
  RowScroll,
  ScrollResponder,
  ViewToken,
} from './types';
import { type Watcher, watchersOf } from './viewability';
import { useSameWorklet } from './worklets';

type NativeView = ComponentRef<typeof FlumeViewNativeComponent>;
let lastSpansToken = 0;

const UNPINNED = { index: -1, key: '' };

type RecentCommand = {
  send: (native: NativeView, id: number) => void;
  id: number;
  // Native ended it (a drag, a newer command), so data of the same frame no longer sends it again.
  ended: boolean;
  // For a row found by its place: true in the frame of the call, then whether new data moved the row.
  fresh: boolean;
  moved?: () => boolean;
};

// FlatList's rule for the list components: an element renders as given, a component through createElement.
// A given style wraps it in a View, as FlatList and FlashList do.
function componentElement(
  component: ComponentType<object> | ReactElement | null | undefined,
  style: StyleProp<ViewStyle> | null | undefined,
): ReactElement | null {
  if (component == null) return null;
  const element = isValidElement(component) ? component : createElement(component);
  return style == null ? element : createElement(View, { style }, element);
}

// A missing or NaN coordinate scrolls to 0, as ScrollView's scrollTo does.
function coordinate(value: number | undefined): number {
  return value === undefined || Number.isNaN(value) ? 0 : value;
}

const NO_OPENING = { kind: 'none' } as const;
const NO_ROWS: readonly number[] = [];

// How many rows fill the screen for new data, while native still shows what it did.
type Filling = { commit: unknown; native: SlotTable['native']; rows: number };

function FlumeInner<T>(given: FlumeProps<T>, ref: Ref<FlumeRef>): ReactElement {
  const props = settleProps(given);
  const {
    stableKeys = true,
    indexFree = false,
    nativeItem,
    nativePrefix,
    partOver,
    pressesById,
    onCellImage,
    onCellLayout,
    onCellTextLines,
    itemsAreTrees,
    separatorBreaks,
    giveLinks,
    hostRef,
    openingRows,
  } = given as FlumeInternals<T>;
  const {
    data,
    renderCell: givenCell,
    renderSeparatorCell: givenSeparatorCell,
    renderItem: givenRenderItem,
    reactCells,
    keyExtractor,
    getItemType,
    getFixedItemSize,
    extraData,
    horizontal = false,
    numColumns = 1,
    overrideItemLayout,
    stickyHeaderIndices,
    stickyListHeader,
    ListHeaderComponent,
    ListFooterComponent,
    ListEmptyComponent,
    ListHeaderComponentStyle,
    ListFooterComponentStyle,
    ListEmptyComponentStyle,
    ItemSeparatorComponent,
    ListItemComponent,
    CellRendererComponent,
    inverted,
    itemAnimations = true,
    onPress,
    onLongPress,
    onPressIn,
    onPressOut,
    style,
    onLayout,
    testID,
    accessibilityLabel,
    onScroll,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
    onScrollToTop,
    onLoad,
    onChangeStickyIndex,
    onStickyHeaderChange,
    onFirstVisibleItemChanged,
    onContentSizeChange,
    onEndReached,
    onStartReached,
    keyboardShouldPersistTaps,
  } = props;
  const renderCell = useSameWorklet(givenCell);
  const walls = isMasonry(props);
  const renderSeparatorCell = useSameWorklet(walls ? undefined : givenSeparatorCell);
  useKeyboardEvent('keyboardWillShow', props.onKeyboardWillShow);
  useKeyboardEvent('keyboardWillHide', props.onKeyboardWillHide);
  useKeyboardEvent('keyboardDidShow', props.onKeyboardDidShow);
  useKeyboardEvent('keyboardDidHide', props.onKeyboardDidHide);
  const refresh = refreshOf(props);
  const { onRefresh } = refresh;
  const host = getHost();
  // StrictMode calls a state initializer twice and drops one result, so the first store is reused.
  const firstStore = useRef<number | null>(null);
  const [storeId, setStoreId] = useState(() => {
    if (firstStore.current === null) firstStore.current = host.createStore();
    return firstStore.current;
  });
  const released = useRef(false);
  // What the app was last told. Without a handler it starts over, as native does.
  const pinned = useRef(UNPINNED);
  const watchesPinned = Boolean(onChangeStickyIndex || onStickyHeaderChange);
  useEffect(() => {
    if (!watchesPinned) pinned.current = UNPINNED;
  }, [watchesPinned]);
  // Null for a list that mounts without onLoad, which never calls one that comes later.
  const [mountedAt] = useState(() => (onLoad ? Date.now() : null));
  const prev = useRef<{ storeId: number; signature?: string; state?: DataState<T> }>({ storeId });
  const warned = useRef({ duplicates: false, messages: new Set<string>() });
  const nativeRef = useRef<NativeView>(null);
  // Native reports the end of each scroll command by its id, which settles the command's Promise.
  const [commands] = useState(createScrollCommands);
  // The last scroll command until the next frame, sent again after data committed meanwhile.
  const recent = useRef<RecentCommand | null>(null);
  const sendAgain = useCallback(
    (due: (command: RecentCommand) => boolean) => {
      const command = recent.current;
      const native = nativeRef.current;
      if (command === null || native === null || command.ended || !due(command)) return;
      command.id = commands.move();
      command.send(native, command.id);
    },
    [commands],
  );
  // React Native's RefreshControl rule: a pull starts native refreshing, so an unchanged prop is sent back.
  const wantsRefreshing = refresh.refreshing;
  const nativeRefreshing = useRef(wantsRefreshing);
  const lastRefreshing = useRef(wantsRefreshing);
  const [, afterRefresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (wantsRefreshing !== lastRefreshing.current) {
      lastRefreshing.current = wantsRefreshing;
      nativeRefreshing.current = wantsRefreshing;
    } else if (wantsRefreshing !== nativeRefreshing.current && nativeRef.current !== null) {
      Commands.setNativeRefreshing(nativeRef.current, wantsRefreshing);
      nativeRefreshing.current = wantsRefreshing;
    }
  });
  const watched = useRef<readonly Watcher<T>[]>([]);
  // By the callback that saw them.
  // What native has of the data, for the answers of the ref.
  const sent = useRef<{ storeId: number; data: SentData<T> }>({ storeId, data: sentData<T>() });
  const firstVisible = useRef<{ index: number; key: string } | undefined>(undefined);
  const watchesFirst = Boolean(onFirstVisibleItemChanged);
  // A handler added later hears of the row native sends again.
  useEffect(() => {
    if (!watchesFirst) firstVisible.current = undefined;
  }, [watchesFirst]);
  const lastViewable = useRef(new Map<number, Map<string, T>>());
  const count = useRef(data.length);
  count.current = data.length;
  const dataRef = useRef<readonly unknown[]>(data);
  dataRef.current = data;
  // The data of the last commit, which native shows: a render React throws away never reaches it.
  const shownData = useRef<readonly unknown[]>(data);
  useLayoutEffect(() => {
    shownData.current = data;
  }, [data]);
  // The keys separators.highlight reads when called, so the row before is the latest one.
  const separatorKeys = useRef<{ keys: readonly string[]; index: ReadonlyMap<string, number> }>({
    keys: [],
    index: new Map(),
  });
  const links = useMemo(() => createSeparatorLinks(separatorKeys), []);
  useInsertionEffect(() => giveLinks?.(links), [giveLinks, links]);

  // Each distinct message reports once per mount, in development only.
  const report = useCallback((level: 'warn' | 'error', message: string) => {
    if (!isDev || warned.current.messages.has(message)) return;
    warned.current.messages.add(message);
    console[level](`[Flume] ${message}`);
  }, []);
  const warn = useCallback((message: string) => report('warn', message), [report]);
  // Memoized on the component, so every slot keeps its memo while it stays the same.
  const itemCell = useMemo(
    () => (ListItemComponent == null ? undefined : itemComponentCell(ListItemComponent)),
    [ListItemComponent],
  );
  const renderItem = itemCell ?? givenRenderItem;
  if (itemCell !== undefined && givenRenderItem !== undefined) {
    warn('ListItemComponent takes precedence over renderItem');
  }
  if (CellRendererComponent != null && renderCell !== undefined) {
    warn('CellRendererComponent wraps React rows only; worklet rows ignore it');
  }
  if (
    ItemSeparatorComponent != null &&
    nativePrefix === undefined &&
    renderCell !== undefined &&
    renderSeparatorCell == null &&
    !walls
  ) {
    warn(
      'ItemSeparatorComponent draws on React rows only; give renderSeparatorCell for worklet rows',
    );
  }

  if (isDev) {
    for (const name of missingProps(given)) warn(`${name} does not work in Flume yet`);
    if ('sections' in given) warn('sections goes to SectionList, Flume draws data');
    const layoutUnused = given.estimatedItemSize != null || typeof getFixedItemSize === 'function';
    const unneeded = unneededProps(given, layoutUnused ? ['getItemLayout'] : []).join(', ');
    // Not a warning, so LogBox does not show it over the app.
    if (unneeded !== '')
      console.info(`[Flume] You can remove these props, Flume does not need them: ${unneeded}`);
  }
  if (renderCell !== undefined && renderItem !== undefined && nativePrefix === undefined) {
    warn('renderItem is ignored when renderCell is given; use reactCells to mix the two');
  }

  // StrictMode replays this effect after its cleanup, so a released store gets replaced.
  useEffect(() => {
    if (released.current) {
      released.current = false;
      setStoreId(host.createStore());
      return;
    }
    return () => {
      released.current = true;
      host.releaseStore(storeId);
    };
  }, [host, storeId]);

  // Declared before the cell and the data, which can name an image required for this render.
  useLayoutEffect(() => sendImages(host));

  // Declared before the data effect so the cell is in place when the first data lands.
  useLayoutEffect(() => {
    // The native side extracts a SerializableJSRef, which only createSerializable produces.
    if (itemsAreTrees === true) {
      host.setCell(storeId, null);
    } else if (renderCell !== undefined) {
      const sent = createSerializable(renderCell);
      // Reading what the cell captures can require an image for the first time.
      sendImages(host);
      host.setCell(storeId, sent);
    }
  }, [host, storeId, renderCell, itemsAreTrees]);

  // The store that holds a separator worklet, so null is sent only to clear one.
  const separatorStore = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (renderSeparatorCell != null) {
      const sent = createSerializable(renderSeparatorCell);
      sendImages(host);
      host.setSeparatorCell(storeId, sent);
      separatorStore.current = storeId;
    } else if (separatorStore.current === storeId) {
      host.setSeparatorCell(storeId, null);
      separatorStore.current = null;
    }
  }, [host, storeId, renderSeparatorCell]);

  const kinds = cellKinds({ renderCell, reactCells, nativePrefix });
  const prerendering = useRef(false);
  const holds = holdsRows(given.maintainVisibleContentPosition);
  const latest = useRef({ renderCell, renderItem, reactCells, nativePrefix, kinds, holds });
  latest.current = { renderCell, renderItem, reactCells, nativePrefix, kinds, holds };
  const { signature } = kinds;

  // The diff runs during render so a React cell sees its new item in the commit that changes the data;
  // it starts over for a new store or new cell kinds, since native then needs every worklet item again.
  const commit = useMemo(() => {
    const last = prev.current;
    const base = last.storeId === storeId && last.signature === signature ? last.state : undefined;
    const kindOf = new Map<string, ResolvedCell<T>['kind']>();
    const missing: string[] = [];
    const sendsItem = (type: string) => {
      let kind = kindOf.get(type);
      if (kind === undefined) {
        kind = resolveCell(type, latest.current).kind;
        kindOf.set(type, kind);
        if (kind === 'none') missing.push(type);
      }
      return kind === 'worklet';
    };
    // Null when stats were off for the diff, so a commit that turned them on logs no made-up time.
    const start = statsEnabled() ? performance.now() : null;
    // With renderItem and no renderCell every type is a React cell, so items are never compared.
    const current = latest.current;
    const native: NativeItems =
      current.renderCell === undefined && current.renderItem !== undefined ? 'none' : sendsItem;
    const diff = diffData(base, data, keyExtractor, getItemType, native, nativeItem, stableKeys);
    const diffMs = start === null ? null : performance.now() - start;
    if (!stableKeys) diff.stableKeys = false;
    // Other cells for a list that is there. React has none of the rows on the screen yet, as with new data.
    const there = last.storeId === storeId && last.state !== undefined;
    const swaps = base === undefined && there;
    const { kinds } = current;
    const react = kinds.reactByDefault || kinds.reactTypes.length > 0;
    const renews = there && react && !diff.sameForNative;
    const layout = swaps || renews ? host.readLayout(storeId) : null;
    // Native can still show older data than the last one it got.
    const moves = base !== undefined && current.holds && diff.stableKeys;
    const before = moves ? sent.current.data.of(layout?.[11]) : undefined;
    const inView = layout === null ? NO_ROWS : rowsInView(layout, data.length, before, diff.next);
    return { kinds, diff, missing, inView, first: base === undefined && !swaps, diffMs };
  }, [host, storeId, signature, data, keyExtractor, getItemType, stableKeys, nativeItem]);

  // The sticky indices go to native with the data they index, or alone when only they changed.
  const stickyIndices = useMemo(() => ascendingIndices(stickyHeaderIndices), [stickyHeaderIndices]);
  const spans = useMemo(
    () => spansOf(data, overrideItemLayout, horizontal ? 1 : numColumns, extraData),
    [data, overrideItemLayout, horizontal, numColumns, extraData],
  );
  // Rows of one length are an estimatedItemSize already, and one the app set wins over the layout.
  const rowLayout = props.estimatedItemSize == null ? given.getItemLayout : null;
  const rowShape: RowShape = {
    columns: horizontal ? 1 : numColumns,
    masonry: walls,
    full: stickyIndices,
    spans,
    between: gapsOf(props, horizontal, numColumns).mainGap + (props.separator?.size ?? 0),
  };
  const lengths = useLengths(
    data,
    { getFixedItemSize, getItemLayout: rowLayout, getItemType, extraData },
    rowShape,
  );
  // The rows with no separator after them, the wide ones and the known lengths travel with the sticky ones, since they belong
  // to the data.
  const marks = useMemo(() => {
    const breaks = [...(separatorBreaks ?? [])];
    const wide = [...spans].flat();
    const key = [stickyIndices, breaks, wide].join('|');
    return { stickyIndices, breaks, wide, wideKey: wide.join(), key, lengths };
  }, [stickyIndices, separatorBreaks, spans, lengths]);
  const latestMarks = useRef(marks);
  latestMarks.current = marks;
  const sentMarks = useRef<{
    storeId: number;
    key: string;
    wideKey: string;
    lengths: Lengths;
  } | null>(null);
  const spanned = overrideItemLayout != null;
  // Changes with the spans, so native applies them once the columns and the React widths of the same commit are in. A list
  // without spans has none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new number for each set of spans
  const spansToken = useMemo(() => (spanned ? ++lastSpansToken : 0), [marks.wideKey, spanned]);

  useLayoutEffect(() => {
    const { kinds, diff, missing } = commit;
    if (sent.current.storeId !== storeId) sent.current = { storeId, data: sentData<T>() };
    if (prev.current.storeId !== storeId || prev.current.signature !== kinds.signature) {
      host.setCellKinds(storeId, kinds.reactByDefault, kinds.reactTypes, kinds.nativePrefix);
    }
    prev.current = { storeId, signature: kinds.signature, state: diff.next };
    for (const type of missing) report('error', `no renderer for type "${type}"`);
    if (isDev && diff.duplicates.length > 0 && !warned.current.duplicates) {
      warned.current.duplicates = true;
      console.warn(
        `[Flume] duplicate keys (${diff.duplicates.join(', ')}); later items got a numeric suffix`,
      );
    }
    if (!commit.first && diff.sameForNative) {
      sent.current.data.same(diff.next);
      return;
    }
    const timed = statsEnabled() && commit.diffMs !== null;
    const start = timed ? performance.now() : 0;
    const deferred = !commit.first && prerendering.current;
    const { stickyIndices: sticky, breaks, wide, lengths: known } = latestMarks.current;
    const { changedIndices, changedItems, changedKeys } = diff;
    const versions =
      changedKeys === undefined
        ? host.setData(
            storeId,
            diff.keys,
            diff.typeTable,
            diff.typeIds,
            changedIndices,
            changedItems,
            diff.stableKeys,
            deferred,
            sticky,
            breaks,
            wide,
            known,
          )
        : host.changeItems(
            storeId,
            changedIndices,
            changedKeys,
            changedItems,
            deferred,
            sticky,
            breaks,
            wide,
            known,
          );
    sent.current.data.sent(diff.next, versions);
    const { key, wideKey, lengths: sentLengths } = latestMarks.current;
    sentMarks.current = { storeId, key, wideKey, lengths: sentLengths };
    if (timed && commit.diffMs !== null)
      logSetData(
        diff.keys.length,
        diff.changedItems.length,
        commit.diffMs,
        performance.now() - start,
      );
    // A scroll from this frame reached native before this data, so it goes again to land in the new rows.
    sendAgain((command) => command.fresh || command.moved?.() === true);
  }, [host, storeId, commit, report, sendAgain]);

  useLayoutEffect(() => {
    const sent = sentMarks.current;
    const same = sent?.key === marks.key && sent.lengths === marks.lengths;
    if (same && sent.storeId === storeId) return;
    const { stickyIndices: pins, breaks, wide, wideKey, key, lengths: next } = marks;
    host.setStickyHeaderIndices(storeId, pins, breaks, wide, sent?.wideKey !== wideKey, next);
    sentMarks.current = { storeId, key, wideKey, lengths: next };
    // Only a scroll to a row under its header depends on which rows pin.
    sendAgain((command) => command.fresh && command.moved !== undefined);
  }, [host, storeId, marks, sendAgain]);

  // Every slot native holds or keeps for scroll-back, plus the pre-rendered ones it has not registered yet;
  // each renders as one React cell.
  const [table, setTable] = useState<SlotTable>({
    native: [],
    pending: [],
    jsSeen: 0,
    cellWidth: -1,
    width: -1,
  });
  const nextSlot = useRef(-1);
  // React Native pools the event and nulls nativeEvent once this returns, before the updater runs.
  const onSlotsChanged = useCallback((event: { nativeEvent: SlotsEvent }) => {
    const snapshot = event.nativeEvent;
    setTable((current) => applySnapshot(current, snapshot));
  }, []);
  const padding = resolvePadding(listPadding(props), table.width);
  const gaps = gapsOf(props, horizontal, numColumns);
  const lanes = {
    insetStart: gaps.laneInsetStart,
    insetEnd: gaps.laneInsetEnd,
    gap: gaps.crossGap,
  };
  const cellWidth =
    !horizontal && numColumns > 1 ? gridCellWidth(table, numColumns, padding, lanes) : -1;
  const layout = useMemo<SlotLayout>(
    () => ({
      horizontal,
      numColumns,
      padding: {
        top: padding.top,
        left: padding.left,
        bottom: padding.bottom,
        right: padding.right,
      },
      lanes: { insetStart: lanes.insetStart, insetEnd: lanes.insetEnd, gap: lanes.gap },
      cellWidth,
    }),
    [
      horizontal,
      numColumns,
      padding.top,
      padding.left,
      padding.bottom,
      padding.right,
      lanes.insetStart,
      lanes.insetEnd,
      lanes.gap,
      cellWidth,
    ],
  );
  const sticky = useMemo(() => new Set(stickyHeaderIndices), [stickyHeaderIndices]);
  const columns = horizontal ? 1 : numColumns;
  const columnsAt = useCallback(
    (index: number) => (sticky.has(index) ? columns : (spans.get(index) ?? 1)),
    [sticky, spans, columns],
  );
  const grid = useMemo(
    () => gridRowsOf(data.length, columns, stickyIndices, spans),
    [data.length, columns, stickyIndices, spans],
  );
  const header = useMemo(
    () => componentElement(ListHeaderComponent, ListHeaderComponentStyle),
    [ListHeaderComponent, ListHeaderComponentStyle],
  );
  const footer = useMemo(
    () => componentElement(ListFooterComponent, ListFooterComponentStyle),
    [ListFooterComponent, ListFooterComponentStyle],
  );
  const empty = useMemo(
    () => componentElement(ListEmptyComponent, ListEmptyComponentStyle),
    [ListEmptyComponent, ListEmptyComponentStyle],
  );
  const elementFor = (kind: number) =>
    kind === SlotKind.header
      ? header
      : kind === SlotKind.footer
        ? footer
        : kind === SlotKind.empty
          ? empty
          : null;
  // The cells native is about to show, rendered before it asks so their first frame has content; a grid cell
  // waits for its width.
  const gridWaiting = !horizontal && numColumns > 1 && cellWidth < 0;
  const fromBottom = stacksFromBottom(
    given.maintainVisibleContentPosition,
    inverted === true,
    horizontal,
    numColumns,
  );
  // The opening runs on the first fill only, so a later fill renders the rows a list without one shows.
  const filled = useRef(false);
  const place = filled.current ? NO_OPENING : openingOf(given, data.length);
  // The first rows fill a screen at the estimate, so short rows do not show bare past them.
  const screen = Dimensions.get('window');
  const estimate = props.estimatedItemSize ?? meanLength(lengths) ?? -1;
  const screenLength = horizontal ? screen.width : screen.height;
  const across = horizontal ? 1 : numColumns;
  const guessed = screenRows(screenLength, estimate, across);
  // Without a height the rows size the list, as FlatList's content does: a strip by its tallest one, a column by all.
  const sized = hasHeight(style);
  const flows = !sized && (horizontal || (numColumns === 1 && !hasFlex(style)));
  // Rows whose length nobody knows: a few of them, then as many as the screen needs by the lengths of those.
  const unknown =
    estimate <= 0 && !flows && !walls && renderCell === undefined && opensAtRow(place);
  const [needed, setNeeded] = useState(0);
  const firstRows = openingRows ?? (unknown ? Math.max(needed, FIRST_ROWS * across) : guessed);
  // The rows that come to those of an unknown length belong to the same opening.
  // What native showed when the data went away, until it tells of the rows that came after.
  const emptied = useRef<SlotTable['native'] | null>(null);
  const gone = emptied.current === table.native;
  const places = placesShown(table, data.length);
  // The rows in view when the change came, until native tells what it shows now.
  const viewed = useRef({ commit, native: table.native });
  if (viewed.current.commit !== commit) viewed.current = { commit, native: table.native };
  const inView = viewed.current.native === table.native ? commit.inView : NO_ROWS;
  const opens = unknown && (gone || (places.length === 0 && inView.length === 0));
  // New rows at the places on the screen, and how many of them fill it. Native tells the places once it has them.
  const [filling, setFilling] = useState<Filling | null>(null);
  const fills = filling !== null && filling.commit === commit && filling.native === table.native;
  const wanted = fills ? filling.rows : 0;
  const firstPlace = inView[0] ?? firstShown(places, stickyIndices) ?? 0;
  // Near its end the list goes back to it, so the rows before come into view.
  const fillStart = Math.max(0, Math.min(firstPlace, data.length - wanted));
  const more = useMemo(
    () => (wanted > 0 ? { start: fillStart, count: wanted } : undefined),
    [fillStart, wanted],
  );
  useLayoutEffect(() => {
    if (data.length === 0) emptied.current = table.native;
  }, [data.length, table.native]);
  useEffect(() => {
    if (data.length > 0 && !opens) filled.current = true;
    // The next data can have rows of another length.
    if (data.length === 0) setNeeded(0);
  }, [data.length, opens]);
  const opening = openingWindow(
    place,
    data.length,
    fromBottom,
    estimate,
    horizontal ? 1 : numColumns,
    firstRows,
    lengths.length > 0 ? (offset) => itemAtOffset(offset, lengths, estimate, rowShape) : undefined,
  );
  // The data the rows on screen came from, and whether they size the list.
  const column = useRef<{ commit: unknown; sizes: boolean }>({ commit: null, sizes: false });
  const fresh = useMemo(() => {
    const { next } = commit.diff;
    // Only for new data, or a row native dropped would come back for it to drop again.
    const grows = column.current.sizes && column.current.commit !== commit;
    return prerender({
      table,
      gone,
      more,
      keys: next.keys,
      header: header !== null,
      footer: footer !== null,
      start: opening.start,
      count: opening.count,
      turned: commit.diff.turned,
      inView,
      nextId: nextSlot.current,
      fill: flows && (horizontal ? next.keys.length === 0 : fillsColumn(table, next.keys, grows)),
      empty: empty !== null,
      pinsHeader: stickyListHeader === true && inverted !== true,
      react: (key) => {
        const type = typeOf(next, key);
        return (
          !gridWaiting && type !== undefined && resolveCell(type, latest.current).kind === 'react'
        );
      },
    });
  }, [
    table,
    gone,
    more,
    inView,
    commit,
    header,
    footer,
    empty,
    opening.start,
    opening.count,
    gridWaiting,
    flows,
    horizontal,
    stickyListHeader,
    inverted,
  ]);
  // React Native schedules the mount after the layout effects, so a data change that brings pre-rendered cells
  // waits in the store until native has registered them (first data waits for nothing: the list mounts with it).
  prerendering.current = fresh.length > 0;
  // StrictMode replays this effect, so an entry already pending is not added twice.
  useLayoutEffect(() => {
    const last = fresh.at(-1);
    if (last === undefined) return;
    nextSlot.current = Math.min(nextSlot.current, last.slot - 1);
    setTable((current) => {
      const known = new Set(current.pending.map((entry) => entry.slot));
      const added = fresh.filter((entry) => !known.has(entry.slot));
      return added.length === 0 ? current : { ...current, pending: [...current.pending, ...added] };
    });
  }, [fresh]);
  // Ordered by slot id, so an entry keeps its place among the host's children from pending to native.
  const entries = useMemo(() => {
    const bySlot = new Map<number, SlotEntry>();
    for (const entry of [...fresh, ...table.pending, ...table.native])
      bySlot.set(entry.slot, entry);
    return [...bySlot.values()].sort((a, b) => a.slot - b.slot);
  }, [fresh, table]);
  const { next } = commit.diff;
  const flow = useMemo(() => {
    const shown = { header: header !== null, footer: footer !== null, empty: empty !== null };
    return flows ? slotsInFlow(entries, next.index, shown, horizontal) : null;
  }, [flows, horizontal, entries, next, header, footer, empty]);
  const inColumn = flow !== null && !horizontal;
  useLayoutEffect(() => {
    column.current = { commit, sizes: inColumn };
  }, [commit, inColumn]);
  // Past the rows in the flow, the list asks for the length native reports, or an estimate until it does.
  const fits = !sized && !horizontal;
  const { rows: gridRows, last: lastStart } = grid;
  const [fit, setFit] = useState<Fit | null>(null);
  const flowFit = useRef<Fit | null>(null);
  const spread = padding.top + padding.bottom;
  const fitLength =
    fits && !inColumn
      ? fitLengthOf(flowFit.current ?? fit, gridRows, props.estimatedItemSize ?? -1, spread)
      : -1;
  const shownRows = Math.max(data.length, Number(empty !== null));
  const gapCount = shownRows + Number(header !== null) + Number(footer !== null) - 1;
  // A strip of worklet rows, whose tallest one gives its height, since no row of them is in the flow.
  const [strip, setStrip] = useState(0);
  const stripped = flows && horizontal && renderCell !== undefined;
  const breaks = separatorBreaks?.filter((index) => index < data.length - 1).length ?? 0;
  const lineSize = props.separator?.size ?? 0;
  const lines = lineSize * Math.max(0, data.length - 1 - breaks);
  const sizer = inColumn
    ? spread + gaps.mainGap * Math.max(0, gapCount) + lines
    : stripped
      ? spread + strip
      : fitLength;
  // Before every layout effect of the commit, and never from a render React throws away.
  useInsertionEffect(() => {
    separatorKeys.current = next;
  }, [next]);
  const slotViews = useRef(new Map<number, unknown>());
  const hold = useCallback((slot: number, view: unknown) => {
    if (view === null) slotViews.current.delete(slot);
    else slotViews.current.set(slot, view);
  }, []);
  // Before the first frame, and until native asks for its rows.
  useLayoutEffect(() => {
    const swaps =
      unknown && fresh.some(({ kind, index }) => kind === SlotKind.row && index >= firstPlace);
    if (data.length === 0 || gridWaiting || !(opens || swaps || wanted > 0)) return;
    const start = opens ? opening.start : fillStart;
    const count = opens ? opening.count : Math.max(places.length, inView.length, wanted);
    // Native keeps slots of rows that are not here, so only the ones on the first screen count.
    const lengths: number[] = [];
    for (const { slot, kind, key } of entries) {
      const at = (kind === SlotKind.row ? next.index.get(key) : undefined) ?? -1;
      if (at < start || at >= start + count) continue;
      const size = sizeOf(slotViews.current.get(slot));
      if (size !== undefined) lengths[at - start] = horizontal ? size.width : size.height;
    }
    const known = lengths.filter((length) => length !== undefined);
    // Nearly all of the first row on the screen can be past its edge.
    const viewOffset = -(lengths[firstPlace - start] ?? 0);
    const from = opens
      ? place
      : ({ kind: 'index', index: firstPlace, viewPosition: 0, viewOffset } as const);
    const rows = rowsToFill(known, screenLength, across, from, start, data.length) ?? guessed;
    if (rows <= known.length) return;
    if (opens) setNeeded((now) => Math.max(now, rows));
    else if (rows > wanted) setFilling({ commit, native: table.native, rows });
  }, [
    opens,
    wanted,
    fillStart,
    firstPlace,
    places.length,
    inView.length,
    gridWaiting,
    table.native,
    commit,
    fresh,
    unknown,
    data.length,
    entries,
    next,
    opening.start,
    opening.count,
    horizontal,
    screenLength,
    across,
    place,
    guessed,
  ]);
  // Before a list without a height draws, its first rows give it their length: the rows React rendered by their
  // views, the worklet ones laid out natively. Native reports the length from then on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it set last is no reason to measure again
  useLayoutEffect(() => {
    if (sized || !(fits || stripped)) return;
    if (data.length === 0) {
      setStrip(0);
      return;
    }
    if (inColumn && (table.width >= 0 || !hasPercent(props))) return;
    const frame = sizeOf(nativeRef.current);
    if (frame === undefined || frame.width <= 0) return;
    // A list its parent sizes has another height than the one it asked for, and measures once, for the estimate it was.
    const border = borderOf(style);
    const spare = frame.height - Math.max(0, sizer);
    const bounded = spare < -0.5 || spare > border.height + 0.5;
    if (!inColumn && bounded && (fit !== null || hasFlex(style) || data.length > MAX_ROWS)) return;
    if (table.width < 0) {
      const width = frame.width - border.width;
      setTable((current) => (current.width < 0 ? { ...current, width } : current));
      return;
    }
    if (inColumn) return;
    const isReact = (index: number) =>
      resolveCell(typeOf(next, next.keys[index] ?? '') ?? '', latest.current).kind === 'react';
    const broken = new Set(separatorBreaks);
    const inner = table.width - padding.left - padding.right;
    const lengths = new Map<number, number>();
    const ends = new Map<number, number>();
    for (const { slot, kind, key } of horizontal ? [] : entries) {
      const height = sizeOf(slotViews.current.get(slot))?.height;
      const index = next.index.get(key);
      if (height === undefined) continue;
      if (kind !== SlotKind.row) ends.set(kind, height);
      else if (index !== undefined) lengths.set(index, height);
    }
    measureFirst(
      {
        host,
        renderCell,
        renderSeparatorCell,
        items: nativeItem === undefined ? data : data.slice(0, MAX_ROWS + 1).map(nativeItem),
        separates: (index) => index < lastStart && !broken.has(index),
        isReact,
        horizontal,
        inverted: inverted === true,
        columns,
        columnsAt,
        widthOf: (taken) => {
          if (horizontal) return Number.NaN;
          if (taken >= columns) return inner - lanes.insetStart - lanes.insetEnd;
          return cellWidth * taken + lanes.gap * (taken - 1);
        },
        step: firstRows,
        enough: horizontal ? Number.POSITIVE_INFINITY : screen.height,
        // A row that binds reports its own error, but no row binds in a strip without a height.
        onError: (message) => {
          if (stripped) report('error', `renderCell threw: ${message}`);
        },
      },
      lengths,
    );
    if (lengths.size === 0) return;
    if (horizontal) {
      setStrip(Math.max(...lengths.values()));
      return;
    }
    const reported = fit?.native !== undefined;
    if (reported && fit.native === data && lengths.size < data.length) return;
    const content = contentLength({
      count: data.length,
      columns,
      columnsAt,
      masonry: walls,
      inTurn: props.optimizeItemArrangement === false,
      length: (index) => lengths.get(index),
      around: [
        ...(header === null ? [] : [ends.get(SlotKind.header)]),
        ...(footer === null ? [] : [ends.get(SlotKind.footer)]),
      ],
      padding: spread,
      mainGap: gaps.mainGap,
      // The mean one, since a section list draws no line after some rows.
      rowGap: gaps.gridRowGap + (walls ? 0 : lineSize * (1 - breaks / Math.max(1, gridRows - 1))),
      estimate: props.estimatedItemSize ?? -1,
      reported: reported ? fit : undefined,
    });
    flowFit.current = null;
    setFit((current) =>
      current?.length === content && current.rows === gridRows
        ? current
        : { length: content, rows: gridRows },
    );
  }, [
    host,
    commit,
    renderCell,
    renderSeparatorCell,
    layout,
    sized,
    inColumn,
    fits,
    stripped,
    header,
    footer,
    columnsAt,
    inverted,
    extraData,
    table.width,
    gaps.mainGap,
    gaps.gridRowGap,
  ]);
  const cellRenderer = (CellRendererComponent ?? null) as ComponentType<
    CellRendererProps<unknown>
  > | null;
  const separator = ((walls ? null : ItemSeparatorComponent) ?? null) as SeparatorOf | null;
  const cells = entries.map((entry) => {
    if (entry.kind >= PART_KIND) {
      // A part that waits for a row the data no longer has unmounts. One in a row that animates out is still bound.
      if (!entry.bound && !next.index.has(entry.key)) return null;
      const part = partComponent(entry.kind - PART_KIND);
      // Without both it is hidden on purpose, by display none.
      if (entry.placeWidth > 0 !== entry.placeHeight > 0) {
        const name = part?.displayName || part?.name || 'a component';
        warn(`cell.react has no width or no height for ${name}, give it both in its style`);
      }
      return (
        <FlumePart
          key={entry.slot}
          slot={entry.slot}
          kind={entry.kind}
          itemKey={entry.key}
          index={next.index.get(entry.key) ?? entry.index}
          width={entry.placeWidth}
          height={entry.placeHeight}
          item={itemOf(next, entry.key)}
          render={part && partOver ? (partOver(part) as typeof part) : part}
          extraData={extraData}
          keyboardTaps={keyboardShouldPersistTaps ?? 'never'}
        />
      );
    }
    const type = typeOf(next, entry.key);
    const resolved = type === undefined ? undefined : resolveCell(type, latest.current);
    const row = entry.kind === SlotKind.row || entry.kind === SlotKind.sticky;
    // By key from the data, since native's table can lag it; a row that left keeps native's index.
    const dataIndex = row ? next.index.get(entry.key) : undefined;
    const index = dataIndex ?? entry.index;
    return (
      <FlumeSlot
        key={entry.slot}
        slot={entry.slot}
        kind={entry.kind}
        itemKey={entry.key}
        index={index}
        indexFree={indexFree}
        minMain={entry.minMain}
        columns={entry.kind === SlotKind.row ? columnsAt(index) : columns}
        separator={row ? separator : null}
        last={dataIndex === undefined || dataIndex >= lastStart}
        trailingItem={dataIndex === undefined ? undefined : next.items[dataIndex + 1]}
        inverted={inverted === true}
        layout={layout}
        inFlow={flow?.has(entry.slot) === true}
        hold={hold}
        item={itemOf(next, entry.key)}
        render={resolved?.kind === 'react' ? (resolved.render as ReactCell<unknown>) : undefined}
        type={type ?? 'default'}
        dataRef={dataRef}
        links={links}
        cellRenderer={row ? cellRenderer : null}
        element={elementFor(entry.kind)}
        extraData={extraData}
        keyboardTaps={keyboardShouldPersistTaps ?? 'never'}
      />
    );
  });

  // The index is checked once the frame ends, against the data a handler committed with the scroll.
  const sendCommand = useCallback(
    (
      send: RecentCommand['send'],
      index?: number | (() => number),
      warning = (row: number) => `scrollToIndex: index ${row}`,
      moved?: () => boolean,
    ): Promise<void> => {
      const native = nativeRef.current;
      if (native === null) return Promise.resolve();
      const { id, done } = commands.start();
      const command: RecentCommand = { send, id, ended: false, fresh: true, moved };
      recent.current = command;
      send(native, id);
      requestAnimationFrame(() => {
        if (recent.current !== command) return;
        command.fresh = false;
        if (moved === undefined || command.ended) recent.current = null;
        const row = typeof index === 'function' ? index() : index;
        if (row !== undefined && (row < 0 || row >= count.current)) {
          warn(`${warning(row)} is out of range for ${count.current} items`);
        }
      });
      return done;
    },
    [commands, warn],
  );
  const endCommand = useCallback(
    (event: { nativeEvent: { id: number } }) => {
      const { id } = event.nativeEvent;
      const command = recent.current;
      if (command !== null && command.id <= id) {
        command.ended = true;
        if (!command.fresh) recent.current = null;
      }
      commands.endThrough(id);
    },
    [commands],
  );
  // StrictMode replays this effect, so the tracker keeps working after endAll.
  useEffect(
    () => () => {
      recent.current = null;
      commands.endAll();
    },
    [commands],
  );

  // ScrollView's methods, for the scroll view refs FlashList and LegendList hand out and for getScrollResponder.
  const responder = useMemo<ScrollResponder>(() => {
    const methods: ScrollResponder = {
      scrollTo: (params, deprecatedX, deprecatedAnimated) => {
        const native = nativeRef.current;
        if (native === null) return;
        const to =
          typeof params === 'number'
            ? { x: deprecatedX, y: params, animated: deprecatedAnimated }
            : params;
        // Native ends the command in flight, and a data commit must not send it again.
        recent.current = null;
        Commands.scrollTo(native, coordinate(to?.x), coordinate(to?.y), to?.animated ?? true);
      },
      scrollToEnd: (params) =>
        sendCommand((native, id) => Commands.scrollToEnd(native, id, params?.animated ?? true)),
      flashScrollIndicators: () => {
        if (nativeRef.current !== null) Commands.flashScrollIndicators(nativeRef.current);
      },
      getScrollableNode: () => nativeRef.current,
      // React Native puts ScrollView's methods on the native view itself.
      getNativeScrollRef: () =>
        nativeRef.current &&
        Object.assign(nativeRef.current, methods, { getScrollResponder: () => methods }),
    };
    return methods;
  }, [sendCommand]);
  useImperativeHandle(props.scrollViewRef, () => responder, [responder]);
  useImperativeHandle(props.refScrollView, () => responder, [responder]);
  useImperativeHandle(hostRef, () => responder.getNativeScrollRef(), [responder]);

  const readerOf = useRef({ host, storeId, horizontal });
  readerOf.current = { host, storeId, horizontal };
  const reader = useMemo(
    () => layoutReader<T>(() => ({ ...readerOf.current, data: sent.current.data })),
    [],
  );
  // FlatList's defaults: animated, the item at the start edge. Native clamps the index.
  useImperativeHandle(ref, () => {
    type ToIndex = Parameters<FlumeRef['scrollToIndex']>[0];
    const toIndex = (params: ToIndex, method = 'scrollToIndex') => {
      const { index, animated = true, viewPosition = 0, viewOffset = 0 } = params;
      return sendCommand(
        (native, id) =>
          Commands.scrollToIndex(native, id, index, animated, viewPosition, viewOffset, false),
        index,
        (row) => `${method}: index ${row}`,
      );
    };
    const toRow = (params: RowScroll, method = 'scrollToLocation') => {
      const { at, belowHeader, place, animated = true, viewPosition = 0, viewOffset = 0 } = params;
      let sent = -1;
      const fresh = () => recent.current?.fresh !== false;
      return sendCommand(
        (native, id) => {
          sent = at(fresh());
          Commands.scrollToIndex(native, id, sent, animated, viewPosition, viewOffset, belowHeader);
        },
        () => sent,
        () => `${method}: ${place}`,
        () => at(false) !== sent,
      );
    };
    const toKey = ({ key, ...params }: Parameters<FlumeRef['scrollToKey']>[0]) => {
      const rowOf = () => prev.current.state?.index.get(key);
      let last = rowOf();
      if (last === undefined) return Promise.resolve();
      const at = () => {
        last = rowOf() ?? last ?? 0;
        return last;
      };
      return toRow({ ...params, at, belowHeader: false, place: `key ${key}` }, 'scrollToKey');
    };
    const intoView = (index: number, animated: boolean, viewOffset: number, method: string) =>
      sendCommand(
        (native, id) => Commands.scrollIndexIntoView(native, id, index, animated, viewOffset),
        index,
        (row) => `${method}: index ${row}`,
      );
    // FlatList finds the item by identity in the data it shows, its committed props.
    const found = (item: unknown, scroll: (index: number) => Promise<void>) => {
      const index = shownData.current.indexOf(item);
      return index < 0 ? Promise.resolve() : scroll(index);
    };
    const handle: FlumeRef = {
      scrollToIndex: (params: ToIndex | RowScroll) =>
        'at' in params ? toRow(params) : toIndex(params),
      scrollToOffset: ({ offset, animated = true }) =>
        sendCommand((native, id) =>
          Commands.scrollToOffset(native, id, coordinate(offset), animated),
        ),
      scrollToEnd: responder.scrollToEnd,
      scrollToItem: ({ item, ...params }) =>
        found(item, (index) => toIndex({ ...params, index }, 'scrollToItem')),
      scrollToKey: toKey,
      cancelScroll: () => {
        recent.current = null;
        commands.endAll();
        if (nativeRef.current !== null) Commands.cancelScroll(nativeRef.current);
      },
      scrollToTop: (params) =>
        sendCommand((native, id) =>
          Commands.scrollToOffset(native, id, 0, params?.animated ?? true),
        ),
      scrollIndexIntoView: ({ index, animated = true, viewOffset = 0 }) =>
        intoView(index, animated, viewOffset, 'scrollIndexIntoView'),
      scrollItemIntoView: ({ item, animated = true, viewOffset = 0 }) =>
        found(item, (index) => intoView(index, animated, viewOffset, 'scrollItemIntoView')),
      setNativeProps: (nativeProps) => nativeRef.current?.setNativeProps(nativeProps),
      recordInteraction: () => {
        if (nativeRef.current !== null) Commands.recordInteraction(nativeRef.current);
      },
      flashScrollIndicators: responder.flashScrollIndicators,
      ...reader,
      getScrollResponder: () => responder,
      getNativeScrollRef: responder.getNativeScrollRef,
      getScrollableNode: () => nativeRef.current,
      getAnimatableRef: () => nativeRef.current,
    };
    return withTag(handle, () => nativeRef.current);
  }, [sendCommand, commands, responder, reader]);

  const press = (handler: ((info: PressInfo<T>) => void) | undefined) =>
    handler === undefined
      ? undefined
      : (event: { nativeEvent: PressEvent }) => {
          const { index, key, id, pressNext, ...at } = event.nativeEvent;
          const item = itemOf(prev.current.state, key);
          if (item === undefined) return;
          const info: PressInfo<T> = { item, index, id: id === '' ? undefined : id };
          handler(pressesById ? Object.assign(info, { at, pressNext }) : info);
        };

  const watchers = watchersOf(props, watched.current);
  // Only what a commit showed counts as known, and a callback that is gone leaves nothing behind.
  useInsertionEffect(() => {
    watched.current = watchers;
    for (const id of lastViewable.current.keys()) {
      if (!watchers.some((watcher) => watcher.id === id)) lastViewable.current.delete(id);
    }
  });
  // Native reports keys; the exit of an item that left the data resolves from the last viewable items.
  const viewability =
    watchers.length === 0
      ? undefined
      : (event: { nativeEvent: ViewabilityEvent }) => {
          const { id } = event.nativeEvent;
          const last = lastViewable.current.get(id);
          const timestamp = Date.now();
          const tokens = (entries: ViewabilityEvent['viewable']): ViewToken<T>[] =>
            entries.flatMap(({ index, key, isViewable }) => {
              const item = itemOf(prev.current.state, key) ?? last?.get(key);
              return item === undefined ? [] : [{ item, key, index, isViewable, timestamp }];
            });
          const viewableItems = tokens(event.nativeEvent.viewable);
          const changed = tokens(event.nativeEvent.changed);
          lastViewable.current.set(
            id,
            new Map(viewableItems.map((token) => [token.key, token.item])),
          );
          watchers
            .find((watcher) => watcher.id === id)
            ?.onViewableItemsChanged?.({ viewableItems, changed });
        };

  // The length its rows gave the list, for the estimate once some of them have no slot.
  const onFlowLayout = (event: LayoutChangeEvent) => {
    const length = event.nativeEvent.layout.height - borderOf(style).height;
    flowFit.current = { length, rows: gridRows };
    onLayout?.(event);
  };

  return (
    <FlumeViewNativeComponent
      {...hostProps(given)}
      {...nativeProps(props, warn, watchers)}
      ref={nativeRef}
      onScrollCommandEnd={endCommand}
      storeId={storeId}
      pressesById={pressesById === true}
      expoApp={expoApp()}
      itemAnimations={itemAnimations}
      onCellPress={press(onPress)}
      onCellLongPress={press(onLongPress)}
      onCellPressIn={press(onPressIn)}
      onCellPressOut={press(onPressOut)}
      onCellImage={onCellImage && (({ nativeEvent }) => onCellImage(nativeEvent))}
      onCellLayout={onCellLayout && (({ nativeEvent }) => onCellLayout(nativeEvent))}
      onCellTextLines={onCellTextLines && (({ nativeEvent }) => onCellTextLines(nativeEvent))}
      style={listStyle(style, flow === null ? null : horizontal ? 'row' : 'column')}
      onLayout={inColumn ? onFlowLayout : onLayout}
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      onScroll={onScroll as NativeProps['onScroll']}
      onScrollBeginDrag={onScrollBeginDrag as NativeProps['onScrollBeginDrag']}
      onScrollEndDrag={onScrollEndDrag as NativeProps['onScrollEndDrag']}
      onMomentumScrollBegin={onMomentumScrollBegin as NativeProps['onMomentumScrollBegin']}
      onMomentumScrollEnd={onMomentumScrollEnd as NativeProps['onMomentumScrollEnd']}
      onScrollToTop={onScrollToTop as NativeProps['onScrollToTop']}
      spansToken={spansToken}
      onStickyChange={
        onChangeStickyIndex || onStickyHeaderChange
          ? (event) => {
              // Native's index is of the data it shows, so the key finds the item in the newest one.
              const { index: at, key } = event.nativeEvent;
              const index = at < 0 ? -1 : next.index.get(key);
              const before = pinned.current;
              if (index === undefined || (index === before.index && key === before.key)) return;
              pinned.current = { index, key };
              if (index !== before.index) onChangeStickyIndex?.(index, before.index);
              if (index >= 0) onStickyHeaderChange?.({ index, item: data[index] as T });
            }
          : undefined
      }
      onFirstVisibleChange={
        onFirstVisibleItemChanged
          ? (event) => {
              // Named by its place in the newest data, as the pinned row above.
              const { key } = event.nativeEvent;
              const index = next.index.get(key);
              const before = firstVisible.current;
              if (index === undefined || (index === before?.index && key === before.key)) return;
              firstVisible.current = { index, key };
              onFirstVisibleItemChanged({ index, item: data[index] as T, key });
            }
          : undefined
      }
      loadCount={mountedAt === null ? -1 : data.length}
      onListLoad={
        onLoad && mountedAt !== null
          ? (event) => onLoad({ elapsedTimeInMs: Math.max(0, event.nativeEvent.time - mountedAt) })
          : undefined
      }
      onContentSizeChange={
        onContentSizeChange
          ? (event) => onContentSizeChange(event.nativeEvent.width, event.nativeEvent.height)
          : undefined
      }
      onViewableItemsChanged={viewability}
      onEndReached={
        onEndReached === undefined
          ? undefined
          : (event) => onEndReached({ distanceFromEnd: event.nativeEvent.distanceFromEnd })
      }
      onStartReached={
        onStartReached === undefined
          ? undefined
          : (event) => onStartReached({ distanceFromStart: event.nativeEvent.distanceFromStart })
      }
      onRefresh={
        onRefresh === undefined
          ? undefined
          : () => {
              nativeRefreshing.current = true;
              onRefresh();
              afterRefresh();
            }
      }
      onSlotsChanged={onSlotsChanged}
      fitLength={fitLength}
      fitCount={fitLength < 0 ? -1 : data.length}
      onFitLength={
        fitLength < 0
          ? undefined
          : (event) => {
              flowFit.current = null;
              setFit({ length: event.nativeEvent.length, rows: gridRows, native: data });
            }
      }
    >
      {cells}
      {sizer > 0 ? <View key="fit" style={{ height: sizer }} /> : null}
    </FlumeViewNativeComponent>
  );
}

// forwardRef drops the generic, so the cast gives callers the item type back. The ref prop takes a ref typed for
// FlatList, FlashList or LegendList through the first signature, and ComponentRef reads Flume's handle from the last.
type FlumeComponent = {
  <T>(props: FlumeProps<T> & { ref?: Ref<ListRef<NoInfer<T>>> }): ReactElement;
  <T>(props: FlumeProps<T> & { ref?: Ref<FlumeRef<NoInfer<T>>> }): ReactElement;
};

const List = forwardRef(FlumeInner) as FlumeComponent;
const NativeRows = nativeRows(List as never) as ComponentType<Record<string, unknown>>;

// A wrapper around the list, or the list alone.
function FlumeWithRows<T>(props: FlumeProps<T>, ref: Ref<FlumeRef<T>>): ReactElement {
  if (props.renderScrollComponent != null) {
    return (
      <InScrollComponent props={props as Record<string, unknown>} listRef={ref as Ref<FlumeRef>} />
    );
  }
  // Each of these draws or wraps rows itself, which a prepared row does not know yet.
  const drawsOtherwise =
    props.renderCell != null ||
    props.reactCells != null ||
    props.ListItemComponent != null ||
    props.CellRendererComponent != null;
  const runs =
    props.nativeRows === true && props.renderItem != null && !drawsOtherwise && canRunRows();
  if (runs) return <NativeRows {...(props as Record<string, unknown>)} listRef={ref} />;
  return createElement(List as ComponentType<object>, { ...props, ref } as object);
}

export const Flume = forwardRef(FlumeWithRows) as FlumeComponent;
const InScrollComponent = inScrollComponent(Flume as never);
