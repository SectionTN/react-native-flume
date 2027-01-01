import type * as React from 'react';
import type { CodegenTypes, ColorValue, HostComponent, ViewProps } from 'react-native';
import { codegenNativeCommands, codegenNativeComponent } from 'react-native';

// A press on a row: the pressable id is '' for a press on the cell outside any pressable.
export type PressEvent = Readonly<{
  index: CodegenTypes.Int32;
  key: string;
  id: string;
  // Where the finger is, on the page and in the pressed view, as React Native's touches say it.
  pageX: CodegenTypes.Double;
  pageY: CodegenTypes.Double;
  locationX: CodegenTypes.Double;
  locationY: CodegenTypes.Double;
  // On the end of a touch whose press comes right after it.
  pressNext: boolean;
}>;

// The ScrollView shape in dp, so Reanimated's useAnimatedScrollHandler reads it unchanged.
export type ScrollEvent = Readonly<{
  contentOffset: Readonly<{ x: CodegenTypes.Double; y: CodegenTypes.Double }>;
  contentSize: Readonly<{ width: CodegenTypes.Double; height: CodegenTypes.Double }>;
  layoutMeasurement: Readonly<{ width: CodegenTypes.Double; height: CodegenTypes.Double }>;
  contentInset: Readonly<{
    top: CodegenTypes.Double;
    left: CodegenTypes.Double;
    bottom: CodegenTypes.Double;
    right: CodegenTypes.Double;
  }>;
  velocity: Readonly<{ x: CodegenTypes.Double; y: CodegenTypes.Double }>;
}>;

export type ViewabilityEvent = Readonly<{
  // Of the config it answers.
  id: CodegenTypes.Int32;
  viewable: { index: CodegenTypes.Int32; key: string; isViewable: boolean }[];
  changed: { index: CodegenTypes.Int32; key: string; isViewable: boolean }[];
}>;

// The whole slot table, since Fabric replaces a queued event of the same type. cellWidth is -1 off a grid, width
// (the list's) -1 before layout.
export type SlotsEvent = Readonly<{
  slots: {
    slot: CodegenTypes.Int32;
    kind: CodegenTypes.Int32;
    key: string;
    index: CodegenTypes.Int32;
    bound: boolean;
    minMain: CodegenTypes.Double;
    placeWidth: CodegenTypes.Double;
    placeHeight: CodegenTypes.Double;
  }[];
  jsSeen: CodegenTypes.Int32;
  cellWidth: CodegenTypes.Double;
  width: CodegenTypes.Double;
}>;

