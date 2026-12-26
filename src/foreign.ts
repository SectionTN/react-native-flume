import type { ComponentType, ExoticComponent, ReactElement, ReactNode } from 'react';
import type { ScrollViewProps, ViewProps } from 'react-native';
import type { FlumeInternals, FlumeOwnProps, FlumeProps } from './types';

// Taken from a method, whose parameters compare both ways: FlatList's own type has no null in data.
export type GetItemLayout<T> = {
  layout(
    data: Readonly<ArrayLike<T>> | null | undefined,
    index: number,
  ): { length: number; offset: number; index: number };
}['layout'];

// The names other lists use to tune their JS rendering, accepted so their code type-checks.
export type IgnoredProps<T> = {
  /** @deprecated Flume lays rows out natively and does not use this. */
  initialNumToRender?: number | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  maxToRenderPerBatch?: number | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  updateCellsBatchingPeriod?: number | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  windowSize?: number | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  removeClippedSubviews?: boolean | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  disableVirtualization?: boolean | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  debug?: boolean | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  strictMode?: boolean | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  onScrollToIndexFailed?:
    | ((info: {
        index: number;
        highestMeasuredFrameIndex: number;
        averageItemLength: number;
      }) => void)
    | null;
  /** @deprecated Flume lays rows out natively and does not use this. */
  automaticallyAdjustContentInsets?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  bouncesZoom?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  maximumZoomScale?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  minimumZoomScale?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  pinchGestureEnabled?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  zoomScale?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  centerContent?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  disableScrollViewPanResponder?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  scrollPerfTag?: string;
  /** @deprecated Flume lays rows out natively and does not use this. */
  maxItemsInRecyclePool?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  onCommitLayoutEffect?: () => void;
  /** @deprecated Flume lays rows out natively and does not use this. */
  alwaysRender?: object;
  /** @deprecated Flume lays rows out natively and does not use this. */
  estimatedListSize?: { height: number; width: number };
  /** @deprecated Flume lays rows out natively and does not use this. */
  estimatedHeaderSize?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  getFixedItemSize?: (item: T, index: number, type: string | undefined) => number | undefined;
  /** @deprecated Flume lays rows out natively and does not use this. */
  contentInsetEndAdjustment?: number;
  /** @deprecated Flume lays rows out natively and does not use this. */
  experimental_hideItemsUntilMeasured?: boolean;
  /** @deprecated Flume lays rows out natively and does not use this. */
  recycleItems?: boolean;
  /** @deprecated Flume draws its first rows at once and does not use this. */
  showImmediately?: boolean;
  /** @deprecated Flume cannot use this. See the migration guide. */
  renderScrollComponent?:
    | ComponentType<ScrollViewProps>
    | ExoticComponent<ScrollViewProps>
    | ((props: ScrollViewProps) => ReactElement | null);
  /** @deprecated Flume cannot use this. See the migration guide. */
  StickyHeaderComponent?: unknown;
  /** @deprecated Flume cannot use this. See the migration guide. */
  overrideProps?: object;
  /** @deprecated Flume cannot use this. See the migration guide. */
  innerViewRef?: unknown;
  /** @deprecated Flume cannot use this. See the migration guide. */
  useWindowScroll?: boolean;
  /** @deprecated Flume renders its rows from data and does not use this. */
  children?: ReactNode;
};

export const IGNORED_KEYS = [
  'initialNumToRender',
  'maxToRenderPerBatch',
  'updateCellsBatchingPeriod',
  'windowSize',
  'removeClippedSubviews',
  'disableVirtualization',
  'debug',
  'strictMode',
  'onScrollToIndexFailed',
  'automaticallyAdjustContentInsets',
  'bouncesZoom',
  'maximumZoomScale',
  'minimumZoomScale',
  'pinchGestureEnabled',
  'zoomScale',
  'centerContent',
  'disableScrollViewPanResponder',
  'scrollPerfTag',
  'maxItemsInRecyclePool',
  'onCommitLayoutEffect',
  'alwaysRender',
  'estimatedListSize',
  'estimatedHeaderSize',
  'getFixedItemSize',
  'contentInsetEndAdjustment',
  'experimental_hideItemsUntilMeasured',
  'recycleItems',
  'showImmediately',
  'renderScrollComponent',
  'StickyHeaderComponent',
  'overrideProps',
  'innerViewRef',
  'useWindowScroll',
  'children',
] as const satisfies readonly (keyof IgnoredProps<unknown>)[];

