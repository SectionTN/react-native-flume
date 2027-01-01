import type {
  ComponentClass,
  ComponentRef,
  ComponentType,
  ExoticComponent,
  ReactElement,
  ReactNode,
  Ref,
} from 'react';
import type {
  AccessibilityRole,
  AccessibilityState,
  ColorValue,
  Insets,
  KeyboardEvent,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  RefreshControlProps,
  ScrollViewProps,
  StyleProp,
  View,
  ViewProps,
  ViewStyle,
} from 'react-native';
import type { GetItemLayout, IgnoredProps } from './foreign';
import type { GetFixedItemSize } from './lengths';
import type { OverrideItemLayout } from './spans';

export type StickyHeaderConfig = {
  offset?: number;
  // Accepted for code written for the other lists. Flume pins natively and draws a pinned header once.
  useNativeDriver?: boolean;
  hideRelatedCell?: boolean;
  backdropComponent?: unknown;
};

export type CellDimension = number | `${number}%`;
// Yoga takes auto on these keys only, as React Native does.
export type CellAutoDimension = CellDimension | 'auto';

export type CellFontWeight =
  | 'normal'
  | 'bold'
  | '100'
  | '200'
  | '300'
  | '400'
  | '500'
  | '600'
  | '700'
  | '800'
  | '900'
  | 100
  | 200
  | 300
  | 400
  | 500
  | 600
  | 700
  | 800
  | 900;

// Every key is the React Native name with the React Native meaning, in dp.
export type CellStyle = {
  flex?: number;
  flexDirection?: 'row' | 'column' | 'row-reverse' | 'column-reverse';
  flexWrap?: 'wrap' | 'nowrap' | 'wrap-reverse';
  justifyContent?:
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  alignItems?: 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline';
  alignSelf?: 'auto' | 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline';
  alignContent?:
    | 'flex-start'
    | 'flex-end'
    | 'center'
    | 'stretch'
    | 'space-between'
    | 'space-around'
    | 'space-evenly';
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: CellAutoDimension;
  width?: CellAutoDimension;
  height?: CellAutoDimension;
  minWidth?: CellDimension;
  minHeight?: CellDimension;
  maxWidth?: CellDimension;
  maxHeight?: CellDimension;
  aspectRatio?: number;
  margin?: CellAutoDimension;
  marginTop?: CellAutoDimension;
  marginBottom?: CellAutoDimension;
  marginLeft?: CellAutoDimension;
  marginRight?: CellAutoDimension;
  marginStart?: CellAutoDimension;
  marginEnd?: CellAutoDimension;
  marginHorizontal?: CellAutoDimension;
  marginVertical?: CellAutoDimension;
  padding?: CellDimension;
  paddingTop?: CellDimension;
  paddingBottom?: CellDimension;
  paddingLeft?: CellDimension;
  paddingRight?: CellDimension;
  paddingStart?: CellDimension;
  paddingEnd?: CellDimension;
  paddingHorizontal?: CellDimension;
  paddingVertical?: CellDimension;
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  position?: 'absolute' | 'relative';
  top?: CellDimension;
  left?: CellDimension;
  right?: CellDimension;
  bottom?: CellDimension;
  start?: CellDimension;
  end?: CellDimension;
  display?: 'flex' | 'none';
  overflow?: 'visible' | 'hidden';
  direction?: 'inherit' | 'ltr' | 'rtl';
  backgroundColor?: string;
  opacity?: number;
  transform?: ViewStyle['transform'];
  transformOrigin?: ViewStyle['transformOrigin'];
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomLeftRadius?: number;
  borderBottomRightRadius?: number;
  borderWidth?: number;
  borderColor?: string;
  borderTopWidth?: number;
  borderRightWidth?: number;
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  borderTopColor?: string;
  borderRightColor?: string;
  borderBottomColor?: string;
  borderLeftColor?: string;
  shadowColor?: string;
  shadowOpacity?: number;
  shadowRadius?: number;
  shadowOffset?: { width: number; height: number };
  elevation?: number;
  color?: string;
  fontSize?: number;
  fontWeight?: CellFontWeight;
  fontFamily?: string;
  fontStyle?: 'normal' | 'italic';
  lineHeight?: number;
  letterSpacing?: number;
  textAlign?: 'auto' | 'left' | 'right' | 'center' | 'justify';
  textDecorationLine?: 'none' | 'underline' | 'line-through' | 'underline line-through';
  // Android: where the text sits in a box taller than it.
  textAlignVertical?: 'auto' | 'top' | 'center' | 'bottom';
  verticalAlign?: 'auto' | 'top' | 'middle' | 'bottom';
  numberOfLines?: number;
  ellipsizeMode?: 'tail';
};