export interface NativeProps extends ViewProps {
  storeId?: CodegenTypes.WithDefault<CodegenTypes.Int32, 0>;
  itemAnimations?: CodegenTypes.WithDefault<boolean, true>;
  horizontal?: CodegenTypes.WithDefault<boolean, false>;
  numColumns?: CodegenTypes.WithDefault<CodegenTypes.Int32, 1>;
  inverted?: CodegenTypes.WithDefault<boolean, false>;
  contentPaddingTop?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  contentPaddingLeft?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  contentPaddingBottom?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  contentPaddingRight?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  // Fractions of the list width, added to the padding in dp above.
  paddingPercentTop?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  paddingPercentLeft?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  paddingPercentBottom?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  paddingPercentRight?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  // With contentContainerStyle flexGrow: where short content sits, and whether the footer takes the slack.
  contentJustify?: CodegenTypes.WithDefault<'start' | 'center' | 'end', 'start'>;
  growFooter?: CodegenTypes.WithDefault<boolean, false>;
  contentGrows?: CodegenTypes.WithDefault<boolean, false>;
  // Paints the content and its padding, and scrolls with it.
  contentBackgroundColor?: ColorValue;
  // In dp: between every pair of rows, then between grid rows, then between columns.
  mainGap?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  gridRowGap?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  crossGap?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  // A grid's data rows, inside the content padding across the scroll axis.
  laneInsetStart?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  laneInsetEnd?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  estimatedItemSize?: CodegenTypes.WithDefault<CodegenTypes.Double, -1>;
  listHeader?: CodegenTypes.WithDefault<boolean, false>;
  // Keeps the header at the list's start once the rows scroll past it.
  pinsListHeader?: CodegenTypes.WithDefault<boolean, false>;
  hidesPinnedOnScroll?: CodegenTypes.WithDefault<boolean, false>;
  // How far from the list's start headers pin, in dp.
  pinOffset?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  listFooter?: CodegenTypes.WithDefault<boolean, false>;
  listEmpty?: CodegenTypes.WithDefault<boolean, false>;
  // In dp; -1 means one viewport.
  drawDistance?: CodegenTypes.WithDefault<CodegenTypes.Double, -1>;
  // The length a list without a height asks its parent for, -1 for a list with one.
  fitLength?: CodegenTypes.WithDefault<CodegenTypes.Double, -1>;
  // The data rows that length is for, so native reports another one only once it shows the same rows.
  fitCount?: CodegenTypes.WithDefault<CodegenTypes.Int32, -1>;
  initialScrollIndex?: CodegenTypes.WithDefault<CodegenTypes.Int32, -1>;
  initialViewPosition?: CodegenTypes.WithDefault<CodegenTypes.Float, 0>;
  // In dp, subtracted as FlatList does.
  initialViewOffset?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  initialScrollAtEnd?: CodegenTypes.WithDefault<boolean, false>;
  // In dp along the list axis, -1 when the list does not open at an offset.
  initialOffset?: CodegenTypes.WithDefault<CodegenTypes.Double, -1>;
  // ScrollView's contentOffset in dp: the list moves there whenever it changes after it opened.
  contentOffset?: Readonly<{ x: CodegenTypes.Double; y: CodegenTypes.Double }>;
  separatorSize?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  separatorColor?: ColorValue;
  separatorInsetStart?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  separatorInsetEnd?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  scrollEventThrottle?: CodegenTypes.WithDefault<CodegenTypes.Double, 16>;
  // Scroll events reach JS only when a handler is set; drag and momentum events are per gesture.
  emitScrollEvents?: CodegenTypes.WithDefault<boolean, false>;
  emitContentSize?: CodegenTypes.WithDefault<boolean, false>;
  masonry?: CodegenTypes.WithDefault<boolean, false>;
  masonryInTurn?: CodegenTypes.WithDefault<boolean, false>;
  // Another one says that the spans JS sent last belong to this commit, whose views are in by now.
  spansToken?: CodegenTypes.WithDefault<CodegenTypes.Int32, 0>;
  emitStickyChange?: CodegenTypes.WithDefault<boolean, false>;
  emitFirstVisible?: CodegenTypes.WithDefault<boolean, false>;
  // The data's row count while onLoad waits for those rows to show, or -1.
  loadCount?: CodegenTypes.WithDefault<CodegenTypes.Int32, -1>;
  // In viewports, as FlatList counts them.
  endReachedThreshold?: CodegenTypes.WithDefault<CodegenTypes.Double, 2>;
  startReachedThreshold?: CodegenTypes.WithDefault<CodegenTypes.Double, 2>;
  refreshEnabled?: CodegenTypes.WithDefault<boolean, false>;
  refreshing?: CodegenTypes.WithDefault<boolean, false>;
  refreshColors?: ReadonlyArray<ColorValue>;
  refreshProgressViewOffset?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  scrollEnabled?: CodegenTypes.WithDefault<boolean, true>;
  nestedScrollEnabled?: CodegenTypes.WithDefault<boolean, false>;
  overScrollMode?: CodegenTypes.WithDefault<'auto' | 'always' | 'never', 'auto'>;
  // React Native's numbers: normal is 0.998, fast 0.99; Android scales the fling velocity from it.
  decelerationRate?: CodegenTypes.WithDefault<CodegenTypes.Double, 0.998>;
  // The first one set decides where a swipe ends: offsets, indices, interval, paging.
  pagingEnabled?: CodegenTypes.WithDefault<boolean, false>;
  snapToInterval?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  snapToOffsets?: ReadonlyArray<CodegenTypes.Double>;
  snapToIndices?: ReadonlyArray<CodegenTypes.Int32>;
  snapToAlignment?: CodegenTypes.WithDefault<'none' | 'start' | 'center' | 'end', 'none'>;
  snapToStart?: CodegenTypes.WithDefault<boolean, true>;
  snapToEnd?: CodegenTypes.WithDefault<boolean, true>;
  disableIntervalMomentum?: CodegenTypes.WithDefault<boolean, false>;
  showsVerticalScrollIndicator?: CodegenTypes.WithDefault<boolean, true>;
  showsHorizontalScrollIndicator?: CodegenTypes.WithDefault<boolean, true>;
  // iOS only: the UIScrollView props of React Native's ScrollView, with its defaults.
  contentInset?: Readonly<{
    top?: CodegenTypes.Double;
    left?: CodegenTypes.Double;
    bottom?: CodegenTypes.Double;
    right?: CodegenTypes.Double;
  }>;
  scrollIndicatorInsets?: Readonly<{
    top?: CodegenTypes.Double;
    left?: CodegenTypes.Double;
    bottom?: CodegenTypes.Double;
    right?: CodegenTypes.Double;
  }>;
  // Android only: what react-native-keyboard-controller sends its scroll component to make room for the keyboard.
  contentInsetTop?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  contentInsetBottom?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  contentInsetAdjustmentBehavior?: CodegenTypes.WithDefault<
    'automatic' | 'scrollableAxes' | 'never' | 'always',
    'never'
  >;
  bounces?: CodegenTypes.WithDefault<boolean, true>;
  alwaysBounceVertical?: CodegenTypes.WithDefault<boolean, true>;
  // The status bar tap. The wrapper sends React Native's default only for a vertical list.
  scrollsToTop?: CodegenTypes.WithDefault<boolean, true>;
  alwaysBounceHorizontal?: CodegenTypes.WithDefault<boolean, false>;
  indicatorStyle?: CodegenTypes.WithDefault<'default' | 'black' | 'white', 'default'>;
  directionalLockEnabled?: CodegenTypes.WithDefault<boolean, false>;
  canCancelContentTouches?: CodegenTypes.WithDefault<boolean, true>;
  // scrollToOffset and scrollTo skip their clamp to the content.
  scrollToOverflowEnabled?: CodegenTypes.WithDefault<boolean, false>;
  automaticallyAdjustsScrollIndicatorInsets?: CodegenTypes.WithDefault<boolean, true>;
  automaticallyAdjustKeyboardInsets?: CodegenTypes.WithDefault<boolean, false>;
  // Android only: the scroll bar stays instead of fading.
  persistentScrollbar?: CodegenTypes.WithDefault<boolean, false>;
  // In dp, Android only, as the two after them.
  fadingEdgeStart?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  fadingEdgeEnd?: CodegenTypes.WithDefault<CodegenTypes.Double, 0>;
  endFillColor?: ColorValue;
  scrollsChildToFocus?: CodegenTypes.WithDefault<boolean, true>;
  // iOS only: what Expo Modules ends its view names with, unset for the first app of a process.
  expoApp?: string;
  refreshTintColor?: ColorValue;
  keyboardDismissMode?: CodegenTypes.WithDefault<'none' | 'on-drag' | 'interactive', 'none'>;
  keyboardShouldPersistTaps?: CodegenTypes.WithDefault<'always' | 'never' | 'handled', 'never'>;
  // Rows are clickable only when the list has a press handler.
  rowsPressable?: CodegenTypes.WithDefault<boolean, false>;
  // Of the pressable rows, only those with a press id of their own are.
  pressesById?: CodegenTypes.WithDefault<boolean, false>;
  // Native tells of a finger going down on a pressable, and letting go, only when JS listens.
  tellsPressed?: CodegenTypes.WithDefault<boolean, false>;
  // Without it, a finger that stays down on a row still gives a press when it lets go.
  takesLongPress?: CodegenTypes.WithDefault<boolean, false>;
  maintainVisibleContentPosition?: Readonly<{
    disabled?: boolean;
    autoscrollToTopThreshold?: CodegenTypes.Double;
    autoscrollToBottomThreshold?: CodegenTypes.Double;
    animateAutoScrollToBottom?: boolean;
    startRenderingFromBottom?: boolean;
  }>;
  // Keeps the visual bottom in view, from maintainScrollAtEnd or the bottom thresholds. -1 means no threshold.
  endFollow?: Readonly<{
    enabled?: boolean;
    thresholdViewports?: CodegenTypes.Double;
    thresholdPoints?: CodegenTypes.Double;
    animateAppend?: boolean;
    onData?: boolean;
    appendOnly?: boolean;
    onItemLayout?: boolean;
    onComponentLayout?: boolean;
    onViewport?: boolean;
  }>;
  // One for each callback, none without one.
  viewabilityConfigs?: ReadonlyArray<
    Readonly<{
      id: CodegenTypes.Int32;
      itemVisiblePercentThreshold?: CodegenTypes.Double;
      viewAreaCoveragePercentThreshold?: CodegenTypes.Double;
      minimumViewTime?: CodegenTypes.Double;
      waitForInteraction?: boolean;
    }>
  >;
  onCellPress?: CodegenTypes.DirectEventHandler<PressEvent>;
  onCellLongPress?: CodegenTypes.DirectEventHandler<PressEvent>;
  onCellPressIn?: CodegenTypes.DirectEventHandler<PressEvent>;
  onCellPressOut?: CodegenTypes.DirectEventHandler<PressEvent>;
  // The lines of a text that has a linesId, the 10 numbers of TextLine in cpp/core/TextMeasurer.h for each.
  onCellTextLines?: CodegenTypes.DirectEventHandler<
    // The codegen knows an array of an event only as this.
    Readonly<{ key: string; id: string; lines: CodegenTypes.Double[] }>
  >;
  // The frame of a node that has a layoutId, in its parent, when its row is shown and whenever it changes.
  onCellLayout?: CodegenTypes.DirectEventHandler<
    Readonly<{
      key: string;
      id: string;
      x: CodegenTypes.Double;
      y: CodegenTypes.Double;
      width: CodegenTypes.Double;
      height: CodegenTypes.Double;
    }>
  >;
  // What becomes of an image that has an id: 0 it started to load, 1 it is there, 2 it failed.
  onCellImage?: CodegenTypes.DirectEventHandler<
    Readonly<{
      key: string;
      id: string;
      stage: CodegenTypes.Int32;
      width: CodegenTypes.Double;
      height: CodegenTypes.Double;
      error: string;
    }>
  >;
  onScroll?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onScrollBeginDrag?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onScrollEndDrag?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onMomentumScrollBegin?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onMomentumScrollEnd?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onScrollToTop?: CodegenTypes.DirectEventHandler<ScrollEvent>;
  onViewableItemsChanged?: CodegenTypes.DirectEventHandler<ViewabilityEvent>;
  onEndReached?: CodegenTypes.DirectEventHandler<
    Readonly<{ distanceFromEnd: CodegenTypes.Double }>
  >;
  onStartReached?: CodegenTypes.DirectEventHandler<
    Readonly<{ distanceFromStart: CodegenTypes.Double }>
  >;
  onRefresh?: CodegenTypes.DirectEventHandler<null>;
  onSlotsChanged?: CodegenTypes.DirectEventHandler<SlotsEvent>;
  onFitLength?: CodegenTypes.DirectEventHandler<Readonly<{ length: CodegenTypes.Double }>>;
  onContentSizeChange?: CodegenTypes.DirectEventHandler<
    Readonly<{ width: CodegenTypes.Double; height: CodegenTypes.Double }>
  >;
  // The data index and the key of the pinned row, -1 and '' for none.
  onStickyChange?: CodegenTypes.DirectEventHandler<
    Readonly<{ index: CodegenTypes.Int32; key: string }>
  >;
  // The data index and the key of the first row in view, when either changes.
  onFirstVisibleChange?: CodegenTypes.DirectEventHandler<
    Readonly<{ index: CodegenTypes.Int32; key: string }>
  >;
  // Once, when every row on screen has its content. The time is in ms since the epoch.
  onListLoad?: CodegenTypes.DirectEventHandler<Readonly<{ time: CodegenTypes.Double }>>;
  // Every scroll command up to id has ended.
  onScrollCommandEnd?: CodegenTypes.DirectEventHandler<Readonly<{ id: CodegenTypes.Int32 }>>;
}