export const OWN_KEYS = [
  'data',
  'renderCell',
  'renderSeparatorCell',
  'renderItem',
  'reactCells',
  'keyExtractor',
  'getItemType',
  'extraData',
  'itemAnimations',
  'onPress',
  'onLongPress',
  'style',
  'horizontal',
  'numColumns',
  'inverted',
  'contentContainerStyle',
  'columnWrapperStyle',
  'estimatedItemSize',
  'getItemLayout',
  'drawDistance',
  'initialScrollIndex',
  'initialScrollIndexParams',
  'initialScrollAtEnd',
  'initialScrollOffset',
  'contentOffset',
  'separator',
  'ItemSeparatorComponent',
  'ListItemComponent',
  'CellRendererComponent',
  'stickyHeaderIndices',
  'stickyListHeader',
  'ListHeaderComponent',
  'ListFooterComponent',
  'ListEmptyComponent',
  'ListHeaderComponentStyle',
  'ListFooterComponentStyle',
  'ListEmptyComponentStyle',
  'onScroll',
  'onScrollBeginDrag',
  'onScrollEndDrag',
  'onMomentumScrollBegin',
  'onMomentumScrollEnd',
  'onScrollToTop',
  'onLoad',
  'onChangeStickyIndex',
  'onStickyHeaderChange',
  'onContentSizeChange',
  'scrollEventThrottle',
  'onViewableItemsChanged',
  'viewabilityConfig',
  'viewabilityConfigCallbackPairs',
  'onEndReached',
  'onEndReachedThreshold',
  'onStartReached',
  'onStartReachedThreshold',
  'refreshing',
  'onRefresh',
  'refreshControl',
  'progressViewOffset',
  'scrollEnabled',
  'nestedScrollEnabled',
  'overScrollMode',
  'decelerationRate',
  'pagingEnabled',
  'snapToInterval',
  'snapToOffsets',
  'snapToIndices',
  'snapToAlignment',
  'snapToStart',
  'snapToEnd',
  'disableIntervalMomentum',
  'showsVerticalScrollIndicator',
  'showsHorizontalScrollIndicator',
  'contentInset',
  'scrollIndicatorInsets',
  'contentInsetAdjustmentBehavior',
  'bounces',
  'alwaysBounceVertical',
  'scrollsToTop',
  'alwaysBounceHorizontal',
  'indicatorStyle',
  'directionalLockEnabled',
  'canCancelContentTouches',
  'scrollToOverflowEnabled',
  'automaticallyAdjustsScrollIndicatorInsets',
  'automaticallyAdjustKeyboardInsets',
  'persistentScrollbar',
  'fadingEdgeLength',
  'endFillColor',
  'scrollsChildToFocus',
  'keyboardDismissMode',
  'keyboardShouldPersistTaps',
  'onKeyboardWillShow',
  'onKeyboardWillHide',
  'onKeyboardDidShow',
  'onKeyboardDidHide',
  'alignItemsAtEnd',
  'overrideItemLayout',
  'scrollViewRef',
  'refScrollView',
  'maintainVisibleContentPosition',
  'maintainScrollAtEnd',
  'maintainScrollAtEndThreshold',
  'onLayout',
  'testID',
  'accessibilityLabel',
] as const satisfies readonly (keyof FlumeOwnProps<unknown>)[];

// Fails to compile when an own prop is missing from OWN_KEYS, so it cannot leak to the native view.
const everyOwnKey: [Exclude<keyof FlumeOwnProps<unknown>, (typeof OWN_KEYS)[number]>] extends [
  never,
]
  ? true
  : never = true;
void everyOwnKey;

// Fails to compile when an ignored prop is missing from IGNORED_KEYS, so it cannot leak to the native view either.
const everyIgnoredKey: [
  Exclude<keyof IgnoredProps<unknown>, (typeof IGNORED_KEYS)[number]>,
] extends [never]
  ? true
  : never = true;
void everyIgnoredKey;

// What another list does with these, Flume does not do yet.
const MISSING = [
  'stickyHeaderHiddenOnScroll',
  'invertStickyHeaders',
  'experimental_endDraggingSensitivityMultiplier',
  'masonry',
  'optimizeItemArrangement',
  'stickyHeaderConfig',
  'anchoredEndSpace',
  'dataKey',
  'dataVersion',
  'itemsAreEqual',
  'rtl',
  'onReady',
  'onItemSizeChanged',
  'onMetricsChange',
  'onFirstVisibleItemChanged',
  'onUserScroll',
  'experimental_adaptiveRender',
  'renderScrollComponent',
  'StickyHeaderComponent',
  'automaticallyAdjustContentInsets',
  'maximumZoomScale',
  'minimumZoomScale',
  'zoomScale',
  'centerContent',
  'onCommitLayoutEffect',
  'alwaysRender',
  'contentInsetEndAdjustment',
  'overrideProps',
  'innerViewRef',
  'useWindowScroll',
] as const;

export function missingProps(props: object): string[] {
  return MISSING.filter((name) => Boolean((props as Record<string, unknown>)[name]));
}

const UNNEEDED = IGNORED_KEYS.filter((name) => !(MISSING as readonly string[]).includes(name));
const told = new Set<string>();

// The props a list was given and has no use for, with the unused ones it names, each one once in an app.
export function unneededProps(props: object, unused: readonly string[] = []): string[] {
  const names = [...UNNEEDED, ...unused].filter(
    (name) => (props as Record<string, unknown>)[name] != null && !told.has(name),
  );
  for (const name of names) told.add(name);
  return names;
}

const INTERNAL_KEYS = [
  'stableKeys',
  'indexFree',
  'nativeItem',
  'nativePrefix',
  'separatorBreaks',
] as const satisfies readonly (keyof FlumeInternals)[];
const NOT_HOST = new Set<string>([...OWN_KEYS, ...IGNORED_KEYS, ...MISSING, ...INTERNAL_KEYS]);

// The plain view props a list may carry (nativeID, pointerEvents, accessibility), for the native view.
export function hostProps<T>(props: FlumeProps<T>): ViewProps {
  const host: Record<string, unknown> = {};
  for (const key in props) {
    if (!NOT_HOST.has(key)) host[key] = (props as Record<string, unknown>)[key];
  }
  return host as ViewProps;
}