// What `require` returns for an image of the app is a number. A size in the source counts where the style has none.
export type CellImageSource =
  | string
  | number
  | { uri: string; headers?: Record<string, string>; width?: number; height?: number };

// A condition can leave its place empty, as in React: `sold && cell.text('Sold')`.
export type CellChild = CellNode | null | undefined | false;

export type CellNode = {
  type: 'view' | 'text' | 'image' | 'pressable' | 'native' | 'react';
  style?: CellStyle;
  children?: CellChild[];
  text?: string | readonly CellTextPiece[];
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  source?: CellImageSource;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  tintColor?: string;
  id?: string;
  pressedOpacity?: number;
  hitSlop?: number | Insets;
  pressRetentionOffset?: number | Insets;
  delayPressIn?: number;
  delayLongPress?: number;
  android_ripple?: CellRipple | null;
  // Of a native view: the name its library registered, and the props its native side takes. Of a React part: the number cellPart gave it.
  name?: string;
  part?: number;
  props?: object;
  key?: string;
} & CellAccessibilityProps;

// React Native's props of the same names, for a screen reader and for tests.
export type CellAccessibilityProps = {
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityHint?: string;
  // iOS: a photo keeps its colors when Smart Invert is on.
  accessibilityIgnoresInvertColors?: boolean;
  accessibilityState?: AccessibilityState;
};

export type CellTextNode = CellNode & { type: 'text' };

// A part of a text: words, or a cell.text with a look of its own, which keeps what it does not set from the text around it.
export type CellTextPiece = string | number | CellTextNode | null | undefined | false;

export type CellTextOptions = CellAccessibilityProps & {
  allowFontScaling?: boolean;
  // The most the system font size can scale the text. Less than 1 is no limit, as in React Native.
  maxFontSizeMultiplier?: number;
  // Makes the text a link, also one inside another text: a press calls the list's onPress and onLongPress with this id.
  id?: string;
  // iOS: a link turns grey while it is pressed, unless this is true.
  suppressHighlighting?: boolean;
  // How far past a link a finger that is down can go and still press it, as on a pressable.
  pressRetentionOffset?: number | Insets;
};

export type CellImageProps = CellStyle &
  CellAccessibilityProps & {
    source: CellImageSource;
    resizeMode?: CellNode['resizeMode'];
    tintColor?: string;
  };

export type CellPressableProps = CellStyle &
  CellAccessibilityProps & {
    id: string;
    pressedOpacity?: number;
    // How far past its box it takes a touch, on every side or per side.
    hitSlop?: number | Insets;
    // How much further than that a finger that is down can go and still press it. React Native's 20, and 30 below, without it.
    pressRetentionOffset?: number | Insets;
    // How long a finger is down before it is a press, and then a long press, in ms: 0 and 500 without them.
    delayPressIn?: number;
    delayLongPress?: number;
    // Android's ripple, as on Pressable. The pressable no longer dims there, unless pressedOpacity is given too.
    android_ripple?: CellRipple | null;
  };

// The keys of Pressable's android_ripple, with a color as text.
export type CellRipple = {
  color?: string;
  borderless?: boolean;
  radius?: number;
  foreground?: boolean;
  alpha?: number;
};

export type PressInfo<T> = { item: T; index: number; id?: string };

// biome-ignore lint/suspicious/noExplicitAny: React Native's default
export type ViewToken<T = any> = {
  item: T;
  key: string;
  index: number;
  isViewable: boolean;
  // FlashList's: when the list reported the item, in milliseconds as Date.now() counts them.
  timestamp: number;
};