type FlumeViewType = HostComponent<NativeProps>;

// viewPosition is in content order and offsets are in dp. requestId grows per command and comes back in onScrollCommandEnd.
interface NativeCommands {
  scrollToIndex: (
    viewRef: React.ElementRef<FlumeViewType>,
    requestId: CodegenTypes.Int32,
    index: CodegenTypes.Int32,
    animated: boolean,
    viewPosition: CodegenTypes.Double,
    viewOffset: CodegenTypes.Double,
    // Lands under the header that pins above the row, for SectionList.
    belowHeader: boolean,
  ) => void;
  scrollToOffset: (
    viewRef: React.ElementRef<FlumeViewType>,
    requestId: CodegenTypes.Int32,
    offset: CodegenTypes.Double,
    animated: boolean,
  ) => void;
  scrollToEnd: (
    viewRef: React.ElementRef<FlumeViewType>,
    requestId: CodegenTypes.Int32,
    animated: boolean,
  ) => void;
  // Scrolls only when the row is not fully in view, to the edge it is past.
  scrollIndexIntoView: (
    viewRef: React.ElementRef<FlumeViewType>,
    requestId: CodegenTypes.Int32,
    index: CodegenTypes.Int32,
    animated: boolean,
    viewOffset: CodegenTypes.Double,
  ) => void;
  // ScrollView's names and arguments, so Reanimated's scrollTo reaches the list. The offset is along the list's axis.
  scrollTo: (
    viewRef: React.ElementRef<FlumeViewType>,
    x: CodegenTypes.Double,
    y: CodegenTypes.Double,
    animated: boolean,
  ) => void;
  flashScrollIndicators: (viewRef: React.ElementRef<FlumeViewType>) => void;
  recordInteraction: (viewRef: React.ElementRef<FlumeViewType>) => void;
  cancelScroll: (viewRef: React.ElementRef<FlumeViewType>) => void;
  // A pull starts refreshing natively; the wrapper sends the controlled prop back when it did not change.
  setNativeRefreshing: (viewRef: React.ElementRef<FlumeViewType>, refreshing: boolean) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: [
    'scrollToIndex',
    'scrollToOffset',
    'scrollToEnd',
    'scrollIndexIntoView',
    'scrollTo',
    'flashScrollIndicators',
    'recordInteraction',
    'cancelScroll',
    'setNativeRefreshing',
  ],
});

export default codegenNativeComponent<NativeProps>('FlumeView', {
  interfaceOnly: true,
}) as FlumeViewType;
