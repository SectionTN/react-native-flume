import { isValidElement } from 'react';
import type { ColorValue, RefreshControlProps, StyleProp, ViewStyle } from 'react-native';
import type { Size } from './measure';
import { openingOf } from './opening';
import type { NativeProps } from './specs/FlumeViewNativeComponent';
import type { FlumeProps, ViewabilityConfig } from './types';
import { ruleOf, type Watcher, watchersOf } from './viewability';

export type Warn = (message: string) => void;

export type ContentPadding = {
  top: number;
  left: number;
  bottom: number;
  right: number;
  // Fractions of the list width, one per edge. An edge has points or a fraction, never both.
  percent: { top: number; left: number; bottom: number; right: number };
  unsupported: string[];
};

// The flat props the native component takes, built from the public ones; the host props travel on their own.
export type FlatProps = Pick<
  NativeProps,
  | 'horizontal'
  | 'numColumns'
  | 'inverted'
  | 'contentPaddingTop'
  | 'contentPaddingLeft'
  | 'contentPaddingBottom'
  | 'contentPaddingRight'
  | 'paddingPercentTop'
  | 'paddingPercentLeft'
  | 'paddingPercentBottom'
  | 'paddingPercentRight'
  | 'contentBackgroundColor'
  | 'contentJustify'
  | 'growFooter'
  | 'contentGrows'
  | 'mainGap'
  | 'gridRowGap'
  | 'crossGap'
  | 'laneInsetStart'
  | 'laneInsetEnd'
  | 'estimatedItemSize'
  | 'listHeader'
  | 'pinsListHeader'
  | 'hidesPinnedOnScroll'
  | 'pinOffset'
  | 'listFooter'
  | 'listEmpty'
  | 'drawDistance'
  | 'initialScrollIndex'
  | 'initialViewPosition'
  | 'initialViewOffset'
  | 'initialScrollAtEnd'
  | 'initialOffset'
  | 'contentOffset'
  | 'masonry'
  | 'masonryInTurn'
  | 'separatorSize'
  | 'separatorColor'
  | 'separatorInsetStart'
  | 'separatorInsetEnd'
  | 'scrollEventThrottle'
  | 'emitScrollEvents'
  | 'emitContentSize'
  | 'emitStickyChange'
  | 'emitFirstVisible'
  | 'viewabilityConfigs'
  | 'endReachedThreshold'
  | 'startReachedThreshold'
  | 'refreshEnabled'
  | 'refreshing'
  | 'refreshColors'
  | 'refreshProgressViewOffset'
  | 'scrollEnabled'
  | 'nestedScrollEnabled'
  | 'overScrollMode'
  | 'decelerationRate'
  | 'pagingEnabled'
  | 'snapToInterval'
  | 'snapToOffsets'
  | 'snapToIndices'
  | 'snapToAlignment'
  | 'snapToStart'
  | 'snapToEnd'
  | 'disableIntervalMomentum'
  | 'showsVerticalScrollIndicator'
  | 'showsHorizontalScrollIndicator'
  | 'contentInset'
  | 'scrollIndicatorInsets'
  | 'contentInsetAdjustmentBehavior'
  | 'bounces'
  | 'alwaysBounceVertical'
  | 'scrollsToTop'
  | 'alwaysBounceHorizontal'
  | 'indicatorStyle'
  | 'directionalLockEnabled'
  | 'canCancelContentTouches'
  | 'scrollToOverflowEnabled'
  | 'automaticallyAdjustsScrollIndicatorInsets'
  | 'automaticallyAdjustKeyboardInsets'
  | 'persistentScrollbar'
  | 'fadingEdgeStart'
  | 'fadingEdgeEnd'
  | 'endFillColor'
  | 'scrollsChildToFocus'
  | 'refreshTintColor'
  | 'keyboardDismissMode'
  | 'keyboardShouldPersistTaps'
  | 'rowsPressable'
  | 'tellsPressed'
  | 'takesLongPress'
  | 'maintainVisibleContentPosition'
  | 'endFollow'
>;

const PADDING_KEYS = new Set([
  'padding',
  'paddingVertical',
  'paddingHorizontal',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingStart',
  'paddingEnd',
]);

const GAP_KEYS = new Set(['gap', 'rowGap', 'columnGap']);

const WRAPPER_KEYS = new Set([
  ...GAP_KEYS,
  'padding',
  'paddingHorizontal',
  'paddingLeft',
  'paddingRight',
  'paddingStart',
  'paddingEnd',
]);

function flatten(style: StyleProp<ViewStyle>, into: Record<string, unknown>): void {
  if (!style) return;
  if (Array.isArray(style)) {
    for (const entry of style) flatten(entry as StyleProp<ViewStyle>, into);
    return;
  }
  if (typeof style === 'object') Object.assign(into, style);
}