export type ViewabilityConfig = {
  // LegendList's name for one of several, so a pair is known again when the pairs change.
  id?: string;
  itemVisiblePercentThreshold?: number;
  viewAreaCoveragePercentThreshold?: number;
  minimumViewTime?: number;
  waitForInteraction?: boolean;
};

// biome-ignore lint/suspicious/noExplicitAny: React Native's default
export type OnViewableItemsChangedInfo<T = any> = {
  viewableItems: ViewToken<T>[];
  changed: ViewToken<T>[];
};

// biome-ignore lint/suspicious/noExplicitAny: React Native's default
export type OnViewableItemsChanged<T = any> =
  | ((info: OnViewableItemsChangedInfo<T>) => void)
  | null;

// biome-ignore lint/suspicious/noExplicitAny: React Native's default
export type ViewabilityConfigCallbackPair<T = any> = {
  viewabilityConfig?: ViewabilityConfig | null;
  onViewableItemsChanged?: OnViewableItemsChanged<T>;
};

// biome-ignore lint/suspicious/noExplicitAny: React Native's default
export type ViewabilityConfigCallbackPairs<T = any> = ViewabilityConfigCallbackPair<T>[];

// ScrollView's own scroll methods, for code written against a ScrollView ref. scrollTo moves along the list's axis.
export type ScrollResponder = {
  // ScrollView still takes the deprecated scrollTo(y, x, animated) form.
  scrollTo(
    params?: number | { x?: number; y?: number; animated?: boolean },
    deprecatedX?: number,
    deprecatedAnimated?: boolean,
  ): void;
  scrollToEnd(params?: { animated?: boolean }): Promise<void>;
  flashScrollIndicators(): void;
  getScrollableNode(): unknown;
  getNativeScrollRef(): NativeScrollRef | null;
};

// The native list view, with ScrollView's methods on it.
export type NativeScrollRef = ComponentRef<typeof View> &
  ScrollResponder & { getScrollResponder(): ScrollResponder };

// scrollToIndex is exact for worklet rows; the last two members serve Animated and Reanimated, which read them by name.
// A scroll resolves once the list rests after it, or when a drag, a newer scroll or an unmount ends it first.
// The members FlatList's, FlashList's and LegendList's refs share, so a ref typed for any of them fits the ref prop.
// Method syntax and returns of void keep each list's own signatures assignable.
export type ListRef<T> = {
  scrollToIndex(params: {
    index: number;
    animated?: boolean;
    viewPosition?: number;
    viewOffset?: number;
  }): void;
  scrollToOffset(params: { offset: number; animated?: boolean }): void;
  scrollToEnd(params?: { animated?: boolean }): void;
  scrollToItem(params: {
    item: T;
    animated?: boolean;
    viewOffset?: number;
    viewPosition?: number;
  }): void;
  flashScrollIndicators(): void;
  getNativeScrollRef(): unknown;
  getScrollResponder(): unknown;
  getScrollableNode(): unknown;
};

export type ItemLayout = { x: number; y: number; width: number; height: number };

// Lengths and positions are in dp along the scroll axis, and the first and last row in view are -1 for none.
export type ListState<T = unknown> = {
  data: readonly T[];
  start: number;
  end: number;
  scroll: number;
  scrollLength: number;
  contentLength: number;
  distanceFromEnd: number;
  isAtStart: boolean;
  isAtEnd: boolean;
  indexByKey: (key: string) => number | undefined;
  positionAtIndex: (index: number) => number | undefined;
  positionByKey: (key: string) => number | undefined;
  sizeAtIndex: (index: number) => number | undefined;
};

export type FlumeRef<T = unknown> = {
  scrollToIndex(params: {
    index: number;
    animated?: boolean;
    viewPosition?: number;
    viewOffset?: number;
  }): Promise<void>;
  scrollToOffset(params: { offset: number; animated?: boolean }): Promise<void>;
  scrollToEnd(params?: { animated?: boolean }): Promise<void>;
  // The item is found by identity in the current data. One that is not there resolves at once.
  scrollToItem(params: {
    item: T;
    animated?: boolean;
    viewOffset?: number;
    viewPosition?: number;
  }): Promise<void>;
  // LegendList's: finds the row by its key, and follows it when new data moves it on the way. Without it, resolves at once.
  scrollToKey(params: {
    key: string;
    animated?: boolean;
    viewOffset?: number;
    viewPosition?: number;
  }): Promise<void>;
  // LegendList's: stops a scroll or a fling where the list is, and its Promise resolves.
  cancelScroll(): void;
  scrollToTop(params?: { animated?: boolean }): Promise<void>;
  // LegendList's: scrolls only when the row is not fully in view, to the edge it is past.
  scrollIndexIntoView(params: {
    index: number;
    animated?: boolean;
    viewOffset?: number;
  }): Promise<void>;
  scrollItemIntoView(params: { item: T; animated?: boolean; viewOffset?: number }): Promise<void>;
  // FlashList's: where a row is, from where the first one starts. Undefined before the first layout and out of range.
  getLayout(index: number): ItemLayout | undefined;
  getFirstVisibleIndex(): number;
  computeVisibleIndices(): { startIndex: number; endIndex: number };
  getAbsoluteLastScrollOffset(): number;
  getFirstItemOffset(): number;
  getWindowSize(): { width: number; height: number };
  getChildContainerDimensions(): { width: number; height: number };
  // LegendList's: where the list is at this moment, with functions that look a row up.
  getState(): ListState<T>;
  // Reaches the list's own native props, such as scrollEnabled.
  setNativeProps(props: object): void;
  // FlatList's: starts viewability under waitForInteraction, as a drag does.
  recordInteraction(): void;
  flashScrollIndicators(): void;
  getScrollResponder(): ScrollResponder;
  getNativeScrollRef(): NativeScrollRef | null;
  getScrollableNode(): unknown;
  getAnimatableRef(): unknown;
};

// FlashList v2 shape, on by default. The top threshold is in points, the bottom one in viewports.
export type MaintainVisibleContentPosition = {
  disabled?: boolean;
  autoscrollToTopThreshold?: number;
  autoscrollToBottomThreshold?: number;
  animateAutoScrollToBottom?: boolean;
  startRenderingFromBottom?: boolean;
};

// FlatList's shape. Flume anchors on the first visible row whatever minIndexForVisible says.
export type FlatListAnchoring = {
  minIndexForVisible: number;
  autoscrollToTopThreshold?: number | null;
};

// LegendList's shape. Flume has one switch for both, and does not call shouldRestorePosition.
export type LegendListAnchoring<T> = {
  data?: boolean;
  size?: boolean;
  shouldRestorePosition?: (item: T, index: number, data: readonly T[]) => boolean;
};

// LegendList's. Without on every trigger follows, with it only the ones set to true. Growth never animates.
export type MaintainScrollAtEndOptions = {
  animated?: boolean;
  on?: {
    dataChange?: boolean;
    // Only additions that keep every earlier key in order.
    dataAppend?: boolean;
    footerLayout?: boolean;
    itemLayout?: boolean;
    layout?: boolean;
  };
};

export type ScrollHandler = (event: NativeSyntheticEvent<NativeScrollEvent>) => void;

// FlatList's: highlight and unhighlight reach this row's separator and the one before it.
export type Separators = {
  highlight: () => void;
  unhighlight: () => void;
  updateProps: (select: 'leading' | 'trailing', newProps: object) => void;
};

// FlashList's render info; a pinned copy of a sticky row renders with the StickyHeader target.
export type CellInfo<T> = {
  item: T;
  index: number;
  target: 'Cell' | 'StickyHeader';
  extraData?: unknown;
  separators: Separators;
  // LegendList's fields: the data of the render that last drew the row, and the item's type.
  data: readonly T[];
  type: string;
};

export type ReactCell<T> = (info: CellInfo<T>) => ReactNode;

// What cellPart returns and cell.react takes.
export type CellPart = { readonly part: number };