type Amount = { points: number; fraction: number };

const PERCENT = /^-?(\d+(\.\d+)?|\.\d+)%$/;

const JUSTIFY = new Set(['flex-start', 'center', 'flex-end']);

// Shorthands resolve as in React Native: padding, then the axis pairs, then each side. Start and end map to left and right.
// A percent stays a fraction of the list width, Yoga's base for every edge, and resolves where the width is known.
export function contentPadding(style: StyleProp<ViewStyle> | undefined): ContentPadding {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  const unsupported: string[] = [];
  const amount = (key: string): Amount | undefined => {
    const value = flat[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number') return { points: value, fraction: 0 };
    if (PADDING_KEYS.has(key) && typeof value === 'string' && PERCENT.test(value)) {
      return { points: 0, fraction: Number.parseFloat(value) / 100 };
    }
    unsupported.push(key);
    return undefined;
  };
  for (const key of Object.keys(flat)) {
    if (GAP_KEYS.has(key)) amount(key);
    else if (key === 'flexGrow') amount(key);
    else if (key === 'justifyContent') {
      if (!JUSTIFY.has(flat[key] as string)) unsupported.push(key);
    } else if (!PADDING_KEYS.has(key) && key !== 'backgroundColor') unsupported.push(key);
  }
  const none: Amount = { points: 0, fraction: 0 };
  const all = amount('padding') ?? none;
  const vertical = amount('paddingVertical') ?? all;
  const horizontal = amount('paddingHorizontal') ?? all;
  const top = amount('paddingTop') ?? vertical;
  const bottom = amount('paddingBottom') ?? vertical;
  const left = amount('paddingStart') ?? amount('paddingLeft') ?? horizontal;
  const right = amount('paddingEnd') ?? amount('paddingRight') ?? horizontal;
  return {
    top: top.points,
    left: left.points,
    bottom: bottom.points,
    right: right.points,
    percent: {
      top: top.fraction,
      left: left.fraction,
      bottom: bottom.fraction,
      right: right.fraction,
    },
    unsupported,
  };
}

// The list's own padding adds to contentContainerStyle's, and inverted flips it along the axis, as FlatList's transform does.
export function listPadding(
  props: Pick<FlumeProps<unknown>, 'style' | 'contentContainerStyle' | 'horizontal' | 'inverted'>,
): ContentPadding {
  const outer = contentPadding(props.style);
  const inner = contentPadding(props.contentContainerStyle);
  const summed = {
    top: outer.top + inner.top,
    left: outer.left + inner.left,
    bottom: outer.bottom + inner.bottom,
    right: outer.right + inner.right,
  };
  const percent = {
    top: outer.percent.top + inner.percent.top,
    left: outer.percent.left + inner.percent.left,
    bottom: outer.percent.bottom + inner.percent.bottom,
    right: outer.percent.right + inner.percent.right,
  };
  const flip = props.inverted !== true ? undefined : props.horizontal === true ? 'x' : 'y';
  const flipped = <T extends typeof summed>(edges: T): T => {
    if (flip === 'y') return { ...edges, top: edges.bottom, bottom: edges.top };
    if (flip === 'x') return { ...edges, left: edges.right, right: edges.left };
    return edges;
  };
  return { ...flipped(summed), percent: flipped(percent), unsupported: inner.unsupported };
}

export function hasHeight(style: StyleProp<ViewStyle> | undefined): boolean {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  return flat.height != null && flat.height !== 'auto';
}

// Whether the style shares out its parent's space, so a list that gets less than its content is done.
export function hasFlex(style: StyleProp<ViewStyle> | undefined): boolean {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  return typeof flat.flex === 'number' && flat.flex > 0;
}

// What the borders of the list's style take from its width and its height.
export function borderOf(style: StyleProp<ViewStyle> | undefined): Size {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  const all = numberOf(flat, 'borderWidth') ?? 0;
  const side = (...keys: string[]) => keys.map((key) => numberOf(flat, key)).find(isNumber) ?? all;
  return {
    width: side('borderStartWidth', 'borderLeftWidth') + side('borderEndWidth', 'borderRightWidth'),
    height: side('borderTopWidth') + side('borderBottomWidth'),
  };
}

// Whether the content's padding waits for the list's width.
export function hasPercent(
  props: Pick<FlumeProps<unknown>, 'style' | 'contentContainerStyle'>,
): boolean {
  return Object.values(listPadding(props).percent).some((fraction) => fraction !== 0);
}

const isNumber = (value: number | undefined) => value !== undefined;

// The list view's style: it clips its rows and fills its parent as FlatList does, unless it has a height, which FlatList grows past.
// With its rows in the flow, they run along the list as its content does.
export function listStyle(
  style: StyleProp<ViewStyle> | undefined,
  flow: 'row' | 'column' | null,
): ViewStyle {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  for (const key of PADDING_KEYS) delete flat[key];
  return {
    overflow: 'scroll',
    ...(hasHeight(style) ? undefined : { flexGrow: 1, flexShrink: 1 }),
    ...flat,
    ...(flow === null ? undefined : { ...ROWS_IN_FLOW, flexDirection: flow }),
  };
}

const ROWS_IN_FLOW: ViewStyle = {
  flexWrap: 'nowrap',
  alignItems: 'stretch',
  justifyContent: 'flex-start',
  gap: 0,
  rowGap: 0,
  columnGap: 0,
};

function contentBackground(style: StyleProp<ViewStyle> | undefined): ColorValue | undefined {
  const flat: Record<string, unknown> = {};
  flatten(style, flat);
  return flat.backgroundColor as ColorValue | undefined;
}

type Edges = { top: number; left: number; bottom: number; right: number };

// The padding in points once the list width is known. A percent counts as 0 before that.
export function resolvePadding(padding: ContentPadding, width: number): Edges {
  const base = width > 0 ? width : 0;
  return {
    top: padding.top + padding.percent.top * base,
    left: padding.left + padding.percent.left * base,
    bottom: padding.bottom + padding.percent.bottom * base,
    right: padding.right + padding.percent.right * base,
  };
}

export type Gaps = {
  mainGap: number;
  gridRowGap: number;
  crossGap: number;
  laneInsetStart: number;
  laneInsetEnd: number;
};

function numberOf(flat: Record<string, unknown>, key: string): number | undefined {
  const value = flat[key];
  return typeof value === 'number' ? value : undefined;
}

// FlatList's meanings: the content gap spaces every pair of rows, the column wrapper's spaces a grid row's columns.
// A masonry list has no such rows, so there it spaces the items of a column too.
export function gapsOf<T>(
  props: Pick<FlumeProps<T>, 'contentContainerStyle' | 'columnWrapperStyle' | 'masonry'>,
  horizontal: boolean,
  numColumns: number,
  warn: Warn = () => {},
): Gaps {
  const content: Record<string, unknown> = {};
  flatten(props.contentContainerStyle, content);
  // Yoga reads a negative gap as 0.
  const mainGap = Math.max(
    0,
    numberOf(content, horizontal ? 'columnGap' : 'rowGap') ?? numberOf(content, 'gap') ?? 0,
  );
  const wrapper: Record<string, unknown> = {};
  flatten(props.columnWrapperStyle, wrapper);
  const none = { mainGap, gridRowGap: 0, crossGap: 0, laneInsetStart: 0, laneInsetEnd: 0 };
  if (Object.keys(wrapper).length === 0) return none;
  if (horizontal || numColumns <= 1) {
    warn('columnWrapperStyle applies to grids only (numColumns above 1); ignored');
    return none;
  }
  const unsupported = Object.keys(wrapper).filter(
    (key) => !WRAPPER_KEYS.has(key) || numberOf(wrapper, key) === undefined,
  );
  const all = numberOf(wrapper, 'padding');
  if (all !== undefined && all !== 0) unsupported.push('the vertical part of padding');
  if (unsupported.length > 0) {
    warn(
      `columnWrapperStyle supports gap, columnGap, rowGap and horizontal padding only; ignored: ${unsupported.join(', ')}`,
    );
  }
  const across = numberOf(wrapper, 'paddingHorizontal') ?? all ?? 0;
  return {
    mainGap,
    gridRowGap: Math.max(
      0,
      numberOf(wrapper, 'rowGap') ??
        (props.masonry === true ? numberOf(wrapper, 'gap') : undefined) ??
        0,
    ),
    crossGap: Math.max(0, numberOf(wrapper, 'columnGap') ?? numberOf(wrapper, 'gap') ?? 0),
    laneInsetStart: numberOf(wrapper, 'paddingStart') ?? numberOf(wrapper, 'paddingLeft') ?? across,
    laneInsetEnd: numberOf(wrapper, 'paddingEnd') ?? numberOf(wrapper, 'paddingRight') ?? across,
  };
}

// FlatList takes exactly one threshold; with both, the item one wins and development warns.
function viewability(
  config: ViewabilityConfig | undefined,
  warn: Warn,
): ViewabilityConfig | undefined {
  if (config === undefined) return undefined;
  if (
    config.itemVisiblePercentThreshold === undefined ||
    config.viewAreaCoveragePercentThreshold === undefined
  )
    return config;
  warn(
    'viewabilityConfig takes exactly one of itemVisiblePercentThreshold and viewAreaCoveragePercentThreshold; using itemVisiblePercentThreshold',
  );
  const { viewAreaCoveragePercentThreshold: _ignored, ...rest } = config;
  return rest;
}

// Every field the three anchoring shapes can carry. The others are ignored.
type AnchoringFields = {
  disabled?: boolean;
  autoscrollToTopThreshold?: number | null;
  autoscrollToBottomThreshold?: number;
  animateAutoScrollToBottom?: boolean;
  startRenderingFromBottom?: boolean;
  data?: boolean;
  size?: boolean;
};

// Whether the list holds the rows on the screen when its data changes, and not its offset.
export function holdsRows<T>(given: FlumeProps<T>['maintainVisibleContentPosition']): boolean {
  if (typeof given !== 'object' || given === null) return given !== false;
  const config: AnchoringFields = given;
  return config.disabled !== true && !(config.data === false && config.size === false);
}

// Codegen structs read an unset member as 0 on iOS, so every field goes out, and -1 means no threshold.
function anchoring<T>(
  given: FlumeProps<T>['maintainVisibleContentPosition'],
  inverted: boolean,
): NonNullable<FlatProps['maintainVisibleContentPosition']> {
  const config: AnchoringFields = typeof given === 'object' && given !== null ? given : {};
  return {
    disabled: !holdsRows(given),
    // An inverted list's top threshold is the end follow's, see follow().
    autoscrollToTopThreshold: inverted ? -1 : (config.autoscrollToTopThreshold ?? -1),
    autoscrollToBottomThreshold: config.autoscrollToBottomThreshold ?? -1,
    animateAutoScrollToBottom: config.animateAutoScrollToBottom !== false,
    startRenderingFromBottom: config.startRenderingFromBottom === true,
  };
}

type FollowFields = NonNullable<FlatProps['endFollow']>;

const FOLLOW_OFF: FollowFields = {
  enabled: false,
  thresholdViewports: -1,
  thresholdPoints: -1,
  animateAppend: false,
  onData: true,
  appendOnly: false,
  onItemLayout: true,
  onComponentLayout: true,
  onViewport: true,
};

// One config from LegendList's maintainScrollAtEnd, else FlashList's bottom threshold, else an inverted top threshold.
function follow<T>(props: SettledProps<T>, warn: Warn): FollowFields {
  const given = props.maintainVisibleContentPosition;
  const config: AnchoringFields = typeof given === 'object' && given !== null ? given : {};
  const bottom = config.autoscrollToBottomThreshold ?? -1;
  // React Native counts the top threshold from the content start, the visual bottom of an inverted list.
  const top = props.inverted === true ? config.autoscrollToTopThreshold : undefined;
  const hasTop = typeof top === 'number' && top >= 0;
  const atEnd = props.maintainScrollAtEnd;
  if (atEnd) {
    if (bottom >= 0) warn('maintainScrollAtEnd takes precedence over autoscrollToBottomThreshold');
    if (hasTop) warn('maintainScrollAtEnd takes precedence over autoscrollToTopThreshold');
    const options = atEnd === true ? {} : atEnd;
    const on = 'on' in options ? options.on : undefined;
    return {
      ...FOLLOW_OFF,
      enabled: true,
      thresholdViewports: props.maintainScrollAtEndThreshold ?? 0.1,
      animateAppend: options.animated === true,
      // LegendList's on.dataChange follows every change, on.dataAppend alone the appends only.
      ...('on' in options && {
        onData: on?.dataChange === true,
        appendOnly: on?.dataChange !== true && on?.dataAppend === true,
        onItemLayout: on?.itemLayout === true,
        onComponentLayout: on?.footerLayout === true,
        onViewport: on?.layout === true,
      }),
    };
  }
  if (bottom >= 0) {
    if (hasTop) warn('autoscrollToBottomThreshold takes precedence over autoscrollToTopThreshold');
    return {
      ...FOLLOW_OFF,
      enabled: true,
      thresholdViewports: bottom,
      animateAppend: config.animateAutoScrollToBottom !== false,
    };
  }
  if (hasTop) return { ...FOLLOW_OFF, enabled: true, thresholdPoints: top, animateAppend: true };
  return FOLLOW_OFF;
}

// Whether the items keep their own height, each under the shortest column.
export const isMasonry = (props: {
  masonry?: boolean;
  numColumns?: number;
  horizontal?: boolean | null;
}): boolean => props.masonry === true && !props.horizontal && (props.numColumns ?? 1) > 1;

// Snap points in the order native searches them. A value no list can reach is dropped.
function snapping<T>(
  props: SettledProps<T>,
  masonry: boolean,
): Pick<
  FlatProps,
  | 'pagingEnabled'
  | 'snapToInterval'
  | 'snapToOffsets'
  | 'snapToIndices'
  | 'snapToAlignment'
  | 'snapToStart'
  | 'snapToEnd'
  | 'disableIntervalMomentum'
> {
  const interval = props.snapToInterval ?? 0;
  // The items of a masonry list make no rows to rest on, so its pages are the viewport's.
  const byRow = props.pagingEnabled === true && !interval && !props.snapToOffsets?.length;
  return {
    pagingEnabled: props.pagingEnabled === true,
    snapToInterval: interval > 0 && Number.isFinite(interval) ? interval : 0,
    snapToOffsets: (props.snapToOffsets ?? []).filter(Number.isFinite).sort((a, b) => a - b),
    snapToIndices: masonry ? [] : ascendingIndices(props.snapToIndices),
    snapToAlignment: (masonry && byRow ? null : props.snapToAlignment) ?? 'none',
    snapToStart: props.snapToStart !== false,
    snapToEnd: props.snapToEnd !== false,
    disableIntervalMomentum: props.disableIntervalMomentum === true,
  };
}

// React Native's constants: normal is 0.998 and fast 0.99.
function decelerationRate(rate: 'normal' | 'fast' | number | undefined): number {
  if (rate === 'fast') return 0.99;
  if (rate === undefined || rate === 'normal') return 0.998;
  return rate;
}

// A coordinate that is not a finite number goes to native as 0, as the opening reads it.
function finiteOffset(
  offset: Readonly<{ x: number; y: number }> | null | undefined,
): { x: number; y: number } | undefined {
  if (offset == null) return undefined;
  const finite = (value: number) => (Number.isFinite(value) ? value : 0);
  return { x: finite(offset.x), y: finite(offset.y) };
}

// Each index once, none negative, ascending.
export function ascendingIndices(indices: readonly number[] | undefined): number[] {
  return [...new Set(indices ?? [])].filter((index) => index >= 0).sort((a, b) => a - b);
}

export type Refresh = {
  onRefresh?: () => void;
  refreshing: boolean;
  colors?: ReadonlyArray<ColorValue>;
  tintColor?: ColorValue;
  progressViewOffset: number;
  // RefreshControl's enabled, which turns pull to refresh off on Android.
  enabled: boolean;
};

// As in VirtualizedList, a RefreshControl element replaces the list's own, so its props win.
export function refreshOf<T>(props: FlumeProps<T>): Refresh {
  const control = props.refreshControl;
  if (isValidElement<RefreshControlProps>(control)) {
    const given = control.props;
    return {
      onRefresh: given.onRefresh ?? undefined,
      refreshing: given.refreshing === true,
      colors: given.colors,
      tintColor: given.tintColor,
      progressViewOffset: given.progressViewOffset ?? 0,
      enabled: given.enabled !== false,
    };
  }
  return {
    onRefresh: props.onRefresh ?? undefined,
    refreshing: props.refreshing === true,
    colors: control?.colors,
    tintColor: control?.tintColor,
    progressViewOffset: props.progressViewOffset ?? control?.progressViewOffset ?? 0,
    enabled: true,
  };
}

const HANDLERS = [
  'renderCell',
  'renderSeparatorCell',
  'renderItem',
  'keyExtractor',
  'getItemType',
  'onPress',
  'onLongPress',
  'onPressIn',
  'onPressOut',
  'onScroll',
  'onScrollBeginDrag',
  'onScrollEndDrag',
  'onMomentumScrollBegin',
  'onMomentumScrollEnd',
  'onScrollToTop',
  'onChangeStickyIndex',
  'onStickyHeaderChange',
  'onLoad',
  'onContentSizeChange',
  'onViewableItemsChanged',
  'onFirstVisibleItemChanged',
  'onEndReached',
  'onStartReached',
  'onRefresh',
  'onLayout',
] as const;

// Props that FlashList and LegendList type as nullable, where null means not given.
const NULLABLE = [
  ...HANDLERS,
  'stickyHeaderIndices',
  'horizontal',
  'inverted',
  'viewabilityConfig',
  'viewabilityConfigCallbackPairs',
  'onEndReachedThreshold',
  'onStartReachedThreshold',
  'refreshing',
] as const;

type Nullable = (typeof NULLABLE)[number];

// Functions and components, which plain JavaScript turns off with `condition && value`, as FlatList allows.
const SKIPPED_WHEN_FALSY = [
  ...HANDLERS,
  'ListHeaderComponent',
  'ListFooterComponent',
  'ListEmptyComponent',
  'ItemSeparatorComponent',
  'ListItemComponent',
  'CellRendererComponent',
] as const;

export type SettledProps<T> = Omit<
  FlumeProps<T>,
  | 'data'
  | 'initialScrollIndex'
  | 'initialScrollIndexParams'
  | 'initialScrollAtEnd'
  | 'initialScrollOffset'
  | Nullable
> & {
  data: readonly T[];
  initialScrollIndex?: number;
  initialScrollAtEnd?: boolean;
  initialViewPosition?: number;
  initialViewOffset?: number;
  initialOffset?: number;
} & { [K in Nullable]?: NonNullable<FlumeProps<T>[K]> };

const EMPTY: readonly never[] = [];

// FlatList takes anything with a length, so each array-like keeps the one array made from it.
const copies = new WeakMap<object, readonly unknown[]>();

function arrayOf<T>(data: ArrayLike<T> | null | undefined): readonly T[] {
  // Nothing too for false, from data={loaded && items}.
  if (!data) return EMPTY;
  if (Array.isArray(data)) return data;
  if (typeof data !== 'object') return Array.from(data);
  const copy = copies.get(data) ?? Array.from(data);
  copies.set(data, copy);
  return copy as readonly T[];
}

const OPENING_KEYS = [
  'initialScrollIndex',
  'initialScrollIndexParams',
  'initialScrollAtEnd',
  'initialScrollOffset',
  'initialViewPosition',
  'initialViewOffset',
] as const;

// The one length FlatList's getItemLayout gives its rows, less what Flume puts between them. Rows that differ have none.
function lengthFromLayout<T>(props: FlumeProps<T>, data: readonly T[]): number | undefined {
  const { getItemLayout } = props;
  const horizontal = props.horizontal === true;
  // The offsets of a masonry list do not follow each other.
  if (isMasonry(props)) return undefined;
  const columns = horizontal ? 1 : Math.max(1, props.numColumns ?? 1);
  const last = Math.ceil(data.length / columns) - 1;
  if (typeof getItemLayout !== 'function' || last < 0) return undefined;
  const first = getItemLayout(data, 0);
  let length = first.length;
  if (last > 0) {
    const distance = getItemLayout(data, 1).offset - first.offset;
    // A few rows on the way too, since rows that differ can still end where equal ones would.
    for (const row of new Set([1, last >> 2, last >> 1, last])) {
      const layout = getItemLayout(data, row);
      const strays = Math.abs(layout.offset - first.offset - distance * row) > 0.5;
      if (strays || Math.abs(layout.length - first.length) > 0.5) return undefined;
    }
    const between = gapsOf(props, horizontal, columns).mainGap + (props.separator?.size ?? 0);
    length = distance - between;
  }
  return length > 0 && Number.isFinite(length) ? length : undefined;
}

// The props in one shape: data defaulted, nulls removed, the opening settled. Unchanged props pass as is.
export function settleProps<T>(props: FlumeProps<T>): SettledProps<T> {
  const initial = props.initialScrollIndex;
  const measures = props.getItemLayout != null && props.estimatedItemSize == null;
  if (
    !measures &&
    Array.isArray(props.data) &&
    (props.numColumns === undefined ||
      (Number.isInteger(props.numColumns) && props.numColumns > 0)) &&
    (initial === undefined || (typeof initial === 'number' && initial !== 0)) &&
    props.initialScrollIndexParams == null &&
    props.initialScrollAtEnd == null &&
    props.initialScrollOffset == null &&
    props.contentOffset == null &&
    NULLABLE.every((key) => props[key] !== null) &&
    SKIPPED_WHEN_FALSY.every((key) => props[key] === undefined || Boolean(props[key]))
  ) {
    return props as SettledProps<T>;
  }
  const data = arrayOf(props.data);
  const opening = openingOf(props, data.length);
  const settled: Record<string, unknown> = { ...props, data };
  // A width that is not known yet gives none, and native counts on one.
  if (props.numColumns !== undefined)
    settled.numColumns = Math.max(1, Math.floor(props.numColumns) || 1);
  if (measures) settled.estimatedItemSize = lengthFromLayout(props, data);
  // Settled props settle to themselves.
  delete settled.getItemLayout;
  for (const key of OPENING_KEYS) delete settled[key];
  if (opening.kind === 'end') settled.initialScrollAtEnd = true;
  if (opening.kind === 'index') {
    settled.initialScrollIndex = opening.index;
    settled.initialViewPosition = opening.viewPosition;
    settled.initialViewOffset = opening.viewOffset;
  }
  if (opening.kind === 'offset') settled.initialOffset = opening.offset;
  for (const key of NULLABLE) {
    if (settled[key] == null) delete settled[key];
  }
  for (const key of SKIPPED_WHEN_FALSY) {
    if (!settled[key]) delete settled[key];
  }
  return settled as SettledProps<T>;
}

// FlatList's flexGrow content: justifyContent places short content, and a footer with flex takes the slack.
function contentGrowth<T>(
  props: SettledProps<T>,
): Pick<FlatProps, 'contentJustify' | 'growFooter' | 'contentGrows'> {
  const content: Record<string, unknown> = {};
  flatten(props.contentContainerStyle, content);
  const grows = typeof content.flexGrow === 'number' && content.flexGrow > 0;
  // LegendList's alignItemsAtEnd places short content at the end without a growing footer.
  // FlatList's content container fills the viewport with flexGrow, LegendList's with alignItemsAtEnd.
  const contentGrows = grows || props.alignItemsAtEnd === true;
  if (!grows)
    return {
      contentJustify: props.alignItemsAtEnd ? 'end' : 'start',
      growFooter: false,
      contentGrows,
    };
  const footer: Record<string, unknown> = {};
  flatten(props.ListFooterComponentStyle, footer);
  // Yoga takes an explicit flexGrow, 0 included, before the flex shorthand.
  const grow = typeof footer.flexGrow === 'number' ? footer.flexGrow : footer.flex;
  const justify = content.justifyContent ?? (props.alignItemsAtEnd ? 'flex-end' : undefined);
  return {
    contentJustify: justify === 'center' ? 'center' : justify === 'flex-end' ? 'end' : 'start',
    growFooter: props.ListFooterComponent != null && typeof grow === 'number' && grow > 0,
    contentGrows,
  };
}
// ScrollView's: one length for both edges or one for each, where nothing under 0 fades.
function fadingEdges(
  length: FlumeProps<unknown>['fadingEdgeLength'],
): Pick<FlatProps, 'fadingEdgeStart' | 'fadingEdgeEnd'> {
  const { start, end } = length instanceof Object ? length : { start: length, end: length };
  return { fadingEdgeStart: Math.max(0, start ?? 0), fadingEdgeEnd: Math.max(0, end ?? 0) };
}

export function nativeProps<T>(
  given: FlumeProps<T>,
  warn: Warn,
  watching?: readonly Watcher<T>[],
): FlatProps {
  const props = settleProps(given);
  const watchers = watching ?? watchersOf(props, []);
  const refresh = refreshOf(props);
  const horizontal = props.horizontal === true;
  let numColumns = props.numColumns ?? 1;
  if (horizontal && numColumns > 1) {
    warn('numColumns does not support horizontal; using one column');
    numColumns = 1;
  }
  const masonry = isMasonry(props);
  if (props.masonry === true && !masonry) warn('masonry needs numColumns above 1');
  if (masonry) {
    const { separator, ItemSeparatorComponent, renderSeparatorCell, snapToIndices } = props;
    if (separator != null || ItemSeparatorComponent != null || renderSeparatorCell != null) {
      warn('a masonry list draws no separators, use gap in columnWrapperStyle to space its items');
    }
    if (snapToIndices != null) warn('snapToIndices does nothing in a masonry list');
  }
  const initial = props.initialScrollIndex;
  if (initial !== undefined && props.data.length > 0 && initial >= props.data.length) {
    warn(
      `initialScrollIndex ${initial} is past the ${props.data.length} items; scrolling to the end`,
    );
  }
  const pinned = props.stickyListHeader === true;
  if (pinned && props.inverted === true) {
    warn('stickyListHeader does nothing in an inverted list, whose header is at the bottom');
  }
  if (props.stickyHeaderConfig?.backdropComponent != null) {
    warn('stickyHeaderConfig.backdropComponent does not work in Flume yet');
  }
  if (props.stickyHeaderHiddenOnScroll === true && props.inverted === true) {
    warn('stickyHeaderHiddenOnScroll does nothing in an inverted list');
  }
  const padding = listPadding(props);
  if (padding.unsupported.length > 0) {
    warn(
      `contentContainerStyle supports padding, gaps, backgroundColor, flexGrow and justifyContent only; ignored: ${padding.unsupported.join(', ')}`,
    );
  }
  return {
    ...gapsOf(props, horizontal, numColumns, warn),
    horizontal,
    numColumns,
    inverted: props.inverted === true,
    contentPaddingTop: padding.top,
    contentPaddingLeft: padding.left,
    contentPaddingBottom: padding.bottom,
    contentPaddingRight: padding.right,
    paddingPercentTop: padding.percent.top,
    paddingPercentLeft: padding.percent.left,
    paddingPercentBottom: padding.percent.bottom,
    paddingPercentRight: padding.percent.right,
    contentBackgroundColor: contentBackground(props.contentContainerStyle),
    ...contentGrowth(props),
    estimatedItemSize: props.estimatedItemSize ?? -1,
    listHeader: props.ListHeaderComponent != null,
    pinsListHeader: pinned && props.inverted !== true,
    hidesPinnedOnScroll: props.stickyHeaderHiddenOnScroll === true && props.inverted !== true,
    pinOffset: Math.max(0, props.stickyHeaderConfig?.offset ?? 0),
    listFooter: props.ListFooterComponent != null,
    listEmpty: props.ListEmptyComponent != null,
    drawDistance: props.drawDistance ?? -1,
    initialScrollIndex: props.initialScrollIndex ?? -1,
    initialViewPosition: props.initialViewPosition ?? 0,
    initialViewOffset: props.initialViewOffset ?? 0,
    initialScrollAtEnd: props.initialScrollAtEnd === true,
    initialOffset: props.initialOffset ?? -1,
    contentOffset: finiteOffset(props.contentOffset),
    masonry,
    masonryInTurn: masonry && props.optimizeItemArrangement === false,
    separatorSize: masonry ? 0 : (props.separator?.size ?? 0),
    separatorColor: props.separator?.color,
    separatorInsetStart: props.separator?.insetStart ?? 0,
    separatorInsetEnd: props.separator?.insetEnd ?? 0,
    scrollEventThrottle: props.scrollEventThrottle ?? 16,
    emitScrollEvents:
      props.onScroll !== undefined ||
      props.onScrollBeginDrag !== undefined ||
      props.onScrollEndDrag !== undefined ||
      props.onMomentumScrollBegin !== undefined ||
      props.onMomentumScrollEnd !== undefined,
    emitContentSize: props.onContentSizeChange != null,
    emitStickyChange: props.onChangeStickyIndex != null || props.onStickyHeaderChange != null,
    emitFirstVisible: props.onFirstVisibleItemChanged != null,
    viewabilityConfigs: watchers.map(({ id, viewabilityConfig }) => ({
      ...ruleOf(viewability(viewabilityConfig ?? undefined, warn)),
      id,
    })),
    endReachedThreshold: props.onEndReachedThreshold ?? 2,
    startReachedThreshold: props.onStartReachedThreshold ?? 2,
    refreshEnabled: refresh.enabled && refresh.onRefresh !== undefined,
    refreshing: refresh.refreshing,
    refreshColors: refresh.colors,
    refreshProgressViewOffset: refresh.progressViewOffset,
    scrollEnabled: props.scrollEnabled !== false,
    nestedScrollEnabled: props.nestedScrollEnabled === true,
    overScrollMode: props.overScrollMode ?? 'auto',
    decelerationRate: decelerationRate(props.decelerationRate),
    ...snapping(props, masonry),
    showsVerticalScrollIndicator: props.showsVerticalScrollIndicator !== false,
    showsHorizontalScrollIndicator: props.showsHorizontalScrollIndicator !== false,
    contentInset: props.contentInset,
    scrollIndicatorInsets: props.scrollIndicatorInsets,
    contentInsetAdjustmentBehavior: props.contentInsetAdjustmentBehavior ?? 'never',
    bounces: props.bounces !== false,
    alwaysBounceVertical: props.alwaysBounceVertical ?? !horizontal,
    scrollsToTop: props.scrollsToTop ?? !horizontal,
    alwaysBounceHorizontal: props.alwaysBounceHorizontal ?? horizontal,
    indicatorStyle: props.indicatorStyle ?? 'default',
    directionalLockEnabled: props.directionalLockEnabled === true,
    canCancelContentTouches: props.canCancelContentTouches !== false,
    scrollToOverflowEnabled: props.scrollToOverflowEnabled === true,
    automaticallyAdjustsScrollIndicatorInsets:
      props.automaticallyAdjustsScrollIndicatorInsets !== false,
    automaticallyAdjustKeyboardInsets: props.automaticallyAdjustKeyboardInsets === true,
    persistentScrollbar: props.persistentScrollbar === true,
    ...fadingEdges(props.fadingEdgeLength),
    endFillColor: props.endFillColor,
    scrollsChildToFocus: props.scrollsChildToFocus !== false,
    refreshTintColor: refresh.tintColor,
    keyboardDismissMode: props.keyboardDismissMode ?? 'none',
    keyboardShouldPersistTaps: props.keyboardShouldPersistTaps ?? 'never',
    rowsPressable: props.onPress !== undefined || props.onLongPress !== undefined,
    takesLongPress: props.onLongPress != null,
    tellsPressed: props.onPressIn !== undefined || props.onPressOut !== undefined,
    maintainVisibleContentPosition: anchoring(
      props.maintainVisibleContentPosition,
      props.inverted === true,
    ),
    endFollow: follow(props, warn),
  };
}