// What a React part of a worklet row gets, the component given to cellPart.
export type CellPartProps<T> = { item: T; index: number; extraData?: unknown };

// FlatList's CellRendererComponent props; it wraps a React row and its separator inside the row's cell.
export type CellRendererProps<T> = {
  cellKey: string;
  index: number;
  item: T;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
};

// What ItemSeparatorComponent gets: FlatList's props and FlashList's trailingItem.
export type SeparatorProps<T> = {
  leadingItem: T;
  trailingItem: T | undefined;
  highlighted: boolean;
} & Record<string, unknown>;

// What renderSeparatorCell gets: the row above it and the row below, undefined when that row is a React row.
export type SeparatorCellInfo<T> = {
  leadingItem: T;
  trailingItem: T | undefined;
};

// What renderScrollComponent is given: the props of the list and the component that draws it.
export type ScrollComponentProps = ScrollViewProps & {
  // biome-ignore lint/suspicious/noExplicitAny: each library types this prop after the scroll view it was made for
  ScrollViewComponent: any;
};

export type FlumeOwnProps<T> = {
  data: Readonly<ArrayLike<T>> | null | undefined;
  renderCell?: ((item: T, index: number) => CellNode) | null;
  // A worklet that draws the separator under each worklet row but the last grid row. Null draws none.
  renderSeparatorCell?: ((info: SeparatorCellInfo<T>) => CellNode | null) | null;
  // The React renderer for every type without a worklet cell or a reactCells entry.
  renderItem?: ReactCell<T> | null;
  // React renderers by item type; they take precedence over renderCell.
  reactCells?: Record<string, ReactCell<T>>;
  // Draws the rows of renderItem as cells where it can, from the same components. The others stay React rows.
  nativeRows?: boolean;
  keyExtractor?: ((item: T, index: number) => string) | null;
  getItemType?: ((item: T, index: number) => string | number | null | undefined) | null;
  extraData?: unknown;
  itemAnimations?: boolean;
  onPress?: ((info: PressInfo<T>) => void) | null;
  onLongPress?: ((info: PressInfo<T>) => void) | null;
  // A finger goes down on a worklet row or a pressable in it, and lets go or leaves it. After a press, onPress comes first.
  onPressIn?: ((info: PressInfo<T>) => void) | null;
  onPressOut?: ((info: PressInfo<T>) => void) | null;
  style?: StyleProp<ViewStyle>;
  horizontal?: boolean | null;
  numColumns?: number;
  // Set layout.span for an item that takes more than one column. Asked once per item when data, extraData or this changes.
  overrideItemLayout?: OverrideItemLayout<T> | null;
  // Items keep their own height and go under the shortest column of a grid.
  masonry?: boolean;
  // With false, the items of a masonry list go to the columns in turn, from left to right.
  optimizeItemArrangement?: boolean;
  inverted?: boolean | null;
  // Padding, and gap with rowGap or columnGap between every pair of rows. Other keys warn in development.
  contentContainerStyle?: StyleProp<ViewStyle>;
  // A grid row's gap or columnGap between its columns, its horizontal padding, and rowGap between grid rows.
  columnWrapperStyle?: StyleProp<ViewStyle>;
  // The length in dp a row takes until it measures; else the mean of its type's measured rows, or 50 before any.
  estimatedItemSize?: number;
  // FlatList's. The list knows where the rows are before they render, and a row that measures another length keeps its own.
  getItemLayout?: GetItemLayout<T> | null;
  // LegendList's, for the same: a row's length in dp, undefined for one to measure. It wins over getItemLayout.
  getFixedItemSize?: GetFixedItemSize<T> | null;
  // How far past the viewport, in dp, cells are bound ahead; the default is one viewport.
  drawDistance?: number;
  // Opens with this row at the top. The object form also places it by FlatList's viewPosition and viewOffset.
  initialScrollIndex?:
    | number
    | { index: number; viewOffset?: number; viewPosition?: number }
    | null;
  // FlashList's: its viewOffset scrolls that many dp further, moving the opening row up.
  initialScrollIndexParams?: { viewOffset?: number } | null;
  // LegendList's: opens at the end of the content, before any index or offset.
  initialScrollAtEnd?: boolean | null;
  // LegendList's: with a number initialScrollIndex, that row's viewOffset in dp, alone the offset the list opens at.
  initialScrollOffset?: number | null;
  // ScrollView's: the list opens at this offset in dp, before any index, and moves there whenever it changes.
  contentOffset?: Readonly<{ x: number; y: number }> | null;
  // A native line between consecutive rows, inset along the cross axis from the start and end edges.
  separator?: { size: number; color?: string; insetStart?: number; insetEnd?: number };
  // Drawn inside a React row's cell after the row, before it when inverted; none in the last grid row.
  ItemSeparatorComponent?: ComponentType<SeparatorProps<T>> | ReactElement | null;
  // FlatList's: takes the renderItem info as props and wins over renderItem; an element renders as given.
  ListItemComponent?: ComponentType<CellInfo<T>> | ReactElement | null;
  // Wraps each React row and its separator inside the row's cell; worklet rows have no React host.
  CellRendererComponent?: ComponentType<CellRendererProps<T>> | null;
  // Data indices, as FlashList counts them; FlatList counts the header too.
  stickyHeaderIndices?: readonly number[] | null;
  // FlashList's: the pinned item's index and the one before it, -1 for none.
  onChangeStickyIndex?: ((current: number, previous: number) => void) | null;
  // LegendList's: the item that became the pinned one.
  onStickyHeaderChange?: ((info: { index: number; item: T }) => void) | null;
  // LegendList's: the first row with a part in view, when it is another one or has another index.
  onFirstVisibleItemChanged?: ((info: { index: number; item: T; key: string }) => void) | null;
  // Keeps the ListHeaderComponent at the list's start once the rows scroll past it. Sticky rows pin under it.
  stickyListHeader?: boolean;
  // Pinned headers leave with the rows on the way down and come back on the way up.
  stickyHeaderHiddenOnScroll?: boolean;
  // FlashList's and LegendList's. offset is how far from the start of the list headers pin, in dp.
  stickyHeaderConfig?: StickyHeaderConfig;
  // Rows around the data; the empty one shows instead of the data while it is empty, filling the viewport.
  ListHeaderComponent?: ComponentType<object> | ReactElement | null;
  ListFooterComponent?: ComponentType<object> | ReactElement | null;
  ListEmptyComponent?: ComponentType<object> | ReactElement | null;
  // Each wraps its component in a View with this style.
  ListHeaderComponentStyle?: StyleProp<ViewStyle> | null;
  ListFooterComponentStyle?: StyleProp<ViewStyle> | null;
  ListEmptyComponentStyle?: StyleProp<ViewStyle> | null;
  // The ScrollView events with the ScrollView payload; contentOffset counts from the content start, and from the left in a horizontal
  // list that starts on the right, as in FlatList.
  onScroll?: ScrollHandler | null;
  onScrollBeginDrag?: ScrollHandler | null;
  onScrollEndDrag?: ScrollHandler | null;
  onMomentumScrollBegin?: ScrollHandler | null;
  onMomentumScrollEnd?: ScrollHandler | null;
  // iOS: after the status bar tap scrolled the list to its top.
  onScrollToTop?: ScrollHandler | null;
  // Once, when every row in view has its content, and at once without data. The time counts from the first render.
  onLoad?: ((info: { elapsedTimeInMs: number }) => void) | null;
  // The content container's width and height, as ScrollView reports them, on the first layout and on every change.
  onContentSizeChange?: ((width: number, height: number) => void) | null;
  scrollEventThrottle?: number;
  onViewableItemsChanged?: OnViewableItemsChanged<T>;
  viewabilityConfig?: ViewabilityConfig | null;
  // Each calls back by its own config, next to onViewableItemsChanged. They can change at any time.
  viewabilityConfigCallbackPairs?: readonly ViewabilityConfigCallbackPair<T>[] | null;
  onEndReached?: ((info: { distanceFromEnd: number }) => void) | null;
  onEndReachedThreshold?: number | null;
  onStartReached?: ((info: { distanceFromStart: number }) => void) | null;
  onStartReachedThreshold?: number | null;
  // Another library's scroll component around the list. It has to render the ScrollViewComponent it is given.
  renderScrollComponent?:
    | ComponentClass<ScrollViewProps>
    | ExoticComponent<ScrollComponentProps>
    | ((props: ScrollComponentProps) => ReactNode);
  refreshing?: boolean | null;
  onRefresh?: (() => void) | null;
  // A RefreshControl element, or the spinner style alone (tintColor on iOS, colors on Android).
  refreshControl?:
    | ReactElement<RefreshControlProps>
    | { tintColor?: ColorValue; colors?: ReadonlyArray<ColorValue>; progressViewOffset?: number }
    | null;
  // FlatList's: the spinner's offset for the refresh control onRefresh makes.
  progressViewOffset?: number;
  scrollEnabled?: boolean;
  nestedScrollEnabled?: boolean;
  overScrollMode?: 'auto' | 'always' | 'never';
  decelerationRate?: 'normal' | 'fast' | number;
  // Stops the list on a page after each swipe: the viewport, or one row when snapToAlignment is set.
  pagingEnabled?: boolean;
  // The distance between the places the list can stop at.
  snapToInterval?: number;
  // Offsets the list can stop at, counted as scrollToOffset counts them.
  snapToOffsets?: ReadonlyArray<number>;
  // Data indices of the rows the list can stop at.
  snapToIndices?: ReadonlyArray<number>;
  // Where a row or an interval rests in the viewport, start by default. Alone it does nothing, as on ScrollView.
  snapToAlignment?: 'start' | 'center' | 'end';
  // With snapToOffsets or snapToIndices, false scrolls freely before the first one or after the last one.
  snapToStart?: boolean;
  snapToEnd?: boolean;
  // Stops at the next snap point however hard the swipe is.
  disableIntervalMomentum?: boolean;
  showsVerticalScrollIndicator?: boolean;
  showsHorizontalScrollIndicator?: boolean;
  // iOS only, as on ScrollView.
  contentInset?: Insets;
  scrollIndicatorInsets?: Insets;
  contentInsetAdjustmentBehavior?: 'automatic' | 'scrollableAxes' | 'never' | 'always';
  bounces?: boolean;
  alwaysBounceVertical?: boolean;
  // The status bar tap scrolls to the top. On by default for a vertical list only, since iOS turns it off for every
  // scroll view when two have it.
  scrollsToTop?: boolean;
  // On by default for a horizontal list.
  alwaysBounceHorizontal?: boolean;
  indicatorStyle?: 'default' | 'black' | 'white';
  directionalLockEnabled?: boolean;
  canCancelContentTouches?: boolean;
  // scrollToOffset and the scroll responder's scrollTo may go past the content edges.
  scrollToOverflowEnabled?: boolean;
  automaticallyAdjustsScrollIndicatorInsets?: boolean;
  // iOS only: the list ends above the keyboard, and an input being typed in stays in view.
  automaticallyAdjustKeyboardInsets?: boolean;
  // Android only: the scroll bar stays instead of fading.
  persistentScrollbar?: boolean;
  // Android only, in dp: the rows fade out toward the start and the end of the list.
  fadingEdgeLength?: number | { start: number; end: number };
  // Android only: the color of the space that the rows leave in a list longer than them.
  endFillColor?: ColorValue;
  // Android only: whether an input that takes the focus scrolls into view.
  scrollsChildToFocus?: boolean;
  // interactive is iOS only.
  keyboardDismissMode?: 'none' | 'on-drag' | 'interactive';
  keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
  // As on ScrollView, from React Native's Keyboard events while a handler is given.
  onKeyboardWillShow?: ((event: KeyboardEvent) => void) | null;
  onKeyboardWillHide?: ((event: KeyboardEvent) => void) | null;
  onKeyboardDidShow?: ((event: KeyboardEvent) => void) | null;
  onKeyboardDidHide?: ((event: KeyboardEvent) => void) | null;
  // LegendList's: content shorter than the list sits at its end, as justifyContent flex-end places it.
  alignItemsAtEnd?: boolean;
  // FlashList's and LegendList's refs to the scroll view, which get the scroll responder.
  scrollViewRef?: Ref<unknown>;
  refScrollView?: Ref<unknown>;
  // false turns anchoring off. FlatList and LegendList objects map onto the same switch and top threshold.
  maintainVisibleContentPosition?:
    | boolean
    | MaintainVisibleContentPosition
    | FlatListAnchoring
    | LegendListAnchoring<T>
    | null;
  // LegendList's: a list resting near its visual bottom stays there as rows arrive or grow, until a drag away or a scroll elsewhere.
  maintainScrollAtEnd?: boolean | MaintainScrollAtEndOptions;
  // How near, in viewports. Defaults to 0.1.
  maintainScrollAtEndThreshold?: number;
  onLayout?: ((event: LayoutChangeEvent) => void) | null;
  testID?: string;
  accessibilityLabel?: string;
};

export type FlumeProps<T> = FlumeOwnProps<T> &
  IgnoredProps &
  Omit<ViewProps, keyof FlumeOwnProps<T> | keyof IgnoredProps | 'children'>;

// How SectionList scrolls to a row, whose index it looks up again each time the scroll is sent.
export type RowScroll = Omit<Parameters<FlumeRef['scrollToIndex']>[0], 'index'> & {
  // Fresh in the frame of the call, when the place counts. Later the row it named does, wherever new data put it.
  at: (fresh: boolean) => number;
  // Lands it under the header that pins above it, when one does.
  belowHeader: boolean;
  // What a warning calls it.
  place: string;
};

// What SectionList tells the list it draws on, not for apps.
// stage: 0 it started to load, 1 it is there, 2 it failed.
export type CellImageNews = Readonly<{
  key: string;
  id: string;
  stage: number;
  width: number;
  height: number;
  error: string;
}>;

// Where the finger of a press is, as React Native's touches say it. Only for the rows that nativeRows draws.
export type PressPoint = Readonly<{
  pageX: number;
  pageY: number;
  locationX: number;
  locationY: number;
}>;

export type CellLayoutNews = Readonly<{
  key: string;
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}>;

export type CellTextLinesNews = Readonly<{ key: string; id: string; lines: readonly number[] }>;

export type FlumeInternals<T = never> = {
  // How many rows to render before native asks, for a list that knows it.
  openingRows?: number;
  // False when the keys of this data can name other rows than before.
  stableKeys?: boolean;
  // The renderer does not read a row's index, so a row that only moved keeps what it drew.
  indexFree?: boolean;
  // What native compares and gets for a row, in place of the row.
  nativeItem?: (row: T) => unknown;
  // What the types that renderCell draws start with. renderItem draws the others.
  nativePrefix?: string;
  // Rows that draw no separator after them, ascending.
  separatorBreaks?: readonly number[];
  // What native gets for a row is its tree already, so no renderCell runs for it.
  itemsAreTrees?: boolean;
  // Only the rows that are a pressable themselves take presses.
  pressesById?: boolean;
  // Hears what becomes of the images in the rows that have an id.
  onCellImage?: (news: CellImageNews) => void;
  // Hears the frame of the views in the rows that have a layoutId.
  onCellLayout?: (news: CellLayoutNews) => void;
  // Hears the lines of the texts in the rows that have a linesId.
  onCellTextLines?: (news: CellTextLinesNews) => void;
  // Hands over what reaches the separators, for rows drawn outside of the list.
  giveLinks?: (links: import('./separators').SeparatorLinks) => void;
  // Gives a part of a row what its component takes.
  // biome-ignore lint/suspicious/noExplicitAny: each part is typed by the rows it is in
  partOver?: (component: ComponentType<any>) => ComponentType<CellPartProps<T>>;
  // Gets the native view with the methods of a ScrollView, for a scroll component around the list.
  hostRef?: Ref<unknown>;
};

export type ListRenderItem<T> = ReactCell<T>;
export type ListRenderItemInfo<T> = CellInfo<T>;
