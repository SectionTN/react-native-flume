#import "FLMView.h"

#include "fabric/FlumeComponentDescriptors.h"
#import <react/renderer/components/FlumeSpec/Props.h>
#import <react/renderer/components/FlumeSpec/RCTComponentViewHelpers.h>
#import <React/RCTConversions.h>
#import <React/RCTI18nUtil.h>
#import <React/RCTMountingTransactionObserving.h>
#import <React/RCTUtils.h>

#import "FLMBindStats.h"
#import "FLMCell.h"
#import "FLMLayout.h"
#import "FLMCollectionView.h"
#import "FLMGlideLink.h"
#import "FLMImageView.h"
#import "FLMKeyboardInset.h"
#import "FLMKeyboardTaps.h"
#import "FLMNativeSource.h"
#import "FLMPressableView.h"
#import "FLMRefresh.h"
#import "FLMScrollEvents.h"
#import "FLMRowParts.h"
#import "FLMSlotCell.h"
#import "FLMSlots.h"
#import "FLMStoreListener.h"
#import "FLMText.h"
#import "FLMTextView.h"
#import "FLMTouchCancel.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <time.h>
#include <unordered_set>

#include "adapter/BatchUpdates.h"
#include "adapter/ContentFit.h"
#include "adapter/ContentSizeWatch.h"
#include "adapter/EdgeTracker.h"
#include "adapter/JumpGate.h"
#include "core/EndFollow.h"
#include "core/Glide.h"
#include "core/ListRows.h"
#include "adapter/ScrollCommands.h"
#include "adapter/ScrollTargets.h"
#include "adapter/Viewability.h"
#include "bindings/Engine.h"

using namespace facebook::react;

namespace {

NSArray<NSIndexPath *> *FLMIndexPaths(const std::vector<int> &indices)
{
  NSMutableArray<NSIndexPath *> *paths = [NSMutableArray arrayWithCapacity:indices.size()];
  for (int index : indices) {
    [paths addObject:[NSIndexPath indexPathForItem:index inSection:0]];
  }
  return paths;
}

// The two inset props are distinct codegen structs with the same fields.
template <typename Insets>
UIEdgeInsets FLMEdgeInsets(const Insets &insets)
{
  return UIEdgeInsetsMake(insets.top, insets.left, insets.bottom, insets.right);
}

// The start of an inverted list is at its far end, as FlatList flips its whole scroll view.
template <typename Insets>
UIEdgeInsets FLMInsetsOnScreen(const Insets &insets, const FlumeViewProps &props)
{
  UIEdgeInsets shown = FLMEdgeInsets(insets);
  if (props.inverted) {
    props.horizontal ? std::swap(shown.left, shown.right) : std::swap(shown.top, shown.bottom);
  }
  return shown;
}

UIScrollViewContentInsetAdjustmentBehavior FLMInsetAdjustment(FlumeViewContentInsetAdjustmentBehavior behavior)
{
  switch (behavior) {
    case FlumeViewContentInsetAdjustmentBehavior::Automatic:
      return UIScrollViewContentInsetAdjustmentAutomatic;
    case FlumeViewContentInsetAdjustmentBehavior::ScrollableAxes:
      return UIScrollViewContentInsetAdjustmentScrollableAxes;
    case FlumeViewContentInsetAdjustmentBehavior::Always:
      return UIScrollViewContentInsetAdjustmentAlways;
    case FlumeViewContentInsetAdjustmentBehavior::Never:
      return UIScrollViewContentInsetAdjustmentNever;
  }
  return UIScrollViewContentInsetAdjustmentNever;
}

UIScrollViewIndicatorStyle FLMIndicatorStyle(FlumeViewIndicatorStyle style)
{
  switch (style) {
    case FlumeViewIndicatorStyle::Black:
      return UIScrollViewIndicatorStyleBlack;
    case FlumeViewIndicatorStyle::White:
      return UIScrollViewIndicatorStyleWhite;
    case FlumeViewIndicatorStyle::Default:
      return UIScrollViewIndicatorStyleDefault;
  }
  return UIScrollViewIndicatorStyleDefault;
}

UIScrollViewKeyboardDismissMode FLMKeyboardDismissMode(FlumeViewKeyboardDismissMode mode)
{
  switch (mode) {
    case FlumeViewKeyboardDismissMode::OnDrag:
      return UIScrollViewKeyboardDismissModeOnDrag;
    case FlumeViewKeyboardDismissMode::Interactive:
      return UIScrollViewKeyboardDismissModeInteractive;
    case FlumeViewKeyboardDismissMode::None:
      return UIScrollViewKeyboardDismissModeNone;
  }
  return UIScrollViewKeyboardDismissModeNone;
}

std::optional<flume::SnapAlign> FLMSnapAlign(FlumeViewSnapToAlignment alignment)
{
  switch (alignment) {
    case FlumeViewSnapToAlignment::Start:
      return flume::SnapAlign::Start;
    case FlumeViewSnapToAlignment::Center:
      return flume::SnapAlign::Center;
    case FlumeViewSnapToAlignment::End:
      return flume::SnapAlign::End;
    case FlumeViewSnapToAlignment::None:
      return std::nullopt;
  }
  return std::nullopt;
}

// The snap props, with the rows at their list positions.
flume::SnapConfig FLMSnapConfig(const FlumeViewProps &props, const flume::ListRows &rows)
{
  flume::SnapConfig config;
  config.paging = props.pagingEnabled;
  config.interval = props.snapToInterval;
  config.offsets = props.snapToOffsets;
  for (const int index : props.snapToIndices) {
    if (index < rows.dataCount) {
      config.indices.push_back(rows.position(index));
    }
  }
  config.align = FLMSnapAlign(props.snapToAlignment);
  config.toStart = props.snapToStart;
  config.toEnd = props.snapToEnd;
  config.disableIntervalMomentum = props.disableIntervalMomentum;
  return config;
}

// The rows of a masonry list that render before the scroll gets near them, a few at a time, so that they do not hold up the ones on the screen.
constexpr int kFLMAheadItems = 12;
constexpr CGFloat kFLMSlotCrossSlop = 0.5;  // Yoga rounds a slot to the pixel grid

// An animated command's landing, computed again when its animation ends.
struct FLMPendingTarget {
  enum class Kind { Index, Start, End, Offset } kind;  // Start and End are the content's edges, padding included
  int index;
  double viewPosition;
  double viewOffset;
  double offset = 0;  // Offset's content offset from the content start, as scrollToOffset takes it
  bool overflow = false;  // Offset may rest past the content, as scrollToOverflowEnabled lets a command
  bool belowHeader = false;  // Index lands under the sticky row that pins above it
};

static FLMUnder FLMUnderOf(const FLMPendingTarget &target)
{
  if (target.kind != FLMPendingTarget::Kind::Index) {
    return FLMUnderNone;
  }
  return target.belowHeader ? FLMUnderEveryHeader : FLMUnderListHeader;
}

// A command held until the React rows it shows render: their slots belong to owner until it runs.
struct FLMJump {
  FLMPendingTarget target;
  bool animated;
  int owner;
  bool timedOut = false;
};

constexpr int kFLMMaxRealigns = 4;
constexpr NSTimeInterval kFLMBatchSeconds = 0.44;  // what UIKit's batch animation takes, a spring that does not swing
// UIKit's status bar sweep covers this share of the distance left per second, measured on a worklet list on iOS 27.2.
constexpr double kFLMStatusBarSweep = 9.0;

static double FLMNowMs()
{
  return CACurrentMediaTime() * 1000;
}

// Ops that move, add, change or bind no row again: other sticky rows or breaks alone.
static BOOL FLMMovesNoRow(const flume::ListOps &ops)
{
  return !ops.reset && ops.removed.empty() && ops.inserted.empty() && ops.moved.empty() && ops.changed.empty() &&
      ops.neighbors.empty();
}

flume::KeyboardTaps FLMKeyboardTapsMode(FlumeViewKeyboardShouldPersistTaps mode)
{
  switch (mode) {
    case FlumeViewKeyboardShouldPersistTaps::Always:
      return flume::KeyboardTaps::Always;
    case FlumeViewKeyboardShouldPersistTaps::Handled:
      return flume::KeyboardTaps::Handled;
    case FlumeViewKeyboardShouldPersistTaps::Never:
      return flume::KeyboardTaps::Never;
  }
  return flume::KeyboardTaps::Never;
}

// The store's type for a data row, the list component's own for the rest.
int FLMViewType(int storeId, const flume::ListRows &rows, int position)
{
  switch (rows.kind(position)) {
    case flume::RowKind::Header:
      return flume::kHeaderViewType;
    case flume::RowKind::Data:
      return flume::Engine::instance().viewType(storeId, rows.dataIndex(position));
    case flume::RowKind::Empty:
      return flume::kEmptyViewType;
    case flume::RowKind::Footer:
      return flume::kFooterViewType;
  }
  return flume::kFooterViewType;
}

}  // namespace

@interface FLMView () <RCTFlumeViewViewProtocol,
                       UICollectionViewDataSource,
                       UICollectionViewDelegate,
                       RCTMountingTransactionObserving,
                       FLMSlotViewHost>
@end

@implementation FLMView {
  FLMCollectionView *_collectionView;
  FLMLayout *_layout;
  UIView *_bay;  // the Fabric children no cell shows, out of sight
  FLMSlots *_slots;
  BOOL _slotsFlushPending;
  NSInteger _batches;  // the batches UIKit still animates
  BOOL _scrolledInBatch;  // the end of the batch tells about it
  CGFloat _toldToEnd;  // from the offset to the content's end as of the last scroll, NAN before one
  CGFloat _scrolledTo;  // the offset the last scroll outside a layout pass came to
  BOOL _towardStart;  // and its direction
  NSMapTable<FLMCell *, NSNumber *> *_rebinds;  // the cells of changed rows while others come and go, each with its row's next position
  BOOL _updating;  // while a batch applies, which moves the offset with its rows
  BOOL _reclaimSlots;  // slots lent around a reload go back to the pool after the next layout pass
  std::optional<std::vector<int>> _aheadRows;  // of the last look-ahead, reset when rows change
  flume::ListLayoutConfig _layoutConfig;  // from the props, plus what the list components change in configureLayoutRows
  std::vector<int> _stickyIndices;  // data indices
  BOOL _pinsListHeader;
  std::vector<int> _separatorBreaks;  // data indices
  BOOL _spansArrive;  // the spans JS sent last belong to the mount under way
  std::vector<std::pair<int, int>> _wideRows;  // data indices and the lanes each takes
  BOOL _componentsMoved;  // a list component came or went while detached, so the next attach resets the rows
  FlumeViewShadowNode::ConcreteState::Shared _state;
  FLMNativeSource *_nativeSource;
  FLMRowParts *_rowParts;
  BOOL _rightToLeft;  // worklet rows turn with the list, as React's rows do
  BOOL _mirrored;  // a horizontal list that starts at the right, mirrored whole as React Native's ScrollView is
  CGPoint _writtenOffset;
  BOOL _offsetWritten;
  std::unique_ptr<FLMStoreListener> _listener;
  NSMutableSet<NSString *> *_registered;
  std::unordered_set<int> _holders;
  int _storeId;
  int _nextHolderId;
  flume::ListRows _rows;  // the rows the store holds, with the store's data count
  NSInteger _itemCount;  // the rows UIKit was told about
  BOOL _attached;
  CGFloat _visibleEnd;  // the viewport's end in content coordinates as of the last scroll, NAN before one
  BOOL _itemAnimations;
  BOOL _horizontal;
  BOOL _rowsPressable;
  BOOL _pressesById;  // of the pressable rows, only those with a press id of their own are
  BOOL _takesLongPress;  // JS listens to one
  BOOL _tellsPressed;  // JS listens to a finger going down on a pressable and letting go
  BOOL _inverted;
  BOOL _everAttached;
  BOOL _openingArmed;  // the opening position waits for rows
  BOOL _stackFromEnd;
  int _initialScrollIndex;
  float _initialViewPosition;
  CGFloat _initialViewOffset;  // in points, subtracted as FlatList does
  BOOL _initialScrollAtEnd;
  double _initialOffset;  // in points from the content start, negative when the list opens elsewhere
  BOOL _opened;  // the index or end opening ran, once per mounted list
  CGFloat _lastCross;
  CGFloat _lastWidth;
  CFTimeInterval _rebindEnds;  // when the animation around the last rebind in place ends
  CGFloat _paddingWidth;  // the width percent padding last resolved against
  CGFloat _fontScale;  // the font size multiplier the store's text was measured at
  flume::ScrollEvents _scrollEvents;
  BOOL _emitScrollEvents;
  flume::ViewabilityTrackers _viewability;
  flume::EdgeTracker _edges;
  CGFloat _sentFitLength;  // what JS is already told, until it asks for another length
  BOOL _loaded;  // onLoad went out, once per list
  int _sentFirst;  // the data index of the first row in view JS was last told, -1 for none
  std::string _sentFirstKey;
  int _sentSticky;  // the data index of the pinned row JS was last told, -1 for none
  std::string _sentStickyKey;
  flume::ContentSizeWatch _contentSizeWatch;  // the content box JS was last told
  FLMRefresh *_refresh;
  FLMKeyboardTaps *_keyboardTaps;
  FLMKeyboardInset *_keyboardInset;
  CGFloat _offsetBeforeLayout;  // from before the list's new frame in this mount, NAN without one or with a new width
  int _measureHolder;  // binds rows no cell shows, for their lengths; 0 until the first measure
  flume::OpBatch _measureBatch;
  std::optional<FLMPendingTarget> _pendingTarget;
  flume::Glide _glide;  // every animated scroll Flume starts, isDecelerating reads NO through it
  BOOL _startingGlide;  // an animated scroll between its pre-jump and its glide
  FLMGlideLink *_glideLink;
  CGFloat _glideTarget;  // the offset the glide aims at when it has no pending target to read
  CGFloat _glideLeft;  // the distance left after the last frame, to tell a target that jumped from one that drifts
  BOOL _glidePaused;  // a glide stopped while its new jump waits in the gate, still the scroll a touch stops
  double _releaseSpeed;  // points per second on the scroll axis when the last drag let go
  CFTimeInterval _releaseTime;
  flume::JumpGate<FLMJump> _jumps;
  std::optional<FLMJump> _readyJump;  // its rows rendered inside a Fabric mount, so it runs a turn later
  BOOL _reclaimAfterGlide;  // a glide's lent slots go back to the pool when it ends
  std::optional<FLMPendingTarget> _realign;
  std::optional<double> _movedOffset;  // a contentOffset change, moved to once its prop batch is in
  int _realigns;
  flume::ScrollCommands _commands;
  flume::TopTap _topTap;
  BOOL _scrollToOverflowEnabled;
  BOOL _commandGlides;  // the command in flight started the glide running, so its end lands the command
  BOOL _replacingGlide;  // inside the setContentOffset that starts a glide
  flume::EndFollow _follow;
  flume::ScrollInFlight _scrollInFlight;  // any scroll the app or the system started, for the end follow
  BOOL _systemGlide;  // UIKit's own status bar glide runs
  std::optional<CGFloat> _liftLength;  // the content length when a fling began, to credit its growth
  CGFloat _liftShift;  // the layout's kept shift when that fling began
  std::optional<flume::SnapTarget> _snap;  // where the last release went, until the list rests there
  CGFloat _snapShift;  // the layout's kept shift when that snap began
  int _snapGlides;  // the glides that corrected it
  std::optional<flume::SnapPoint> _snapPoint;  // the point the list rests on, kept through a resize
}

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<FlumeViewComponentDescriptor>();
}

// A list owns a store and the cells bound to it, so it is never reused for another list.
+ (BOOL)shouldBeRecycled
{
  return NO;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const FlumeViewProps>();
    _props = defaultProps;
    _initialScrollIndex = -1;
    _visibleEnd = NAN;
    _toldToEnd = NAN;
    _offsetBeforeLayout = NAN;
    _sentFirst = -1;
    _sentSticky = -1;
    _itemAnimations = YES;
    _registered = [NSMutableSet set];
    _layout = [FLMLayout new];
    [_layout configure:flume::ListLayoutConfig() spans:{} sticky:{} breaks:{}];
    _collectionView = [[FLMCollectionView alloc] initWithFrame:self.bounds collectionViewLayout:_layout];
    // A press starts when the finger goes down, as in React Native's ScrollView. UIKit would wait 150 ms to see if it scrolls.
    _collectionView.delaysContentTouches = NO;
    __weak FLMView *weakSelf = self;
    _collectionView.didLayout = ^{
      [weakSelf listDidLayout];
    };
    _collectionView.touchDown = ^BOOL(UIView *hit) {
      return [weakSelf listTouchedDown:hit];
    };
    _collectionView.keepsStill = ^BOOL {
      return [weakSelf keepsStill];
    };
    _glideLink = [[FLMGlideLink alloc] initWithTick:^(CFTimeInterval at) {
      [weakSelf glideFrameAt:at];
    }];
    _layout.followsLengthAt = ^BOOL(NSInteger index) {
      return [weakSelf followsLengthAt:index];
    };
    _layout.readsOn = ^BOOL {
      FLMView *view = weakSelf;
      return view != nil && !(view->_towardStart && [view isMoving]);
    };
    _layout.edgeToHold = ^std::optional<flume::VisualEdge> {
      FLMView *view = weakSelf;
      return view != nil ? [view edgeToHold] : std::nullopt;
    };
    _layout.followsViewport = ^BOOL {
      return [weakSelf followsViewport];
    };
    _refresh = [[FLMRefresh alloc] initWithScrollView:_collectionView
                                            onRefresh:^{
                                              [weakSelf emitRefresh];
                                            }];
    _keyboardTaps = [[FLMKeyboardTaps alloc] initWithScrollView:_collectionView
                                                    pressableAt:^BOOL(UITouch *touch) {
                                                      return [weakSelf pressableAt:touch];
                                                    }];
    _keyboardInset = [[FLMKeyboardInset alloc] initWithScrollView:_collectionView];
    _layout.measureItem = ^CGFloat(NSInteger index) {
      FLMView *view = weakSelf;
      return view != nil ? [view measureItem:index] : -1;
    };
    _collectionView.backgroundColor = UIColor.clearColor;
    _collectionView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    _collectionView.alwaysBounceVertical = YES;
    _collectionView.dataSource = self;
    _collectionView.delegate = self;
    _collectionView.allowsSelection = NO;
    self.contentView = _collectionView;
    _bay = [UIView new];
    _bay.hidden = YES;
    _bay.accessibilityElementsHidden = YES;
    [self addSubview:_bay];
    _slots = [[FLMSlots alloc] initWithBay:_bay];
    _slots.viewHost = self;
    _slots.onRendered = ^(int slot) {
      [weakSelf slotRendered:slot];
    };
    _rowParts = [[FLMRowParts alloc] initWithSlots:_slots
        nextOwner:^int {
          FLMView *view = weakSelf;
          return view != nil ? ++view->_nextHolderId : 0;
        }
        onChange:^{
          [weakSelf requestSlotsFlush];
        }];
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(contentSizeCategoryChanged:)
                                               name:UIContentSizeCategoryDidChangeNotification
                                             object:nil];
  }
  return self;
}

- (void)dealloc
{
  [self detach];
  [_glideLink invalidate];
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &next = *std::static_pointer_cast<const FlumeViewProps>(props);
  const auto &old = static_cast<const FlumeViewProps &>(*_props);
  // Fabric can send a prop again with the value the view already has, so only a changed value acts (bug-089).
  const BOOL shape = next.horizontal != old.horizontal || next.numColumns != old.numColumns ||
      next.masonry != old.masonry || next.masonryInTurn != old.masonryInTurn ||
      [self crossPadding:next] != [self crossPadding:old] || next.crossGap != old.crossGap ||
      next.laneInsetStart != old.laneInsetStart || next.laneInsetEnd != old.laneInsetEnd;
  const BOOL layout = shape || next.inverted != old.inverted || next.mainGap != old.mainGap ||
      next.gridRowGap != old.gridRowGap || next.contentPaddingTop != old.contentPaddingTop ||
      next.contentJustify != old.contentJustify || next.growFooter != old.growFooter ||
      next.contentGrows != old.contentGrows ||
      next.paddingPercentTop != old.paddingPercentTop || next.paddingPercentLeft != old.paddingPercentLeft ||
      next.paddingPercentBottom != old.paddingPercentBottom || next.paddingPercentRight != old.paddingPercentRight ||
      next.contentPaddingLeft != old.contentPaddingLeft || next.contentPaddingBottom != old.contentPaddingBottom ||
      next.contentPaddingRight != old.contentPaddingRight || next.estimatedItemSize != old.estimatedItemSize ||
      next.separatorSize != old.separatorSize ||
      next.separatorInsetStart != old.separatorInsetStart || next.separatorInsetEnd != old.separatorInsetEnd ||
      next.maintainVisibleContentPosition.startRenderingFromBottom !=
          old.maintainVisibleContentPosition.startRenderingFromBottom;
  // The rows ahead are asked for after a layout.
  if (next.drawDistance != old.drawDistance) {
    _aheadRows.reset();
    [_collectionView setNeedsLayout];
  }
  if (next.contentBackgroundColor != old.contentBackgroundColor) {
    _layout.contentBackgroundColor = RCTUIColorFromSharedColor(next.contentBackgroundColor);
  }
  if (next.separatorColor != old.separatorColor) {
    _layout.separatorColor = RCTUIColorFromSharedColor(next.separatorColor);
  }
  // The follow decides a component change in this same render, so it takes its config first.
  const auto &follow = next.endFollow;
  _follow.configure(flume::FollowConfig{.enabled = follow.enabled,
                                        .thresholdViewports = follow.thresholdViewports,
                                        .thresholdPoints = follow.thresholdPoints,
                                        .animateAppend = follow.animateAppend,
                                        .onData = follow.onData,
                                        .appendOnly = follow.appendOnly,
                                        .onItemLayout = follow.onItemLayout,
                                        .onComponentLayout = follow.onComponentLayout,
                                        .onViewport = follow.onViewport});
  const BOOL components = next.listHeader != old.listHeader || next.listFooter != old.listFooter ||
      next.listEmpty != old.listEmpty;
  const BOOL pins = next.pinsListHeader != old.pinsListHeader;
  // Until the batch below has the new header, the first item of the layout is still a row, which must not pin.
  const BOOL headerArrives = next.pinsListHeader && next.listHeader && !old.listHeader && _itemCount > 0;
  const UIEdgeInsets insets = _collectionView.adjustedContentInset;
  const BOOL atStart = headerArrives && !next.inverted && next.storeId == _storeId &&
      [self currentOffset] <= 0.5 - (_horizontal ? insets.left : insets.top);
  _pinsListHeader = next.pinsListHeader && !headerArrives;
  _layout.hidesPinnedOnScroll = next.hidesPinnedOnScroll;
  _layout.pinOffset = next.pinOffset;
  const flume::ListRows rowsBefore = _rows;
  if (components) {
    [self layoutOwedRows];
    _rows.header = next.listHeader;
    _rows.footer = next.listFooter;
    _rows.emptyComponent = next.listEmpty;
  }
  if (layout || components || pins) {
    [self configureLayout:next];
  }
  // Turning inverted on or off keeps item 0 in view.
  if (next.inverted != old.inverted) {
    [self scheduleOffset:FLMPendingOffset{FLMPendingOffset::Kind::Edge, 0, 0,
                                             next.inverted ? flume::VisualEdge::Bottom : flume::VisualEdge::Top}];
    [self startFollowScroll:next.inverted];
  }
  // Read when the opening runs, so a change after it moves nothing.
  _initialScrollIndex = next.initialScrollIndex;
  _initialViewPosition = next.initialViewPosition;
  _initialViewOffset = next.initialViewOffset;
  _initialScrollAtEnd = next.initialScrollAtEnd;
  _initialOffset = next.initialOffset;
  // ScrollView's contentOffset: a change after the opening moves the list there, instantly and not as a command.
  // As the later scroll it ends the command in flight and replaces a jump waiting for its rows.
  if (_opened && (next.contentOffset.x != old.contentOffset.x || next.contentOffset.y != old.contentOffset.y)) {
    [self endCommand];
    [self dropJump];
    _movedOffset = _horizontal ? next.contentOffset.x : next.contentOffset.y;
  }
  if (next.storeId != _storeId) {
    [self detach];
    _storeId = next.storeId;
    _everAttached = NO;
    _opened = NO;
    [self attach];
  } else {
    if (components) {
      [self moveComponentsFrom:rowsBefore];
    }
    // Inverted too: a separator worklet sits after its row, or before it when inverted.
    if (shape || next.inverted != old.inverted) {
      [self rebind];
    }
  }
  if (headerArrives) {
    _pinsListHeader = YES;
    [self configureLayoutRows];
    // Kept in place, the first rows would be under the header.
    if (atStart) {
      [self scheduleOffset:FLMPendingOffset{FLMPendingOffset::Kind::Edge, 0, 0, flume::VisualEdge::Top}];
    }
  }
  if (next.spansToken != old.spansToken) {
    _spansArrive = YES;
  }
  if (next.emitStickyChange != old.emitStickyChange) {
    _sentSticky = -1;
    _sentStickyKey.clear();
    [_collectionView setNeedsLayout];
  }
  if (next.emitFirstVisible != old.emitFirstVisible) {
    _sentFirst = -1;
    _sentFirstKey.clear();
    [_collectionView setNeedsLayout];
  }
  if (next.emitContentSize != old.emitContentSize) {
    _contentSizeWatch.reset();
    [_collectionView setNeedsLayout];
  }
  if (next.fitLength != old.fitLength || next.fitCount != old.fitCount) {
    _sentFitLength = -1;
    [_collectionView setNeedsLayout];
  }
  _emitScrollEvents = next.emitScrollEvents;
  std::vector<std::pair<int, flume::ViewabilityConfig>> viewability;
  for (const auto &config : next.viewabilityConfigs) {
    viewability.emplace_back(config.id, flume::ViewabilityConfig{config.itemVisiblePercentThreshold,
                                                                 config.viewAreaCoveragePercentThreshold,
                                                                 config.minimumViewTime, config.waitForInteraction});
  }
  if (_viewability.configure(viewability)) {
    [_collectionView setNeedsLayout];
  }
  if (next.scrollEventThrottle != old.scrollEventThrottle) {
    _scrollEvents.setThrottleMs(next.scrollEventThrottle);
  }
  const auto &anchoring = next.maintainVisibleContentPosition;
  _layout.anchorConfig = flume::AnchorConfig{anchoring.disabled, anchoring.autoscrollToTopThreshold,
                                             anchoring.autoscrollToBottomThreshold,
                                             anchoring.animateAutoScrollToBottom};
  _itemAnimations = next.itemAnimations;
  _rowsPressable = next.rowsPressable;
  _pressesById = next.pressesById;
  _tellsPressed = next.tellsPressed;
  _collectionView.allowsSelection = _rowsPressable;
  _takesLongPress = next.takesLongPress;
  [self updateScrollProps:next old:old];
  // React Native applies the control's look before it begins refreshing.
  if (next.refreshTintColor != old.refreshTintColor) {
    _refresh.tintColor = RCTUIColorFromSharedColor(next.refreshTintColor);
  }
  if (next.refreshProgressViewOffset != old.refreshProgressViewOffset) {
    _refresh.progressViewOffset = next.refreshProgressViewOffset;
  }
  _refresh.enabled = next.refreshEnabled && !next.horizontal;
  if (next.refreshing != old.refreshing) {
    [_refresh setRefreshing:next.refreshing];
  }
  [super updateProps:props oldProps:oldProps];
}

- (void)emitRefresh
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  if (emitter != nullptr) {
    emitter->onRefresh({});
  }
}

// React Native's ScrollView props, straight onto the scroll view.
- (void)updateScrollProps:(const FlumeViewProps &)next old:(const FlumeViewProps &)old
{
  UICollectionView *view = _collectionView;
  // The card it rests on takes its new place with the next layout, and a snap on its way looks for its point again.
  if (next.snapToInterval != old.snapToInterval || next.snapToAlignment != old.snapToAlignment ||
      next.pagingEnabled != old.pagingEnabled || next.snapToOffsets != old.snapToOffsets ||
      next.snapToIndices != old.snapToIndices) {
    _snapGlides = 0;
    [view setNeedsLayout];
  }
  if (next.scrollEnabled != old.scrollEnabled) {
    view.scrollEnabled = next.scrollEnabled;
  }
  // A page settles at the fast rate whatever the app asks for, as UIScrollView's own pager does.
  const BOOL pages = next.pagingEnabled && next.snapToInterval <= 0 && next.snapToOffsets.empty() && next.snapToIndices.empty();
  const UIScrollViewDecelerationRate rate = pages
      ? UIScrollViewDecelerationRateFast
      : static_cast<UIScrollViewDecelerationRate>(next.decelerationRate);
  if (view.decelerationRate != rate) {
    view.decelerationRate = rate;
  }
  if (next.showsVerticalScrollIndicator != old.showsVerticalScrollIndicator) {
    view.showsVerticalScrollIndicator = next.showsVerticalScrollIndicator;
  }
  if (next.showsHorizontalScrollIndicator != old.showsHorizontalScrollIndicator) {
    view.showsHorizontalScrollIndicator = next.showsHorizontalScrollIndicator;
  }
  if (next.bounces != old.bounces) {
    view.bounces = next.bounces;
  }
  if (next.alwaysBounceVertical != old.alwaysBounceVertical) {
    view.alwaysBounceVertical = next.alwaysBounceVertical;
  }
  if (next.scrollsToTop != old.scrollsToTop) {
    view.scrollsToTop = next.scrollsToTop;
  }
  if (next.alwaysBounceHorizontal != old.alwaysBounceHorizontal) {
    view.alwaysBounceHorizontal = next.alwaysBounceHorizontal;
  }
  if (next.indicatorStyle != old.indicatorStyle) {
    view.indicatorStyle = FLMIndicatorStyle(next.indicatorStyle);
  }
  if (next.directionalLockEnabled != old.directionalLockEnabled) {
    view.directionalLockEnabled = next.directionalLockEnabled;
  }
  // Flume still cancels JS touches when a drag begins, whatever UIKit does with the content's touches.
  if (next.canCancelContentTouches != old.canCancelContentTouches) {
    view.canCancelContentTouches = next.canCancelContentTouches;
  }
  if (next.automaticallyAdjustsScrollIndicatorInsets != old.automaticallyAdjustsScrollIndicatorInsets) {
    view.automaticallyAdjustsScrollIndicatorInsets = next.automaticallyAdjustsScrollIndicatorInsets;
  }
  _scrollToOverflowEnabled = next.scrollToOverflowEnabled;
  if (next.contentInsetAdjustmentBehavior != old.contentInsetAdjustmentBehavior) {
    view.contentInsetAdjustmentBehavior = FLMInsetAdjustment(next.contentInsetAdjustmentBehavior);
  }
  if (next.keyboardDismissMode != old.keyboardDismissMode) {
    view.keyboardDismissMode = FLMKeyboardDismissMode(next.keyboardDismissMode);
  }
  if (next.keyboardShouldPersistTaps != old.keyboardShouldPersistTaps) {
    _keyboardTaps.mode = FLMKeyboardTapsMode(next.keyboardShouldPersistTaps);
  }
  const UIEdgeInsets inset = FLMInsetsOnScreen(next.contentInset, next);
  const UIEdgeInsets oldInset = FLMInsetsOnScreen(old.contentInset, old);
  if (!UIEdgeInsetsEqualToEdgeInsets(inset, oldInset)) {
    // UIRefreshControl adds its height to the top inset while refreshing, so the prop moves the inset by its change.
    const UIEdgeInsets current = view.contentInset;
    view.contentInset = UIEdgeInsetsMake(current.top + inset.top - oldInset.top,
                                         current.left + inset.left - oldInset.left,
                                         current.bottom + inset.bottom - oldInset.bottom,
                                         current.right + inset.right - oldInset.right);
  }
  const UIEdgeInsets indicator = FLMInsetsOnScreen(next.scrollIndicatorInsets, next);
  if (!UIEdgeInsetsEqualToEdgeInsets(indicator, FLMInsetsOnScreen(old.scrollIndicatorInsets, old))) {
    view.verticalScrollIndicatorInsets = indicator;
    view.horizontalScrollIndicatorInsets = indicator;
  }
  const BOOL keyboard = next.automaticallyAdjustKeyboardInsets && !next.horizontal;
  if (keyboard || _keyboardInset.enabled) {
    _keyboardInset.enabled = keyboard;
    _keyboardInset.ownBottom = inset.bottom;
    _keyboardInset.ownIndicatorBottom = indicator.bottom;
    [_keyboardInset update];
  }
}

// Points plus a fraction of the width inside the border, Yoga's base for a percent on every edge.
- (UIEdgeInsets)paddingOf:(const FlumeViewProps &)props
{
  const float width = static_cast<float>(_collectionView.bounds.size.width);
  return UIEdgeInsetsMake(flume::paddingOf(props.contentPaddingTop, props.paddingPercentTop, width),
                          flume::paddingOf(props.contentPaddingLeft, props.paddingPercentLeft, width),
                          flume::paddingOf(props.contentPaddingBottom, props.paddingPercentBottom, width),
                          flume::paddingOf(props.contentPaddingRight, props.paddingPercentRight, width));
}

- (std::pair<double, double>)crossPadding:(const FlumeViewProps &)props
{
  const UIEdgeInsets padding = [self paddingOf:props];
  return props.horizontal ? std::make_pair(padding.top, padding.bottom) : std::make_pair(padding.left, padding.right);
}

- (void)configureLayout:(const FlumeViewProps &)props
{
  flume::ListLayoutConfig config;
  config.rightToLeft = _rightToLeft;
  config.horizontal = props.horizontal;
  config.inverted = props.inverted;
  config.lanes = std::max(1, props.numColumns);
  config.masonry = props.masonry;
  config.masonryInTurn = props.masonryInTurn;
  const UIEdgeInsets padding = [self paddingOf:props];
  config.paddingStart = props.horizontal ? padding.left : padding.top;
  config.paddingEnd = props.horizontal ? padding.right : padding.bottom;
  const auto cross = [self crossPadding:props];
  config.paddingCrossStart = cross.first;
  config.paddingCrossEnd = cross.second;
  config.estimatedItemLength = props.estimatedItemSize > 0 ? props.estimatedItemSize : -1;
  config.separator = std::max(0.0, props.separatorSize);
  config.separatorInsetStart = props.separatorInsetStart;
  config.separatorInsetEnd = props.separatorInsetEnd;
  config.mainGap = std::max(0.0, props.mainGap);
  config.gridRowGap = std::max(0.0, props.gridRowGap);
  config.crossGap = std::max(0.0, props.crossGap);
  config.laneInsetStart = props.laneInsetStart;
  config.laneInsetEnd = props.laneInsetEnd;
  config.justify = props.contentJustify == FlumeViewContentJustify::Center ? flume::ListLayoutConfig::Justify::Center
                   : props.contentJustify == FlumeViewContentJustify::End  ? flume::ListLayoutConfig::Justify::End
                                                                          : flume::ListLayoutConfig::Justify::Start;
  config.growFooter = props.growFooter;
  config.contentGrows = props.contentGrows;
  config.stackFromEnd =
      !props.inverted && config.lanes == 1 && props.maintainVisibleContentPosition.startRenderingFromBottom;
  _layoutConfig = config;
  [self sendRowShape];
  [self configureLayoutRows];
  _horizontal = props.horizontal;
  _inverted = props.inverted;
  _stackFromEnd = config.stackFromEnd;
  [self mirror];
  [self requestSlotsFlush];
}

// Everything inside counts from the list's start on either side, and the rows are mirrored back.
- (void)mirror
{
  const BOOL mirrored = _horizontal && _rightToLeft;
  if (mirrored == _mirrored) {
    return;
  }
  _mirrored = mirrored;
  _offsetWritten = NO;
  _collectionView.transform = mirrored ? CGAffineTransformMakeScale(-1, 1) : CGAffineTransformIdentity;
  for (UICollectionViewCell *cell in _collectionView.visibleCells) {
    ((FLMRowCell *)cell).mirrored = mirrored;
  }
}

// The engine composes worklet separators with the shape the rows are laid out with.
- (void)sendRowShape
{
  if (_storeId == 0) {
    return;
  }
  const flume::ListLayoutConfig &config = _layoutConfig;
  RCTI18nUtil *app = RCTI18nUtil.sharedInstance;
  flume::Engine::instance().setRowShape(
      _storeId,
      {config.horizontal,
       config.inverted,
       config.horizontal ? 1 : config.lanes,
       {.rightToLeft = _rightToLeft == YES,
        .swapsSides = app.isRTL && app.doLeftAndRightSwapInRTL,
        .mirrorsHorizontal = true}});
}

// The header, the footer and the empty row move the data's positions, its separators and the rows that span a grid.
- (void)configureLayoutRows
{
  flume::ListLayoutConfig config = _layoutConfig;
  config.dataStart = _rows.headerCount();
  config.afterData = _rows.footer ? 1 : 0;
  config.emptyIndex = _rows.hasEmptyRow() ? _rows.headerCount() : -1;
  config.pinsListHeader = _pinsListHeader && _rows.header;
  const CGFloat scale = self.traitCollection.displayScale;
  config.pixel = scale > 0 ? static_cast<float>(1 / scale) : 0;
  std::vector<int> sticky = [self stickyPositions];
  [_layout configure:config spans:[self laneSpans] sticky:sticky breaks:_separatorBreaks];
}

- (std::vector<int>)stickyPositions
{
  std::vector<int> sticky = _stickyIndices;
  for (int &index : sticky) {
    index = _rows.position(index);
  }
  std::sort(sticky.begin(), sticky.end());
  return sticky;
}

// Sticky rows and the list components span every column of a grid, as on Android.
- (flume::LaneSpans)laneSpans
{
  return _layoutConfig.lanes > 1 ? _rows.spans(_stickyIndices, _wideRows) : flume::LaneSpans();
}

// A new cell size across the scroll axis or a new text size: every row binds and measures again.
- (void)rebind
{
  if (!_attached) {
    // The rows show again at the new size once the list is back.
    [_layout invalidateLengths];
    return;
  }
  flume::Engine::instance().invalidateMeasures(_storeId);
  _fontScale = RCTFontSizeMultiplier();
  [_layout invalidateLengths];
  if ([self rebindInPlace]) {
    return;
  }
  [self lendSlotCells];
  [self reloadCollection];
  if (UIView.inheritedAnimationDuration > 0 && _batches == 0) {
    [UIView performWithoutAnimation:^{
      [self->_collectionView layoutIfNeeded];
    }];
  }
}

// A reload inside an animation, as when the phone turns, fades every row out and in. The cells bind again in place instead.
- (BOOL)rebindInPlace
{
  const CFTimeInterval duration = UIView.inheritedAnimationDuration;
  // UIKit keeps the cells that leave during an animation and gives no way to reach them, so a second turn reloads.
  if (duration <= 0 || CACurrentMediaTime() < _rebindEnds || _batches > 0 || _layout.reloadPending) {
    return NO;
  }
  NSArray<NSIndexPath *> *visible = [_collectionView.indexPathsForVisibleItems sortedArrayUsingSelector:@selector(compare:)];
  if (visible.count == 0) {
    return NO;
  }
  // UIKit also holds cells it prepared around the ones on screen. A pinned header can be far above the rest.
  constexpr NSInteger kPreparedReach = 256;
  NSMutableArray<NSIndexPath *> *paths = [NSMutableArray array];
  NSInteger next = 0;
  for (NSIndexPath *shown in visible) {
    const NSInteger last = MIN(_itemCount - 1, shown.item + kPreparedReach);
    for (next = MAX(next, shown.item - kPreparedReach); next <= last; next++) {
      NSIndexPath *path = [NSIndexPath indexPathForItem:next inSection:0];
      if ([_collectionView cellForItemAtIndexPath:path] != nil) {
        [paths addObject:path];
      }
    }
  }
  _rebindEnds = CACurrentMediaTime() + duration;
  [_layout measureShownRows];
  // Bound here, since reconfigureItemsAtIndexPaths: lays out first and misses the cells that leave in that pass.
  for (NSIndexPath *path in paths) {
    const int position = static_cast<int>(path.item);
    UICollectionViewCell *cell = [_collectionView cellForItemAtIndexPath:path];
    if ([cell isKindOfClass:FLMSlotCell.class]) {
      [self bindSlotCell:(FLMSlotCell *)cell position:position viewType:FLMViewType(_storeId, _rows, position)];
    } else {
      [self bindCell:(FLMCell *)cell position:position];
    }
  }
  [_layout invalidateLayout];
  return YES;
}

// UIKit performs a reloadData at its next layout, so until then a batch would land on rows reloaded from the new data.
// It drops one while a batch animates, when only another batch brings every row again.
- (void)reloadCollection
{
  if (_batches > 0) {
    [UIView performWithoutAnimation:^{
      [self->_collectionView reloadSections:[NSIndexSet indexSetWithIndex:0]];
    }];
  } else {
    [_collectionView reloadData];
  }
  _layout.reloadPending = YES;
}

// A list component came or went, so every row after it moved.
- (void)reloadRows
{
  if (!_attached) {
    _componentsMoved = YES;
    return;
  }
  [self dropJump];
  _itemCount = _rows.itemCount();
  [_layout resetWithCount:_itemCount typeOf:[self typeOf]];
  if (_follow.follows(flume::FollowTrigger::ComponentLayout)) {
    [self scheduleVisualBottom];
  }
  [self lendSlotCells];
  [self reloadCollection];
}

// A header or footer that comes or goes over data moves that one row, so the rows keep their measured lengths, as on Android.
- (void)moveComponentsFrom:(const flume::ListRows &)before
{
  [self forgetSnapRow];
  // A list without data rows has no measured rows to keep, and a batch needs the count UIKit holds.
  if (!_attached || _rows.dataCount == 0 || _layout.reloadPending || _itemCount != before.itemCount()) {
    [self reloadRows];
    return;
  }
  const flume::ListOps ops = before.componentOps(_rows);
  const NSInteger itemCount = _rows.itemCount();
  const flume::BatchUpdates batch = flume::toBatchUpdates(ops, static_cast<int>(_itemCount), false);
  const std::vector<int> sticky = [self stickyPositions];
  const flume::LaneSpans spans = [self laneSpans];
  _updating = YES;
  [_layout prepareForOps:ops count:itemCount spans:spans edges:flume::EdgeInserts{false, false}];
  [UIView performWithoutAnimation:^{
    [self->_collectionView performBatchUpdates:^{
      self->_itemCount = itemCount;
      [self->_layout applyOps:ops
                        count:itemCount
                       typeOf:[self typeOf]
                        spans:spans
                       sticky:sticky
                       breaks:self->_separatorBreaks];
      self->_snapPoint.reset();
      [self->_collectionView deleteItemsAtIndexPaths:FLMIndexPaths(batch.deletes)];
      [self->_collectionView insertItemsAtIndexPaths:FLMIndexPaths(batch.inserts)];
    }
                                    completion:nil];
    [self->_layout placeAfterBatch];
  }];
  [self endBatch];
  [self reindexSlotCells];
  [self retargetJump];
  // The component at the visual bottom, a footer or an inverted list's header, keeps the end while the list follows.
  if (_follow.follows(flume::FollowTrigger::ComponentLayout)) {
    [self followToEndAnimated:NO];
  }
}

- (void)contentSizeCategoryChanged:(NSNotification *)notification
{
  [self rebind];
}

- (void)layoutSubviews
{
  // Percent padding follows the width inside the border, resolved before the rows lay out.
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  if (_collectionView.bounds.size.width != _paddingWidth) {
    _paddingWidth = _collectionView.bounds.size.width;
    if (props.paddingPercentTop != 0 || props.paddingPercentLeft != 0 || props.paddingPercentBottom != 0 ||
        props.paddingPercentRight != 0) {
      [self configureLayout:props];
    }
  }
  [super layoutSubviews];
  const CGSize size = _collectionView.bounds.size;
  const CGFloat cross = _horizontal ? size.height : size.width;
  // Rows take their width from the list's, a horizontal list's too, and most of them only once JS renders them again.
  const BOOL rewidens = _horizontal && _lastWidth > 0 && size.width != _lastWidth;
  if (size.width != _lastWidth || cross != _lastCross) {
    _snapGlides = 0;
  }
  _lastWidth = size.width;
  const BOOL resized = _lastCross > 0 && cross != _lastCross;
  _lastCross = cross;
  if (resized) {
    [self rebind];
  } else if (rewidens && [self snapConfig].active()) {
    [_layout invalidateLengths];
    // A React row reports a new size only, so the ones that keep theirs measure here.
    for (FLMSlotCell *cell in [_slots cells]) {
      [self applySlotSize:cell.view position:[self positionOfSlot:cell.slot]];
    }
  }
  [_refresh layoutSubviews];
  [self requestSlotsFlush];
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  if (self.window != nil) {
    [self attach];
    [_keyboardInset update];
  } else {
    [self landSnap];
    [self landScrollInFlight];
    _pendingTarget.reset();
    [self stopGlide];
    [self dropJump];
    _reclaimAfterGlide = NO;
    [self emitScrollEvents:_scrollEvents.leftWindow() velocity:CGPointZero];
    [self detach];
  }
}

// A contentOffset change moves the list once its whole prop batch is in, and waits for its React rows as scrollToOffset does.
- (void)finalizeUpdates:(RNComponentViewUpdateMask)updateMask
{
  [super finalizeUpdates:updateMask];
  const std::optional<double> moved = std::exchange(_movedOffset, std::nullopt);
  if (!moved) {
    return;
  }
  // Without data rows a jump moves nothing, and the header or footer it shows is already rendered.
  if (!_attached || _rows.dataCount == 0) {
    FLMPendingOffset pending{FLMPendingOffset::Kind::Offset};
    pending.contentOffset = *moved;
    [self scheduleOffset:pending];
    [self startFollowScroll:_inverted && *moved <= 0];
    return;
  }
  [_collectionView layoutIfNeeded];
  [self jumpTo:[self offsetTarget:*moved overflow:NO] animated:NO];
  // The content start is the visual bottom of an inverted list.
  [self startFollowScroll:_inverted && *moved <= 0];
}

- (void)mountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index
{
  [_slots insertChild:childComponentView atIndex:index];
}

- (void)unmountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index
{
  [_slots removeChild:childComponentView atIndex:index];
}

- (void)updateLayoutMetrics:(const LayoutMetrics &)layoutMetrics oldLayoutMetrics:(const LayoutMetrics &)oldLayoutMetrics
{
  const BOOL sameWidth = layoutMetrics.frame.size.width == oldLayoutMetrics.frame.size.width;
  _offsetBeforeLayout = sameWidth ? _collectionView.contentOffset.y : NAN;
  [super updateLayoutMetrics:layoutMetrics oldLayoutMetrics:oldLayoutMetrics];
  _nativeSource.layoutDirection = layoutMetrics.layoutDirection;
  const BOOL rightToLeft = layoutMetrics.layoutDirection == LayoutDirection::RightToLeft;
  if (rightToLeft != _rightToLeft) {
    _rightToLeft = rightToLeft;
    _layoutConfig.rightToLeft = rightToLeft;
    [self mirror];
    [self sendRowShape];
    [self configureLayoutRows];
    [self rebind];
  }
}

// Pre-rendered slots arrive with the data change they render ahead for, so the deferred data applies once they mount.
- (void)mountingTransactionDidMount:(const MountingTransaction &)transaction
               withSurfaceTelemetry:(const SurfaceTelemetry &)surfaceTelemetry
{
  // Whatever moved in this mount, the list or a view around it, can bring another part of it behind the keyboard.
  [_keyboardInset updateAfterLayoutFrom:_offsetBeforeLayout];
  _offsetBeforeLayout = NAN;
  [_slots pool].endBatch();
  if ([_slots takeRegisteredPrerendered] && _storeId != 0) {
    flume::Engine::instance().refresh(_storeId);
  }
  if (_spansArrive) {
    _spansArrive = NO;
    flume::Engine::instance().applyNow(_storeId);
  }
  [self requestSlotsFlush];
  // A row that mounts at its estimated length asks for no layout pass of its own.
  if (!_loaded && static_cast<const FlumeViewProps &>(*_props).loadCount >= 0) {
    [_collectionView setNeedsLayout];
  }
}

// One slot table per main run loop turn, and only when it, the grid cell width or the list width changed.
- (void)requestSlotsFlush
{
  if (_slotsFlushPending) {
    return;
  }
  _slotsFlushPending = YES;
  __weak FLMView *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    FLMView *view = weakSelf;
    if (view == nil) {
      return;
    }
    view->_slotsFlushPending = NO;
    auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(view->_eventEmitter);
    if (emitter != nullptr) {
      const CGFloat width = view->_collectionView.bounds.size.width;
      [view->_slots flushTo:*emitter cellWidth:[view->_layout gridCellWidth] width:width > 0 ? width : -1];
    }
  });
}

#pragma mark - The store

- (flume::ListLayout::TypeOf)typeOf
{
  const int storeId = _storeId;
  const flume::ListRows rows = _rows;
  return [storeId, rows](int position) { return FLMViewType(storeId, rows, position); };
}

// Reloads on every attach, so rows bound before a detach show the data and size they have now.
- (void)attach
{
  if (_attached || self.window == nil || _storeId == 0) {
    return;
  }
  _listener = std::make_unique<FLMStoreListener>(self);
  const float scale = self.traitCollection.displayScale > 0 ? self.traitCollection.displayScale : 1;
  const int count = flume::Engine::instance().attach(_storeId, _listener.get(), std::make_unique<FLMTextMeasurer>(), scale);
  [self sendRowShape];
  // A text size change while the list was off screen left its text measured at the old size.
  const CGFloat fontScale = RCTFontSizeMultiplier();
  if (_everAttached && fontScale != _fontScale) {
    flume::Engine::instance().invalidateMeasures(_storeId);
  }
  _fontScale = fontScale;
  _attached = YES;
  if (!_everAttached) {
    _openingArmed = YES;
  }
  // A return to the same rows keeps their lengths, so the offset still shows them; new data starts over.
  const BOOL sameRows = _everAttached && !_componentsMoved && count == _rows.dataCount;
  _componentsMoved = NO;
  _rows.dataCount = count;
  _itemCount = _rows.itemCount();
  _stickyIndices = flume::Engine::instance().stickyIndices(_storeId);
  _separatorBreaks = flume::Engine::instance().separatorBreaks(_storeId);
  _wideRows = flume::Engine::instance().wideRows(_storeId);
  _layout.knownLengths = flume::Engine::instance().rowLengths(_storeId);
  _layout.dataVersion = flume::Engine::instance().dataVersion(_storeId);
  [self configureLayoutRows];
  if (sameRows) {
    [_layout keepRows];
    [_layout measureAgain];
    [_layout takeKnownLengths];
  } else {
    [_layout resetWithCount:_itemCount typeOf:[self typeOf]];
    _snapPoint.reset();
  }
  flume::Engine::instance().shareLayout(_storeId, _layout.places);
  _everAttached = YES;
  _viewability.invalidate();
  [self lendSlotCells];
  [self reloadCollection];
  [self scheduleOpening];
}

// The list lands somewhere else with its next layout, so it leaves the card it rests on.
- (void)scheduleOffset:(const FLMPendingOffset &)pending
{
  _snapPoint.reset();
  [_layout scheduleOffset:pending];
}

// FlatList's initialScrollIndex, or the bottom of a list anchored there; an upright list opens at its top as it is.
- (void)scheduleOpening
{
  if (!_openingArmed || _rows.dataCount == 0) {
    return;
  }
  _openingArmed = NO;
  const BOOL opens = !_opened;
  _opened = YES;
  const std::optional<flume::Landing> landing = opens && !_initialScrollAtEnd
      ? flume::openingLanding(_initialScrollIndex, _initialViewPosition, _rows.dataCount)
      : std::nullopt;
  FLMPendingOffset pending{FLMPendingOffset::Kind::Edge};
  if (opens && _initialScrollAtEnd) {
    pending.edge = _inverted ? flume::VisualEdge::Top : flume::VisualEdge::Bottom;
  } else if (opens && _initialOffset >= 0) {
    pending = FLMPendingOffset{FLMPendingOffset::Kind::Offset};
    pending.contentOffset = _initialOffset;
  } else if (landing && !landing->contentEnd) {
    pending = FLMPendingOffset{FLMPendingOffset::Kind::Landing, _rows.position(landing->index), landing->viewPosition};
    pending.viewOffset = static_cast<float>(_initialViewOffset);
  } else if (landing) {
    pending.edge = _inverted ? flume::VisualEdge::Top : flume::VisualEdge::Bottom;
  } else if (_inverted || _stackFromEnd) {
    pending.edge = flume::VisualEdge::Bottom;
  } else {
    return;
  }
  pending.opens = opens && (_initialScrollAtEnd || landing);
  [self scheduleOffset:pending];
  // The React cells of a grid render once its width is known, which is after it opened.
  if (pending.opens && pending.kind == FLMPendingOffset::Kind::Edge) {
    _realign = FLMPendingTarget{FLMPendingTarget::Kind::End};
    _realigns = 0;
  }
  [self startFollowScroll:pending.kind == FLMPendingOffset::Kind::Edge && pending.edge == flume::VisualEdge::Bottom];
}

- (void)detach
{
  // Leaving the window or the store ends the command in flight, as a drag does.
  _topTap.cancel();
  [self stopGlide];
  _pendingTarget.reset();
  [self endCommand];
  // Whatever scroll or fling was under way ends here, measured only once the opening has landed.
  _systemGlide = NO;
  const BOOL measured = _opened && !_layout.hasPendingOffset;
  if (_scrollInFlight.end() && measured) {
    _follow.commandEnded([_layout distanceToVisualBottom], [self followViewport]);
  }
  if (_liftLength && measured) {
    _follow.dragEnded([self followDistanceSinceLift], [self followViewport]);
  }
  // A fling that never settled leaves with the list, so a later rest cannot spend its credit.
  _liftLength.reset();
  if (!_attached) {
    return;
  }
  // A waiting jump and a realign belong to the store being left.
  [self dropJump];
  auto &engine = flume::Engine::instance();
  engine.detach(_storeId);
  for (int holder : _holders) {
    engine.releaseHolder(_storeId, holder);
  }
  _holders.clear();
  _listener.reset();
  [self lendSlotCells];
  _attached = NO;
}

// A scroll that has not laid out yet binds its cells inside the next batch, at the old positions but from the new data.
// So they bind before the data changes.
- (void)layoutOwedRows
{
  if (_attached && _itemCount > 0 && !_layout.reloadPending) {
    [_collectionView layoutIfNeeded];
  }
}

// The data rows on the screen, by their positions before a change. Not from the cells, which have the pinned header far from its place.
- (std::vector<int>)shownDataRows
{
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  // A row whose edge rounds into the screen is not in view.
  std::vector<int> shown = [_layout itemsFrom:viewport.start + 0.5 to:viewport.start + viewport.length - 0.5];
  std::erase_if(shown, [&](int position) { return _rows.dataIndex(position) < 0; });
  return shown;
}

- (void)applyListOps:(const flume::ListOps &)ops count:(int)count
{
  if (!_attached) {
    return;
  }
  // The indices belong to this data, so every path below lays out with them.
  _stickyIndices = ops.sticky;
  _separatorBreaks = ops.breaks;
  _wideRows = ops.wide;
  _layout.knownLengths = flume::Engine::instance().rowLengths(_storeId);
  _layout.dataVersion = flume::Engine::instance().dataVersion(_storeId);
  if (FLMMovesNoRow(ops) && count == _rows.dataCount) {
    [_layout keepRows];
    [self configureLayoutRows];
    [_layout takeKnownLengths];
    return;
  }
  // Only what draws the rows changed, so each one keeps its length and its column until it measures again.
  if (ops.sameRows && count > 0 && count == _rows.dataCount) {
    [_layout keepRows];
    [self configureLayoutRows];
    [_layout measureAgain];
    [self lendSlotCells];
    [self reloadCollection];
    [self retargetJump];
    return;
  }
  // Keys moved between indices, so the next viewable set counts as changed, as FlatList resets its cache.
  _viewability.invalidate();
  [self forgetSnapRow];
  // An inverted or bottom-stacked list that refills goes back to its visual bottom. The index and end openings do not run again.
  if (count == 0) {
    _openingArmed = YES;
  }
  const flume::ListOps positions = _rows.positions(ops);
  flume::BatchUpdates batch = flume::toBatchUpdates(positions, static_cast<int>(_itemCount), _layout.reloadPending);
  const BOOL first = _rows.dataCount == 0;
  const BOOL hadEmptyRow = _rows.hasEmptyRow();
  const BOOL replaces = count > 0 && flume::replacesAll(batch, [self shownDataRows], static_cast<int>(_itemCount));
  // The store holds the new data from here on, and the layout measures the rows a batch can show from it.
  _rows.dataCount = count;
  const NSInteger itemCount = _rows.itemCount();
  // The follow keeps the visual bottom itself, so anchoring's bottom autoscroll stays out of the way while it is on.
  const auto &follow = static_cast<const FlumeViewProps &>(*_props).endFollow;
  flume::EdgeInserts edges = flume::insertedAtEdges(ops, count, _inverted);
  edges.visualBottom = edges.visualBottom && !follow.enabled;
  const bool append = flume::followTriggerOf(ops, count, _inverted) == flume::FollowTrigger::Append;
  const BOOL follows = _follow.follows(append ? flume::FollowTrigger::Append : flume::FollowTrigger::Data);
  const BOOL following = _follow.following();
  // The first rows and an empty row change reset and reload, so an armed opening lands before any of them binds.
  if (batch.reload || first || _rows.hasEmptyRow() != hadEmptyRow) {
    _realign.reset();
    _itemCount = itemCount;
    [self configureLayoutRows];
    [_layout resetWithCount:itemCount typeOf:[self typeOf]];
    _snapPoint.reset();
    [self lendSlotCells];
    [self reloadCollection];
    [self scheduleOpening];
    if (follows && !first) {
      [self scheduleVisualBottom];
    }
    [self retargetJump];
    return;
  }
  const std::vector<int> sticky = [self stickyPositions];
  const flume::LaneSpans spans = [self laneSpans];
  // From here on, as the rows around the viewport that measure first can move the offset too.
  _updating = YES;
  const flume::AnchorDecision anchor = [_layout prepareForOps:positions count:itemCount spans:spans edges:edges];
  __block std::vector<int> retyped;
  // An animated batch draws rows twice under a drag or a glide, and replays the growth after the end moved while it follows. Rows
  // that replace all the ones on the screen would fade in over an empty list.
  const BOOL animated = _itemAnimations && !replaces && !_collectionView.isDragging && !_collectionView.isDecelerating && !_pendingTarget &&
      !_glide.running() && !following;
  const BOOL resizes = animated && !batch.rebinds.empty();
  // UIKit binds a row in the batch by its previous position, which is another row once others come and go.
  const BOOL shifts = !batch.deletes.empty() || !batch.inserts.empty() || !batch.moves.empty();
  __block std::vector<int> others;
  void (^update)(void) = ^{
    self->_batches++;
    [self->_collectionView performBatchUpdates:^{
      self->_itemCount = itemCount;
      retyped = [self->_layout applyOps:positions
                                  count:itemCount
                                 typeOf:[self typeOf]
                                  spans:spans
                                 sticky:sticky
                                 breaks:self->_separatorBreaks];
      // The card can have another index from here on.
      if (!positions.removed.empty() || !positions.inserted.empty() || !positions.moved.empty()) {
        self->_snapPoint.reset();
      }
      [self->_collectionView deleteItemsAtIndexPaths:FLMIndexPaths(batch.deletes)];
      [self->_collectionView insertItemsAtIndexPaths:FLMIndexPaths(batch.inserts)];
      for (const auto &[from, to] : batch.moves) {
        [self->_collectionView moveItemAtIndexPath:[NSIndexPath indexPathForItem:from inSection:0]
                                       toIndexPath:[NSIndexPath indexPathForItem:to inSection:0]];
      }
      // With the batch, so UIKit moves the rows after a changed one in the same animation.
      if (resizes) {
        if (shifts) {
          [self dropRebindsOf:retyped];
        } else if (retyped.empty()) {
          [self->_collectionView reconfigureItemsAtIndexPaths:FLMIndexPaths(batch.reconfigures)];
        }
      }
    }
        completion:^(BOOL) {
          self->_batches--;
        }];
    if (!animated) {
      [self->_layout placeAfterBatch];
    }
    // UIKit reconfigures within one cell type only, so a row whose type changed is reloaded instead.
    std::vector<int> reconfigures;
    for (int index : batch.reconfigures) {
      if (std::find(retyped.begin(), retyped.end(), index) == retyped.end()) {
        reconfigures.push_back(index);
      }
    }
    if (!retyped.empty()) {
      [self reloadAtOnce:FLMIndexPaths(retyped)];
    }
    // Every changed row, so the cells UIKit prepared ahead of the viewport update too.
    if (resizes && shifts) {
      [self finishRebinds];
      reconfigures.clear();
      for (int next : others) {
        if (std::find(retyped.begin(), retyped.end(), next) == retyped.end()) {
          reconfigures.push_back(next);
        }
      }
    }
    if (!reconfigures.empty() && !(resizes && !shifts && retyped.empty())) {
      [self->_collectionView reconfigureItemsAtIndexPaths:FLMIndexPaths(reconfigures)];
    }
    [self endBatch];
  };
  if (animated) {
    if (resizes) {
      [_layout measureChangedRowsWithSpans:spans];
      if (shifts) {
        others = [self noteRebinds:batch.rebinds];
      }
    }
    update();
  } else {
    [UIView performWithoutAnimation:update];
  }
  _realign.reset();
  if (follows) {
    [self followToEndAnimated:append && follow.animateAppend];
  } else if (anchor.outcome == flume::AnchorOutcome::ScrollToEdge) {
    // Anchoring's own scroll replaces the command in flight, as on Android.
    [self endCommand];
    _pendingTarget.reset();
    _topTap.cancel();
    // Through the jump gate, so a React row added at the edge renders before the list lands on it.
    [self jumpTo:[self targetForVisualEdge:anchor.edge] animated:anchor.animated];
  }
  [self reindexSlotCells];
  [self retargetJump];
}

// UIKit fades an old cell out above the new one, so the old one is hidden as soon as the new one is there.
- (void)reloadAtOnce:(NSArray<NSIndexPath *> *)rows
{
  NSMutableDictionary<NSIndexPath *, UICollectionViewCell *> *old = [NSMutableDictionary new];
  for (NSIndexPath *row in rows) {
    old[row] = [_collectionView cellForItemAtIndexPath:row];
  }
  [_collectionView reloadItemsAtIndexPaths:rows];
  for (NSIndexPath *row in old) {
    UICollectionViewCell *cell = old[row];
    UICollectionViewCell *fresh = [_collectionView cellForItemAtIndexPath:row];
    if ([cell isKindOfClass:FLMCell.class] && [fresh isKindOfClass:FLMSlotCell.class]) {
      FLMHandOverPictures(cell.contentView, fresh.contentView);
    }
    cell.hidden = [_collectionView indexPathForCell:cell] == nil;
  }
}

- (void)endBatch
{
  if (_scrolledInBatch) {
    _scrolledInBatch = NO;
    [self tellScroll];
  }
  _updating = NO;
  // For a pass that sees the batch done.
  [_collectionView setNeedsLayout];
}

// Inserts and removes move rows without a rebind, so each slot's index follows its cell.
- (void)reindexSlotCells
{
  for (FLMSlotCell *cell in [_slots cells]) {
    NSIndexPath *path = [_collectionView indexPathForCell:cell];
    if (path != nil) {
      [_slots reindexCell:cell index:_rows.dataIndex(static_cast<int>(path.item))];
    }
  }
  for (FLMPartBox *box in [_slots boxes]) {
    UICollectionViewCell *cell = box.cell;
    NSIndexPath *path = cell != nil ? [_collectionView indexPathForCell:cell] : nil;
    if (path != nil) {
      [_slots reindexCell:box index:_rows.dataIndex(static_cast<int>(path.item))];
    }
  }
  // The look-ahead's positions now hold other keys, or the same keys at other indices.
  _aheadRows.reset();
  [self requestSlotsFlush];
}

#pragma mark - UICollectionViewDataSource

- (NSInteger)collectionView:(UICollectionView *)collectionView numberOfItemsInSection:(NSInteger)section
{
  return _attached ? _itemCount : 0;
}

- (UICollectionViewCell *)collectionView:(UICollectionView *)collectionView cellForItemAtIndexPath:(NSIndexPath *)indexPath
{
  const int position = static_cast<int>(indexPath.item);
  const int viewType = FLMViewType(_storeId, _rows, position);
  // Odd view types are React rows, shown by their slots.
  const BOOL react = viewType % 2 != 0;
  NSString *identifier = [NSString stringWithFormat:@"t%d", viewType];
  if (![_registered containsObject:identifier]) {
    [collectionView registerClass:react ? FLMSlotCell.class : FLMCell.class forCellWithReuseIdentifier:identifier];
    [_registered addObject:identifier];
  }
  if (react) {
    FLMSlotCell *cell = [collectionView dequeueReusableCellWithReuseIdentifier:identifier forIndexPath:indexPath];
    if (cell.owner == 0) {
      cell.owner = ++_nextHolderId;
      __weak FLMView *weakSelf = self;
      cell.onPrepareForReuse = ^(FLMSlotCell *reused) {
        [weakSelf releaseSlotCell:reused];
      };
    }
    cell.mirrored = _mirrored;
    [self bindSlotCell:cell position:position viewType:viewType];
    return cell;
  }
  FLMCell *cell = [collectionView dequeueReusableCellWithReuseIdentifier:identifier forIndexPath:indexPath];
  if (cell.holderId == 0) {
    cell.holderId = ++_nextHolderId;
    // The index is read at press time, so a reused cell reports the row it shows now.
    __weak FLMView *weakSelf = self;
    cell.onPress = ^(FLMCell *row, NSString *pressId, FLMPressKind kind, FLMPressPlace place, BOOL pressNext) {
      [weakSelf emitPress:kind of:row pressId:pressId place:place pressNext:pressNext];
    };
    cell.takesPress = ^BOOL(FLMCell *row) {
      FLMView *view = weakSelf;
      return view != nil && view->_rowsPressable && [view takesPressOn:row] && ![view swallowsTapsOn:nil];
    };
    cell.onImage = ^(const std::string &key, NSString *imageId, FLMImageStage stage, CGSize size, NSString *error) {
      [weakSelf emitImage:imageId of:key stage:stage size:size error:error];
    };
    cell.onLayout = ^(const std::string &key, NSString *layoutId, CGRect frame) {
      [weakSelf emitLayout:layoutId of:key frame:frame];
    };
    cell.onTextLines = ^(const std::string &key, NSString *linesId, const std::vector<float> &lines) {
      [weakSelf emitTextLines:lines ofText:linesId of:key];
    };
    cell.takesLongPress = ^BOOL {
      FLMView *view = weakSelf;
      return view != nil && view->_takesLongPress;
    };
    cell.onPlace = ^(FLMCell *placed, NSInteger position) {
      [weakSelf rebindCell:placed placedAt:position];
    };
  }
  cell.mirrored = _mirrored;
  // One that left the screen can be another row's by now.
  [_rebinds removeObjectForKey:cell];
  [self bindCell:cell position:position];
  return cell;
}

// The cells of the changed rows whose new length the layout has. Answers the other changed rows, which UIKit binds after the batch,
// also those without a cell: UIKit can bring back one that it is just taking away.
- (std::vector<int>)noteRebinds:(const std::vector<std::pair<int, int>> &)rebinds
{
  std::vector<int> others;
  _rebinds = [NSMapTable strongToStrongObjectsMapTable];
  for (const auto &[previous, next] : rebinds) {
    UICollectionViewCell *cell = nil;
    if ([_layout measuredChangedRow:next]) {
      cell = [_collectionView cellForItemAtIndexPath:[NSIndexPath indexPathForItem:previous inSection:0]];
    }
    if ([cell isKindOfClass:FLMCell.class]) {
      [_rebinds setObject:@(next) forKey:(FLMCell *)cell];
    } else {
      others.push_back(next);
    }
  }
  return others;
}

- (void)dropRebindsOf:(const std::vector<int> &)rows
{
  for (FLMCell *cell in _rebinds.keyEnumerator.allObjects) {
    if (std::find(rows.begin(), rows.end(), [_rebinds objectForKey:cell].intValue) != rows.end()) {
      [_rebinds removeObjectForKey:cell];
    }
  }
}

// UIKit gives a cell its new place inside the batch's animation, so what is in the row moves along with it.
- (void)rebindCell:(FLMCell *)cell placedAt:(NSInteger)position
{
  NSNumber *next = [_rebinds objectForKey:cell];
  if (next != nil && next.integerValue == position && UIView.inheritedAnimationDuration > 0) {
    [_rebinds removeObjectForKey:cell];
    [self bindCell:cell position:next.intValue];
  }
}

// The changed rows that kept their place, which nothing moves along.
- (void)finishRebinds
{
  NSMapTable<FLMCell *, NSNumber *> *left = _rebinds;
  _rebinds = nil;
  if (left.count == 0) {
    return;
  }
  [UIView animateWithDuration:kFLMBatchSeconds
                        delay:0
       usingSpringWithDamping:1
        initialSpringVelocity:0
                      options:UIViewAnimationOptionAllowUserInteraction
                   animations:^{
                     for (FLMCell *cell in left) {
                       const int position = [left objectForKey:cell].intValue;
                       UICollectionViewCell *shown =
                           [self->_collectionView cellForItemAtIndexPath:[NSIndexPath indexPathForItem:position inSection:0]];
                       // Another cell that shows the row by now has its content, and its React parts.
                       if (shown == nil || shown == cell) {
                         [self bindCell:cell position:position];
                       }
                     }
                   }
                   completion:nil];
}

- (void)bindCell:(FLMCell *)cell position:(int)position
{
  const CGFloat cross = [_layout bindCrossLengthForItem:position];
  cell.nativeSource = _nativeSource;
  cell.rowParts = _rowParts;
  cell.stretches = !_horizontal && _layoutConfig.lanes > 1 && !_layoutConfig.masonry;
  if ([cell bindStore:_storeId
                index:_rows.dataIndex(position)
                width:_horizontal ? NAN : cross
               height:_horizontal ? cross : NAN
           horizontal:_horizontal]) {
    _holders.insert(cell.holderId);
    // UIKit asks the layout nothing when a cell is as long as its estimate.
    [_layout confirmLength:cell.length forItem:position];
    [self showPartsOf:cell position:position];
  }
}

- (void)showPartsOf:(FLMCell *)cell position:(int)position
{
  const int index = position >= 0 && position < _rows.itemCount() ? _rows.dataIndex(position) : -1;
  if (cell.hasParts && index >= 0) {
    [cell showPartsWithKey:flume::Engine::instance().keyAt(_storeId, index) index:index];
  }
}

// A React row's cell takes its key's slot, and shows its view at once when the slot has mounted.
- (void)bindSlotCell:(FLMSlotCell *)cell position:(int)position viewType:(int)viewType
{
  if (position < 0 || position >= _rows.itemCount()) {
    return;
  }
  const flume::SlotRequest request = [self slotRequestAt:position viewType:viewType];
  // UIKit can drop a cell it prepared for this row and keep it unreused, so a new cell takes its slot over.
  for (int slot : [_slots pool].slotsFor(request.kind, request.key)) {
    FLMSlotCell *holder = [_slots cellForSlot:slot];
    if (holder != nil && holder != cell && [_slots pool].groupOf(slot) == request.group &&
        [_collectionView indexPathForCell:holder] == nil) {
      [_slots releaseCell:holder];
    }
  }
  [_slots bindCell:cell
             group:request.group
              kind:request.kind
               key:[NSString stringWithUTF8String:request.key.c_str()]
             index:request.index];
  [self applySlotSize:[_slots viewForSlot:cell.slot] position:position];
  [self requestSlotsFlush];
}

// A list component has one slot key of its own, a data row its item's.
- (flume::SlotRequest)slotRequestAt:(int)position viewType:(int)viewType
{
  const flume::SlotGroup group{viewType};
  switch (_rows.kind(position)) {
    case flume::RowKind::Header:
      return flume::SlotRequest{group, flume::kSlotHeader, "header", -1};
    case flume::RowKind::Empty:
      return flume::SlotRequest{group, flume::kSlotEmpty, "empty", -1};
    case flume::RowKind::Footer:
      return flume::SlotRequest{group, flume::kSlotFooter, "footer", -1};
    case flume::RowKind::Data:
      break;
  }
  const int index = _rows.dataIndex(position);
  return flume::SlotRequest{group, flume::kSlotRow, flume::Engine::instance().keyAt(_storeId, index), index};
}

// The length of a mounted slot of the row laid out at the row's cross length, -1 when none is.
- (CGFloat)slotLengthAt:(int)position
{
  const flume::SlotRequest request = [self slotRequestAt:position viewType:FLMViewType(_storeId, _rows, position)];
  const CGFloat cross = [_layout bindCrossLengthForItem:position];
  for (int slot : [_slots pool].slotsFor(request.kind, request.key)) {
    const CGSize size = [_slots viewForSlot:slot].layoutSize;
    if (size.width > 0 && std::fabs((_horizontal ? size.height : size.width) - cross) <= kFLMSlotCrossSlop) {
      return _horizontal ? size.width : size.height;
    }
  }
  return -1;
}

// A slot's size reaches the row that shows it, or the row its key sits at when no cell shows it.
- (void)applySlotSize:(FLMSlotView *)view position:(int)position
{
  if (view == nil || !_attached || position < 0 || position >= std::min<NSInteger>(_itemCount, _rows.itemCount())) {
    return;
  }
  const CGFloat length = [self slotLengthAt:position];
  if (length >= 0) {
    [_layout setLength:length forItem:position];
  }
}

- (int)positionOfSlot:(int)slot
{
  NSIndexPath *path = [_collectionView indexPathForCell:[_slots cellForSlot:slot]];
  if (path != nil) {
    return static_cast<int>(path.item);
  }
  const std::optional<flume::SlotEntry> entry = [_slots pool].entry(slot);
  if (entry && entry->kind == flume::kSlotHeader) {
    return _rows.header ? 0 : -1;
  }
  if (entry && entry->kind == flume::kSlotEmpty) {
    return _rows.hasEmptyRow() ? _rows.headerCount() : -1;
  }
  if (entry && entry->kind == flume::kSlotFooter) {
    return _rows.footer ? _rows.itemCount() - 1 : -1;
  }
  if (!entry || entry->index < 0 || entry->index >= _rows.dataCount ||
      flume::Engine::instance().keyAt(_storeId, entry->index) != entry->key) {
    return -1;
  }
  return _rows.position(entry->index);
}

// A part is as large as its place in the row, so its size moves nothing.
- (void)slotViewDidResize:(FLMSlotView *)view
{
  if (view.kind >= flume::kSlotPart) {
    return;
  }
  [self applySlotSize:view position:[self positionOfSlot:view.slot]];
}

// A slot mounts complete and laid out, so its row can take its size.
- (void)slotRendered:(int)slot
{
  FLMSlotView *view = [_slots viewForSlot:slot];
  if (view.kind >= flume::kSlotPart) {
    // The next layout tells React where the part shows.
    [_collectionView setNeedsLayout];
    return;
  }
  [self applySlotSize:view position:[self positionOfSlot:slot]];
  [self jumpSlotRendered:slot];
}

- (void)releaseSlotCell:(FLMSlotCell *)cell
{
  if (cell.slot != 0) {
    [_slots releaseCell:cell];
    [self requestSlotsFlush];
  }
}

// UIKit configures a reload's new cells before it lets the old ones go, so the slots wait, lent, for the new cells.
- (void)lendSlotCells
{
  [_slots detachAll];
  _reclaimSlots = YES;
  _aheadRows.reset();
  [self requestSlotsFlush];
}

// A cell UIKit kept after it left the screen can come back without a new cellForItem.
- (void)collectionView:(UICollectionView *)collectionView
       willDisplayCell:(UICollectionViewCell *)cell
    forItemAtIndexPath:(NSIndexPath *)indexPath
{
  ((FLMRowCell *)cell).mirrored = _mirrored;
  if ([cell isKindOfClass:FLMSlotCell.class]) {
    const int position = static_cast<int>(indexPath.item);
    [self bindSlotCell:(FLMSlotCell *)cell position:position viewType:FLMViewType(_storeId, _rows, position)];
  } else {
    [self showPartsOf:(FLMCell *)cell position:static_cast<int>(indexPath.item)];
  }
}

- (void)collectionView:(UICollectionView *)collectionView
    didEndDisplayingCell:(UICollectionViewCell *)cell
      forItemAtIndexPath:(NSIndexPath *)indexPath
{
  if ([cell isKindOfClass:FLMSlotCell.class]) {
    [self releaseSlotCell:(FLMSlotCell *)cell];
  } else {
    [(FLMCell *)cell releaseParts];
  }
}

// A row's length before any cell shows it: a worklet row binds into a holder of its own, a React row reads its slot.
- (CGFloat)measureItem:(NSInteger)position
{
  auto &engine = flume::Engine::instance();
  if (!_attached || position < 0 || position >= _rows.itemCount()) {
    return -1;
  }
  const int index = _rows.dataIndex(static_cast<int>(position));
  if (index < 0 || engine.viewType(_storeId, index) % 2 != 0) {
    return [self slotLengthAt:static_cast<int>(position)];
  }
  if (_measureHolder == 0) {
    _measureHolder = ++_nextHolderId;
  }
  const CGFloat cross = [_layout bindCrossLengthForItem:position];
  const uint64_t start = FLMBindStats.enabled ? clock_gettime_nsec_np(CLOCK_UPTIME_RAW) : 0;
  if (!engine.bind(_storeId, _measureHolder, index, _horizontal ? NAN : cross,
                   _horizontal ? cross : NAN, _measureBatch)) {
    return -1;
  }
  _holders.insert(_measureHolder);
  if (start != 0) {
    [FLMBindStats recordMeasure:static_cast<int64_t>(clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - start)];
  }
  return _horizontal ? _measureBatch.rootWidth : _measureBatch.rootHeight;
}

#pragma mark - UIScrollViewDelegate

// The insets bound the viewport the layout measures inside.
- (void)scrollViewDidChangeAdjustedContentInset:(UIScrollView *)scrollView
{
  [_layout showWindow];
  [_layout keepVisibleEnd:_visibleEnd];
  [_layout invalidateLayout];
}

// The scroll event goes out only with a handler; drag and momentum events once per gesture.
- (void)emitScrollEvents:(const std::vector<flume::ScrollEventKind> &)kinds velocity:(CGPoint)velocity
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  if (emitter == nullptr) {
    return;
  }
  for (flume::ScrollEventKind kind : kinds) {
    if (kind == flume::ScrollEventKind::Scroll && !_emitScrollEvents) {
      continue;
    }
    const CGPoint released = kind == flume::ScrollEventKind::EndDrag ? velocity : CGPointZero;
    // UIKit's content size can lag the layout's by a batch, so an inverted offset written in between counts from the old end.
    FLMEmitScrollEvent(*emitter, kind, _collectionView, _horizontal, _inverted, _mirrored, released,
                       [_layout collectionViewContentSize], [_layout contentBox]);
  }
}

- (void)scrollViewDidScroll:(UIScrollView *)scrollView
{
  // The content has its new length once the batch is in.
  if (_updating) {
    _scrolledInBatch = YES;
    return;
  }
  [self tellScroll];
}

- (void)tellScroll
{
  const CGRect bounds = _collectionView.bounds;
  const UIEdgeInsets inset = _collectionView.adjustedContentInset;
  _visibleEnd = _horizontal ? CGRectGetMaxX(bounds) - inset.right : CGRectGetMaxY(bounds) - inset.bottom;
  const CGFloat offset = _horizontal ? bounds.origin.x : bounds.origin.y;
  // Any scroll takes the list off its point, UIKit's own for a screen reader too.
  if (!_collectionView.layingOut && !_updating) {
    _snapPoint.reset();
    _towardStart = offset < _scrolledTo;
  }
  _scrolledTo = offset;
  // Before the event, whose handler can ask where the list is.
  if (_attached && !_updating && !_layout.reloadPending) {
    [_layout showWindow];
  }
  _toldToEnd = [self offsetToEnd];
  if (_emitScrollEvents && _scrollEvents.scrolled(CACurrentMediaTime() * 1000)) {
    [self emitScrollEvents:std::vector<flume::ScrollEventKind>{flume::ScrollEventKind::Scroll} velocity:CGPointZero];
  }
}

- (CGFloat)offsetToEnd
{
  const CGSize content = [_layout collectionViewContentSize];
  const CGPoint offset = _collectionView.contentOffset;
  return _horizontal ? content.width - offset.x : content.height - offset.y;
}

// JS counts the offset of an inverted list from its end, so content that grows under the view moves it, and UIKit scrolls nothing.
- (void)tellContentMove
{
  if (_inverted == (_horizontal && _mirrored) || !_emitScrollEvents) {
    return;
  }
  const CGFloat toEnd = [self offsetToEnd];
  const BOOL moved = std::fabs(toEnd - _toldToEnd) > 0.5;
  _toldToEnd = toEnd;
  if (moved && _scrollEvents.moved(CACurrentMediaTime() * 1000)) {
    [self emitScrollEvents:std::vector<flume::ScrollEventKind>{flume::ScrollEventKind::Scroll} velocity:CGPointZero];
  }
}

// React rows show bare under UIKit's own glide, so a list that can show them scrolls to its top through the jump gate.
- (BOOL)scrollViewShouldScrollToTop:(UIScrollView *)scrollView
{
  [self endCommand];
  if (_attached && _rows.dataCount > 0 && [self showsReactRows]) {
    // The visual top, which is the content end when inverted.
    const BOOL end = _inverted;
    // A glide still running must not re-land on its old target while this jump waits for its rows.
    _pendingTarget.reset();
    // Nor end while the jump waits, which would report the scroll to top before the list gets there.
    [self stopGlide];
    // Marked first, as a jump with its rows ready glides at once, and this glide's end reports the scroll to top.
    _topTap.begin();
    [self scrollToTarget:FLMPendingTarget{end ? FLMPendingTarget::Kind::End : FLMPendingTarget::Kind::Start,
                                          end ? _rows.dataCount - 1 : 0, end ? 1.0 : 0.0, 0}
                animated:YES];
    return NO;
  }
  // The status bar tap's own animation ends in scrollViewDidScrollToTop:, never in a command's glide.
  _pendingTarget.reset();
  [self stopGlide];
  [self dropJump];
  [self reclaimGlideSlots];
  // UIKit glides on y to the top inset unless the list is already there, and reports it in scrollViewDidScrollToTop:.
  [self startFollowScroll:NO
              systemGlide:std::fabs(_collectionView.contentOffset.y + _collectionView.adjustedContentInset.top) > 0.5];
  return YES;
}

- (void)scrollViewDidScrollToTop:(UIScrollView *)scrollView
{
  _systemGlide = NO;
  [self settleCommand];
  [self emitScrollEvents:std::vector<flume::ScrollEventKind>{flume::ScrollEventKind::ScrollToTop} velocity:CGPointZero];
}

- (BOOL)showsReactRows
{
  return _rows.header || _rows.footer || flume::Engine::instance().hasReactKinds(_storeId);
}

// A field that is typed in stays in view, with the header it is in.
- (BOOL)pinnedHeaderHasFocus
{
  UIView *input = _layout.hidesPinnedOnScroll ? FLMFirstResponderIn(_collectionView) : nil;
  if (input == nil) {
    return NO;
  }
  for (const int position : {_layout.pinsListHeader ? 0 : -1, _layout.pinnedIndex}) {
    UICollectionViewCell *cell =
        position < 0 ? nil : [_collectionView cellForItemAtIndexPath:[NSIndexPath indexPathForItem:position inSection:0]];
    if (cell != nil && [input isDescendantOfView:cell]) {
      return YES;
    }
  }
  return NO;
}

- (void)scrollViewWillBeginDragging:(UIScrollView *)scrollView
{
  // The finger takes the list from any scroll in flight, so that scroll reports no end of its own.
  _follow.dragBegan();
  _scrollInFlight.end();
  _systemGlide = NO;
  _liftLength.reset();
  _pendingTarget.reset();
  [self stopGlide];
  _snapPoint.reset();
  [_layout scrollBegan];
  _layout.keepsPinned = [self pinnedHeaderHasFocus];
  [self dropJump];
  [self endCommand];
  _topTap.cancel();
  [self reclaimGlideSlots];
  [self chooseSnapping];
  // The list takes the touch, so no React handler under it may still press, as on Android.
  FLMCancelJSTouches(self);
  [self emitScrollEvents:_scrollEvents.willBeginDragging() velocity:CGPointZero];
  _viewability.interact();
  [self evaluateViewability];
}

// A touch that stops a fling or a glide, or that never mode spends on the keyboard, never reaches JS, as ScrollView claims it.
- (BOOL)listTouchedDown:(UIView *)hit
{
  BOOL stops = NO;
  if (_collectionView.scrollEnabled) {
    stops = _collectionView.isDecelerating || _glide.running() || _glidePaused;
    _systemGlide = NO;
    // A touch that stops a fling settles the drag behind it, whatever UIKit reports next.
    if (_collectionView.isDecelerating) {
      _follow.dragEnded([self followDistanceSinceLift], [self followViewport]);
    }
    // The touch stops a glide in place and ends it there, once, since hitTest runs twice per touch.
    if (_glide.running() || _glidePaused) {
      _topTap.cancel();
      _snap.reset();
      _pendingTarget.reset();
      _realign.reset();
      // A jump waiting in the gate goes with it, a paused glide's or a newer scroll's, whose command ends here too.
      const BOOL waited = _jumps.pending() || _readyJump;
      [self dropJump];
      [self endGlide];
      if (waited) {
        [self landCommand];
      }
    }
  }
  if (stops || [self swallowsTapsOn:hit]) {
    FLMWithholdJSTouch(self);
  }
  return stops;
}

#pragma mark - List events

// After every layout pass, scroll frames included.
- (void)listDidLayout
{
  if (_layout.leads) {
    return;
  }
  // The reload's cells have bound by now, so the lent slots none took become released ones.
  if (_reclaimSlots && _attached) {
    _reclaimSlots = NO;
    [_slots pool].reclaim();
    [self requestSlotsFlush];
  }
  // UIKit lays out inside a batch before it moves the offset.
  if (_attached && !_updating) {
    [_layout showWindow];
    // A finger, an animation or the app can take it past its end on purpose.
    if (![self isMoving] && !_collectionView.isTracking && !_scrollToOverflowEnabled && UIView.inheritedAnimationDuration == 0) {
      [_layout keepBeforeEnd];
    }
    [_layout tellSeen];
    [self evaluateFirstVisible];
    [self tellContentMove];
  }
  [self renderAhead];
  [self sizeEmptyRow];
  [self evaluateViewability];
  [self evaluateEdges];
  [self evaluateFit];
  [self evaluateContentSize];
  [self evaluateSticky];
  [self evaluateLoad];
  if (_realign) {
    __weak FLMView *weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
      [weakSelf realignIfIdle];
    });
  }
  // As Android settles on each layout pass, so a realign that new data cleared still ends its command.
  [self settleCommand];
  [self keepSnapPoint];
  [self restFollow];
  // A press starts only at rest, so the shadow tree learns where React rows show only then.
  if (![self isMoving] || !_collectionView.scrollEnabled) {
    [self writeShadowOrigins];
  }
}

- (BOOL)isMoving
{
  return _collectionView.isDragging || _collectionView.isDecelerating || _pendingTarget.has_value() || _glide.running();
}

// React rows within drawDistance past each visible edge render ahead, so a fling never reaches one still rendering.
- (void)renderAhead
{
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  if (!_attached || viewport.length <= 0) {
    return;
  }
  // A waiting jump owns the rows it will show, and its landing is not where the list rests.
  if (_jumps.pending() || _readyJump) {
    return;
  }
  const double drawDistance = static_cast<const FlumeViewProps &>(*_props).drawDistance;
  const CGFloat distance = drawDistance < 0 ? viewport.length : drawDistance;
  const CGFloat end = viewport.start + viewport.length;
  std::vector<int> window = [_layout itemsFrom:viewport.start - distance to:end + distance];
  const std::vector<int> visible = [_layout itemsFrom:viewport.start to:end];
  const auto shown = std::minmax_element(visible.begin(), visible.end());
  // With the ones that a masonry list wants to measure before the list gets there.
  const int count = static_cast<int>(std::min<NSInteger>(_itemCount, _rows.itemCount()));
  int more = kFLMAheadItems;
  std::vector<int> worklets;
  for (const int position : visible.empty() ? std::vector<int>() : [_layout itemsAheadOf:*shown.first most:INT_MAX]) {
    if (position >= count) {
      continue;
    }
    if (FLMViewType(_storeId, _rows, position) % 2 == 0) {
      if (static_cast<int>(worklets.size()) < kFLMAheadItems) {
        worklets.push_back(position);
      }
    } else if (more > 0 && std::find(window.begin(), window.end(), position) == window.end()) {
      window.push_back(position);
      more--;
    }
  }
  if (!_updating) {
    [_layout measureAhead:worklets];
  }
  if (_aheadRows == window) {
    return;
  }
  _aheadRows = window;
  const auto bounds = std::minmax_element(window.begin(), window.end());
  std::vector<flume::SlotRequest> rows;
  for (int position : window) {
    const BOOL onScreen = !visible.empty() && position >= *shown.first && position <= *shown.second;
    const int viewType = position < count && !onScreen ? FLMViewType(_storeId, _rows, position) : 0;
    if (viewType % 2 != 0) {
      rows.push_back([self slotRequestAt:position viewType:viewType]);
    }
  }
  // A sticky row pins from far outside the window, so the rows that pin a drawDistance either way render ahead too.
  for (const CGFloat edge : {viewport.start - distance, viewport.start + distance}) {
    const int pinned = [_layout pinnedIndexAt:edge];
    const int viewType = pinned >= 0 && pinned < count ? FLMViewType(_storeId, _rows, pinned) : 0;
    if (viewType % 2 != 0) {
      rows.push_back([self slotRequestAt:pinned viewType:viewType]);
    }
  }
  // The list's own header can be out of view while it pins, and an input in it has to keep its text.
  if (_layout.pinsListHeader && (window.empty() || *bounds.first > 0)) {
    rows.push_back([self slotRequestAt:0 viewType:FLMViewType(_storeId, _rows, 0)]);
  }
  [_slots pool].keepAhead(rows);
  if ([_slots pool].dirty()) {
    [self requestSlotsFlush];
  }
}

// The empty row fills what the header and footer leave of the viewport, so its content centers in the visible area.
- (void)sizeEmptyRow
{
  if (!_attached) {
    return;
  }
  if (_rows.hasEmptyRow()) {
    const float length = static_cast<float>([_layout emptyMinLength]);
    for (int slot : [_slots pool].slotsFor(flume::kSlotEmpty, "empty")) {
      [_slots pool].setMinMain(slot, length);
    }
  }
  // A growing footer takes what the other rows leave, as a FlatList footer with flex: 1 under flexGrow content.
  if (_rows.footer) {
    const float length = static_cast<float>([_layout growMinLength]);
    for (int slot : [_slots pool].slotsFor(flume::kSlotFooter, "footer")) {
      [_slots pool].setMinMain(slot, length);
    }
  }
  if ([_slots pool].dirty()) {
    [self requestSlotsFlush];
  }
}

#pragma mark - Shadow tree origins

- (void)updateState:(const State::Shared &)state oldState:(const State::Shared &)oldState
{
  _state = std::static_pointer_cast<const FlumeViewShadowNode::ConcreteState>(state);
  if (_nativeSource == nil && _state != nullptr) {
    _nativeSource = [[FLMNativeSource alloc] initWithContainer:_state->getData().container
                                                       expoApp:static_cast<const FlumeViewProps &>(*_props).expoApp];
  }
  if (oldState == nullptr) {
    _offsetWritten = NO;
    [self writeShadowOrigins];
  }
}

// measure() inside a React cell reads the scroll and the cell's origin from the shadow tree, as ScrollView's content does.
- (void)writeShadowOrigins
{
  NSArray<FLMSlotCell *> *cells = [_slots cells];
  NSArray<FLMPartBox *> *boxes = [_slots boxes];
  if (_state == nullptr || (cells.count == 0 && boxes.count == 0)) {
    return;
  }
  // React measures on screen, where a mirrored list counts from its right edge.
  CGPoint offset = _collectionView.contentOffset;
  offset.x = _mirrored ? -offset.x : offset.x;
  if (!_offsetWritten || !CGPointEqualToPoint(offset, _writtenOffset)) {
    _offsetWritten = YES;
    _writtenOffset = offset;
    const facebook::react::Point point{static_cast<Float>(offset.x), static_cast<Float>(offset.y)};
    _state->updateState([point](const FlumeViewState &old) -> StateData::Shared {
      if (old.contentOffset == point) {
        return nullptr;
      }
      auto next = std::make_shared<FlumeViewState>(old);
      next->contentOffset = point;
      return next;
    });
  }
  for (FLMSlotCell *cell in cells) {
    [self writeOriginOf:cell frame:cell.frame];
  }
  for (FLMPartBox *box in boxes) {
    [self writeOriginOf:box frame:[_collectionView convertRect:box.bounds fromView:box]];
  }
}

- (void)writeOriginOf:(id<FLMSlotHolder>)holder frame:(CGRect)frame
{
  FLMSlotView *view = holder.view;
  if (view != nil && view.superview == holder.slotParent) {
    const CGPoint list = _collectionView.frame.origin;
    const CGFloat x = _mirrored ? _collectionView.bounds.size.width - CGRectGetMaxX(frame) : frame.origin.x;
    [view writeOrigin:CGPointMake(list.x + x, list.y + frame.origin.y)];
  }
}

- (void)evaluateFit
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  const double asked = props.fitLength;
  if (!_attached || emitter == nullptr || asked < 0 || props.fitCount != _rows.dataCount) {
    return;
  }
  const CGFloat content = [_layout contentLength];
  const CGFloat frame = _collectionView.bounds.size.height;
  if (content == _sentFitLength || ![_layout measuredWithin:frame] ||
      !flume::contentFitChanged(asked, content, frame)) {
    return;
  }
  _sentFitLength = content;
  emitter->onFitLength({content});
}

- (void)evaluateFirstVisible
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  if (emitter == nullptr || !static_cast<const FlumeViewProps &>(*_props).emitFirstVisible) {
    return;
  }
  const auto shown = _layout.places.access().shown();
  const int index = shown ? shown->reading.first : -1;
  if (index < 0) {
    return;
  }
  std::string key = flume::Engine::instance().keyAt(_storeId, index);
  // New rows above give the same row another index.
  if (index != _sentFirst || key != _sentFirstKey) {
    _sentFirst = index;
    _sentFirstKey = key;
    emitter->onFirstVisibleChange({index, std::move(key)});
  }
}

- (void)evaluateSticky
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  if (!_attached || emitter == nullptr || !props.emitStickyChange) {
    return;
  }
  const int position = _layout.pinnedIndex;
  const int index = position < 0 ? -1 : _rows.dataIndex(position);
  std::string key = index < 0 ? std::string() : flume::Engine::instance().keyAt(_storeId, index);
  // Another header can take the index of the one before it.
  if (index != _sentSticky || key != _sentStickyKey) {
    _sentSticky = index;
    _sentStickyKey = key;
    emitter->onStickyChange({index, std::move(key)});
  }
}

// Rows still on their way from JS, or waiting for their React content, hold the event back.
- (void)evaluateLoad
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  if (_loaded || !_attached || emitter == nullptr || props.loadCount != _rows.dataCount) {
    return;
  }
  NSArray<UICollectionViewCell *> *shown = _collectionView.visibleCells;
  if (shown.count == 0 && _rows.itemCount() > 0) {
    return;
  }
  for (UICollectionViewCell *cell in shown) {
    if ([cell isKindOfClass:FLMSlotCell.class] && ((FLMSlotCell *)cell).view == nil) {
      return;
    }
  }
  _loaded = YES;
  emitter->onListLoad({NSDate.date.timeIntervalSince1970 * 1000});
}

- (void)evaluateContentSize
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  if (!_attached || emitter == nullptr || !props.emitContentSize) {
    return;
  }
  const CGSize bounds = _collectionView.bounds.size;
  const flume::ContentSize size = flume::contentSizeFor(_horizontal, [_layout contentBox], bounds.width, bounds.height);
  if (auto sent = _contentSizeWatch.report(size.width, size.height, 1.0 / MAX(self.traitCollection.displayScale, 1.0))) {
    // Unique, so sizes queued while JS is busy collapse to the latest one, as Android's coalescing does.
    emitter->dispatchUniqueEvent("contentSizeChange", [width = sent->width, height = sent->height](facebook::jsi::Runtime &runtime) {
      auto payload = facebook::jsi::Object(runtime);
      payload.setProperty(runtime, "width", width);
      payload.setProperty(runtime, "height", height);
      return payload;
    });
  }
}

- (void)evaluateEdges
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  const CGSize size = _collectionView.bounds.size;
  if (!_attached || emitter == nullptr || size.width <= 0 || size.height <= 0) {
    return;
  }
  const UIEdgeInsets insets = _collectionView.adjustedContentInset;
  const CGPoint offset = _collectionView.contentOffset;
  const CGSize content = _collectionView.contentSize;
  const flume::EdgeDistances distances = _horizontal
      ? flume::edgeDistances(offset.x, content.width, size.width, insets.left, insets.right, _inverted)
      : flume::edgeDistances(offset.y, content.height, size.height, insets.top, insets.bottom, _inverted);
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  const flume::EdgeHits hits = _edges.update(distances, _rows.dataCount, static_cast<float>(viewport.length),
                                             props.startReachedThreshold, props.endReachedThreshold);
  if (hits.end) {
    emitter->onEndReached({hits.distances.fromEnd});
  }
  if (hits.start) {
    emitter->onStartReached({hits.distances.fromStart});
  }
}

- (void)evaluateViewability
{
  if (_viewability.all().empty() || !_attached) {
    return;
  }
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  // Only data rows are viewable items, reported at their data indices.
  std::vector<flume::ItemSpan> spans;
  for (const flume::ItemSpan &span : [_layout spansIn:viewport]) {
    const int index = _rows.dataIndex(span.index);
    if (index >= 0) {
      spans.push_back(flume::ItemSpan{index, span.start, span.end});
    }
  }
  const int storeId = _storeId;
  const auto keyAt = [storeId](int index) { return flume::Engine::instance().keyAt(storeId, index); };
  for (auto &[id, tracker] : _viewability.all()) {
    const auto keyed = tracker.keyed(tracker.compute(static_cast<float>(viewport.length), spans), keyAt);
    if (!keyed) {
      continue;
    }
    if (tracker.config.minimumViewTimeMs <= 0) {
      [self emitViewability:tracker.report(*keyed) to:id];
    } else {
      [self reportViewable:*keyed to:id after:tracker.config.minimumViewTimeMs];
    }
  }
}

- (void)reportViewable:(std::vector<flume::ViewToken>)scheduled to:(int)callback after:(double)delayMs
{
  __weak FLMView *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(delayMs * NSEC_PER_MSEC)),
                 dispatch_get_main_queue(), ^{
                   FLMView *view = weakSelf;
                   flume::ViewabilityTracker *tracker =
                       view != nil && view->_attached ? view->_viewability.find(callback) : nullptr;
                   if (tracker != nullptr) {
                     [view emitViewability:tracker->reportDelayed(scheduled) to:callback];
                   }
                 });
}

- (void)emitViewability:(const std::optional<flume::ViewabilityReport> &)report to:(int)callback
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  if (!report || emitter == nullptr) {
    return;
  }
  FlumeViewEventEmitter::OnViewableItemsChanged event;
  event.id = callback;
  for (const flume::ViewToken &token : report->viewable) {
    event.viewable.push_back({token.index, token.key, true});
  }
  for (const flume::ViewableChange &change : report->changed) {
    event.changed.push_back({change.token.index, change.token.key, change.isViewable});
  }
  emitter->onViewableItemsChanged(event);
}

- (void)scrollViewWillEndDragging:(UIScrollView *)scrollView
                     withVelocity:(CGPoint)velocity
              targetContentOffset:(inout CGPoint *)targetContentOffset
{
  [self emitScrollEvents:_scrollEvents.willEndDragging() velocity:velocity];
  CGFloat *landing = _horizontal ? &targetContentOffset->x : &targetContentOffset->y;
  [self snapRelease:landing velocity:_horizontal ? velocity.x : velocity.y];
  // UIKit decays from the speed that covers the way to the landing, a snap point included.
  _releaseSpeed = (*landing - [self currentOffset]) * (1 - _collectionView.decelerationRate) * 1000;
  _releaseTime = CACurrentMediaTime();
}

- (void)scrollViewDidEndDragging:(UIScrollView *)scrollView willDecelerate:(BOOL)decelerate
{
  _scrollEvents.didEndDragging(decelerate);
  if (decelerate) {
    _liftLength = [_layout contentLength];
    _liftShift = _layout.keptShift;
  } else {
    _follow.dragEnded([_layout distanceToVisualBottom], [self followViewport]);
  }
  // The finger had the list, so no realign pulls it back to a jump's target, as a drag drops it on Android.
  _realign.reset();
  if (!decelerate) {
    _snap.reset();
    [self writeShadowOrigins];
    // A command that landed under the finger ends here, since no layout follows a release without momentum.
    [self settleCommand];
    [self scrollRested];
  }
}

- (void)scrollViewWillBeginDecelerating:(UIScrollView *)scrollView
{
  [self emitScrollEvents:_scrollEvents.willBeginDecelerating() velocity:CGPointZero];
}

- (void)scrollViewDidEndDecelerating:(UIScrollView *)scrollView
{
  _follow.dragEnded([self followDistanceSinceLift], [self followViewport]);
  // A snap that glides on reports the end of the momentum when it lands.
  if ([self finishSnap]) {
    return;
  }
  [self emitScrollEvents:_scrollEvents.didEndDecelerating() velocity:CGPointZero];
  [self writeShadowOrigins];
  // No layout follows the end of momentum, so a realign resumes and the command in flight ends here, as on Android.
  [self realignIfIdle];
  [self settleCommand];
  [self scrollRested];
}

// Only scrolls UIKit animates itself end here, since Flume's own glide never goes through UIKit's animation.
- (void)scrollViewDidEndScrollingAnimation:(UIScrollView *)scrollView
{
  _systemGlide = NO;
  // A system motion stopped for a command ends inside that stop, and the command carries on.
  if (_replacingGlide) {
    return;
  }
  [self emitScrollEvents:_scrollEvents.didEndScrollingAnimation() velocity:CGPointZero];
  [self writeShadowOrigins];
  [self settleCommand];
}

// The end of Flume's glide: at its landing, or where a touch or an empty list stopped it.
- (void)endGlide
{
  [_glideLink stop];
  _glide.stop();
  if ([self finishSnap]) {
    return;
  }
  _pendingTarget.reset();
  [self reclaimGlideSlots];
  [self emitScrollEvents:_scrollEvents.didEndScrollingAnimation() velocity:CGPointZero];
  [self writeShadowOrigins];
  if (std::exchange(_commandGlides, NO)) {
    [self landCommand];
  } else {
    // A command that landed without moving while this older glide ran ends at its rest.
    [self settleCommand];
  }
  if (_topTap.glideEnded()) {
    [self emitScrollEvents:std::vector<flume::ScrollEventKind>{flume::ScrollEventKind::ScrollToTop}
                  velocity:CGPointZero];
  }
  [self scrollRested];
}

// Each frame aims at the target as it is now, read before the offset since measuring rows can write the offset.
- (void)glideFrameAt:(CFTimeInterval)at
{
  if (!_glide.running()) {
    [_glideLink stop];
    return;
  }
  // A header or footer alone still scrolls, so only an index target needs data.
  const BOOL index = _pendingTarget && _pendingTarget->kind == FLMPendingTarget::Kind::Index;
  if (_rows.itemCount() == 0 || (index && _rows.dataCount == 0)) {
    [self endGlide];
    return;
  }
  // The range first, since reading an edge measures rows and can write the offset.
  const CGFloat top = [_layout offsetForVisualEdge:flume::VisualEdge::Top];
  const CGFloat bottom = [_layout offsetForVisualEdge:flume::VisualEdge::Bottom];
  const CGFloat low = std::min(top, bottom);
  const CGFloat high = std::max(top, bottom);
  CGFloat target = _glideTarget;
  if (_pendingTarget) {
    FLMPendingTarget pending = *_pendingTarget;
    if (index) {
      pending.index = *flume::clampIndex(pending.index, _rows.dataCount);
    }
    target = [self offsetOf:pending];
    _glideTarget = target;
    // A distance left that grew past the jump distance in one frame, as when a page loads at the end, is jumped again as at the start.
    const CGFloat viewport = [_layout viewportFor:_collectionView.bounds].length;
    const CGFloat grown = std::fabs(std::clamp(target, low, high) - [self currentOffset]) - std::fabs(_glideLeft);
    // A newer command waiting in the gate takes over, so this glide never cancels its jump.
    if (!_jumps.pending() && !_readyJump && flume::pastJumpDistance(static_cast<float>(grown), static_cast<float>(viewport))) {
      [self jumpTo:pending animated:YES];
      // A jump that waits for its React rows starts its own glide, so this one hands over as the status bar tap does.
      if (_jumps.pending()) {
        _pendingTarget.reset();
        [self stopGlide];
        _glidePaused = YES;
      }
      return;
    }
  }
  const flume::GlideFrame frame = _glide.frame(at, [self currentOffset], target, low, high);
  _collectionView.contentOffset = [self pointAt:frame.position];
  _glideLeft = std::clamp(target, low, high) - frame.position;
  if (frame.landed) {
    [self endGlide];
  }
}

// A fling's speed now, from its release speed and UIKit's decay per millisecond, while it runs inside the range.
- (double)flingSpeedAt:(CFTimeInterval)now
{
  // UIKit's status bar sweep is no fling, whatever isDecelerating reads.
  if (!_collectionView.isDecelerating || _systemGlide) {
    return 0;
  }
  const CGFloat offset = [self currentOffset];
  const CGFloat top = [_layout offsetForVisualEdge:flume::VisualEdge::Top];
  const CGFloat bottom = [_layout offsetForVisualEdge:flume::VisualEdge::Bottom];
  if (offset < std::min(top, bottom) || offset > std::max(top, bottom)) {
    return 0;
  }
  return _releaseSpeed * std::pow(_collectionView.decelerationRate, (now - _releaseTime) * 1000);
}

// setContentOffset:animated:NO stops a fling or UIKit's own glide where it is, which a plain contentOffset write does not.
- (void)stopSystemMotion
{
  if (!_collectionView.isDecelerating && !_systemGlide) {
    return;
  }
  _replacingGlide = YES;
  [_collectionView setContentOffset:_collectionView.contentOffset animated:NO];
  _replacingGlide = NO;
  _systemGlide = NO;
}

#pragma mark - Snapping

- (flume::SnapConfig)snapConfig
{
  return FLMSnapConfig(static_cast<const FlumeViewProps &>(*_props), _rows);
}

// UIRefreshControl adds its height to the top inset while it refreshes, and the list rests without it.
- (UIEdgeInsets)restingInsets
{
  const auto &props = static_cast<const FlumeViewProps &>(*_props);
  UIEdgeInsets own = FLMInsetsOnScreen(props.contentInset, props);
  own.bottom += _keyboardInset.added;
  const UIEdgeInsets now = _collectionView.contentInset;
  const UIEdgeInsets adjusted = _collectionView.adjustedContentInset;
  return UIEdgeInsetsMake(adjusted.top - now.top + own.top, adjusted.left - now.left + own.left,
                          adjusted.bottom - now.bottom + own.bottom, adjusted.right - now.right + own.right);
}

// UIScrollView's own pager settles faster than a steered fling, so it turns the pages that match its own.
- (void)chooseSnapping
{
  _collectionView.pagingEnabled = [_layout pagesAsScrollView:[self snapConfig] insets:[self restingInsets]];
}

// Sends the release to its snap point. Without one it keeps UIKit's landing.
- (void)snapRelease:(CGFloat *)landing velocity:(CGFloat)velocity
{
  const flume::SnapConfig config = [self snapConfig];
  if (!config.active()) {
    return;
  }
  _snapGlides = 0;
  _snapShift = _layout.keptShift;
  // The landing UIScrollView's own pager picked.
  if (_collectionView.pagingEnabled) {
    _snap = flume::SnapTarget{*landing, -1};
    return;
  }
  _snap = [_layout snapFor:config
                   release:flume::SnapRelease{[self currentOffset], *landing, velocity}
                    insets:[self restingInsets]];
  if (_snap) {
    *landing = _snap->offset;
  }
}

// New rows give the row it goes to another index, so a snap on its way ends on the nearest point instead.
- (void)forgetSnapRow
{
  if (_snap) {
    _snap->index = -1;
  }
}

// Where the snap ends as the rows are now. One that belongs to no row ends on the point nearest to the offset.
- (CGFloat)pointOfSnap:(const flume::SnapTarget &)snap near:(CGFloat)offset
{
  if (snap.index >= 0) {
    return [_layout snapOffsetOf:snap.index align:snap.align insets:[self restingInsets]];
  }
  const auto nearest = [_layout snapFor:[self snapConfig]
                                release:flume::SnapRelease{offset, offset, 0}
                                 insets:[self restingInsets]];
  return nearest ? nearest->offset : offset;
}

// Rows that measured on the way moved the point the list went to, so it glides on to it.
- (BOOL)finishSnap
{
  if (!_snap || _collectionView.isTracking) {
    return NO;
  }
  // After a turn, the points of the new props fit the rows only once these have their new lengths.
  [_layout catchUp];
  const CGFloat now = [self currentOffset];
  const CGFloat point = [self pointOfSnap:*_snap near:now];
  if (std::fabs(point - now) <= 0.5 || _snapGlides >= kFLMMaxRealigns) {
    _snap.reset();
    return NO;
  }
  _snapGlides++;
  _snap->offset = point;
  _snapShift = _layout.keptShift;
  [self scrollTo:point animated:YES];
  // No command's glide, even while one waits for its rows.
  _commandGlides = NO;
  return YES;
}

- (void)scrollRested
{
  [self keepSnapPoint];
  if (_snapPoint) {
    [_layout scrollEnded];
  }
}

// At rest, the list stays on the card it snapped to when its size, its rows or the snap props change.
- (void)keepSnapPoint
{
  // The end a list follows has it, whatever card shows there.
  if (_follow.following()) {
    _snapPoint.reset();
  }
  // UIKit stops a glide when the list changes size, and may not tell.
  if (_snap && !_collectionView.isDragging && !_collectionView.isDecelerating && !_glide.running() && [self finishSnap]) {
    return;
  }
  if (![self restsForSnapping]) {
    return;
  }
  const flume::SnapConfig config = [self snapConfig];
  if (!config.active()) {
    _snapPoint.reset();
    return;
  }
  [_layout catchUp];
  const UIEdgeInsets insets = [self restingInsets];
  const CGFloat now = [self currentOffset];
  if (_snapPoint) {
    const std::optional<double> offset = [_layout offsetOfSnapPoint:*_snapPoint config:config insets:insets];
    if (offset) {
      if (std::fabs(*offset - now) > 0.5) {
        [_layout moveOffset:[self pointAt:*offset]];
      }
      return;
    }
  }
  _snapPoint = [_layout snapPointFor:config insets:insets];
}

// A batch of the list's own still animates its rows.
- (BOOL)keepsStill
{
  return _snapPoint.has_value() && _batches == 0;
}

- (BOOL)restsForSnapping
{
  const flume::ScrollCommands::Rest rest = [self listRest];
  return _attached && _opened && !rest.moving && !rest.dragging && !rest.jumpWaiting && !rest.realignPending && !_snap &&
      !_systemGlide && !_startingGlide && !_collectionView.isTracking && !_layout.hasPendingOffset && !_follow.following();
}

// UIKit stops a snap where it is when the list leaves the window, so it lands first.
- (void)landSnap
{
  if (const std::optional<flume::SnapTarget> snap = std::exchange(_snap, std::nullopt)) {
    const CGFloat target = snap->offset + _layout.keptShift - _snapShift;
    [_collectionView setContentOffset:[self pointAt:[self pointOfSnap:*snap near:target]] animated:NO];
  }
}

#pragma mark - Presses

- (void)emitImage:(NSString *)imageId
               of:(const std::string &)key
            stage:(FLMImageStage)stage
             size:(CGSize)size
            error:(NSString *)error
{
  if (auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter)) {
    emitter->onCellImage({key, std::string(imageId.UTF8String), static_cast<int>(stage), size.width, size.height,
                          std::string(error.UTF8String)});
  }
}

- (void)emitTextLines:(const std::vector<float> &)lines ofText:(NSString *)linesId of:(const std::string &)key
{
  if (auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter)) {
    emitter->onCellTextLines({key, std::string(linesId.UTF8String), std::vector<double>(lines.begin(), lines.end())});
  }
}

- (void)emitLayout:(NSString *)layoutId of:(const std::string &)key frame:(CGRect)frame
{
  if (auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter)) {
    emitter->onCellLayout({key, std::string(layoutId.UTF8String), frame.origin.x, frame.origin.y, frame.size.width,
                           frame.size.height});
  }
}

- (void)emitPress:(FLMPressKind)kind of:(FLMCell *)cell pressId:(NSString *)pressId place:(FLMPressPlace)place pressNext:(BOOL)pressNext
{
  if (!_tellsPressed && (kind == FLMPressKindIn || kind == FLMPressKindOut)) {
    return;
  }
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  // Without a place in the list any more, it has the one it was bound at.
  NSIndexPath *path = [_collectionView indexPathForCell:cell];
  const int row = path != nil ? _rows.dataIndex(static_cast<int>(path.item)) : cell.boundIndex;
  if (emitter == nullptr || row < 0) {
    return;
  }
  std::string key = cell.key;
  std::string id = pressId.length > 0 ? std::string(pressId.UTF8String) : std::string();
  const auto &[page, in] = place;
  switch (kind) {
    case FLMPressKindPress:
      return emitter->onCellPress({row, key, id, page.x, page.y, in.x, in.y, false});
    case FLMPressKindLong:
      return emitter->onCellLongPress({row, key, id, page.x, page.y, in.x, in.y, false});
    case FLMPressKindIn:
      return emitter->onCellPressIn({row, key, id, page.x, page.y, in.x, in.y, false});
    case FLMPressKindOut:
      return emitter->onCellPressOut({row, key, id, page.x, page.y, in.x, in.y, static_cast<bool>(pressNext)});
  }
}

// A pressable keeps the keyboard in handled mode, a worklet row while the list has a press handler, what React drew always (its slot decides in JS).
- (BOOL)pressableAt:(UITouch *)touch
{
  if (FLMTouchesPart(touch)) {
    return YES;
  }
  for (UIView *view = touch.view; view != nil && view != _collectionView; view = view.superview) {
    if (FLMTakesPress(view) || [view isKindOfClass:FLMSlotCell.class] ||
        (_rowsPressable && [view isKindOfClass:FLMCell.class] &&
         (!_pressesById || ((FLMCell *)view).rowPressId != nil))) {
      return YES;
    }
  }
  return NO;
}

// In never mode the first tap with the keyboard up only closes it, unless it lands on a text input.
- (BOOL)swallowsTapsOn:(UIView *)hit
{
  return flume::decideTap(_keyboardTaps.mode, _keyboardTaps.keyboardUp, true, FLMIsTextInput(hit, _collectionView))
      .swallow;
}

// A touch on an input or anything else React drew never gets here.
- (BOOL)takesPressOn:(FLMCell *)cell
{
  return !_pressesById || cell.rowPressId.length > 0;
}

- (BOOL)collectionView:(UICollectionView *)collectionView shouldHighlightItemAtIndexPath:(NSIndexPath *)indexPath
{
  return !_collectionView.stopping && [self takesPressOn:[self cellAt:indexPath]] && ![self swallowsTapsOn:nil];
}

- (BOOL)collectionView:(UICollectionView *)collectionView shouldSelectItemAtIndexPath:(NSIndexPath *)indexPath
{
  return !_collectionView.stopping && [self takesPressOn:[self cellAt:indexPath]] && ![self swallowsTapsOn:nil];
}

// A React row presses through its own React handlers, so it never emits a row press, as on Android.
- (BOOL)reactRowAt:(NSIndexPath *)path
{
  return FLMViewType(_storeId, _rows, static_cast<int>(path.item)) % 2 != 0;
}

// Nil for a React row.
- (FLMCell *)cellAt:(NSIndexPath *)path
{
  UICollectionViewCell *cell = [_collectionView cellForItemAtIndexPath:path];
  return [cell isKindOfClass:FLMCell.class] ? (FLMCell *)cell : nil;
}

- (void)collectionView:(UICollectionView *)collectionView didSelectItemAtIndexPath:(NSIndexPath *)indexPath
{
  [collectionView deselectItemAtIndexPath:indexPath animated:NO];
  if (![self reactRowAt:indexPath]) {
    [[self cellAt:indexPath] press];
  }
}

#pragma mark - Commands

- (void)handleCommand:(const NSString *)commandName args:(const NSArray *)args
{
  RCTFlumeViewHandleCommand(self, commandName, args);
}

- (CGFloat)currentOffset
{
  return _horizontal ? _collectionView.contentOffset.x : _collectionView.contentOffset.y;
}

- (CGPoint)pointAt:(CGFloat)offset
{
  const CGPoint current = _collectionView.contentOffset;
  return _horizontal ? CGPointMake(offset, current.y) : CGPointMake(current.x, offset);
}

// An earlier command's glide stops where it is, as Android stops its scroller, so it cannot carry the list past a new target.
- (void)stopGlide
{
  if (!_glide.running()) {
    return;
  }
  [_glideLink stop];
  _glide.stop();
}

- (void)scrollTo:(CGFloat)offset animated:(BOOL)animated
{
  [self scrollTo:offset animated:animated startVelocity:0];
}

// React Native sends nothing for a move under half a point. An animated scroll's events come from its frames.
- (void)scrollTo:(CGFloat)offset animated:(BOOL)animated startVelocity:(double)startVelocity
{
  // No glide will end, so no command waits to land again.
  if (std::fabs(offset - [self currentOffset]) <= 0.5) {
    [self stopGlide];
    _pendingTarget.reset();
    [self reclaimGlideSlots];
    [self landCommand];
    // A status bar tap on a list already at its top reports at once, as UIKit does.
    if (_topTap.glideEnded()) {
      [self emitScrollEvents:std::vector<flume::ScrollEventKind>{flume::ScrollEventKind::ScrollToTop}
                    velocity:CGPointZero];
    }
    return;
  }
  if (animated) {
    _scrollEvents.scrolledProgrammatically(true);
    [self stopSystemMotion];
    // A running glide keeps its speed toward the new target, one at rest may start at the given speed.
    _glide.aim(CACurrentMediaTime(), [self currentOffset], offset, flume::kGlideSeconds, startVelocity);
    _glideTarget = offset;
    _glideLeft = offset - [self currentOffset];
    [_glideLink start];
    // The end of this glide lands the command that started it.
    _commandGlides = _commands.pending() != 0;
    return;
  }
  // An instant scroll takes the list from any glide, Flume's or UIKit's.
  _topTap.cancel();
  [self stopGlide];
  [_collectionView setContentOffset:[self pointAt:offset] animated:NO];
  _systemGlide = NO;
  [self emitScrollEvents:_scrollEvents.scrolledProgrammatically(false) velocity:CGPointZero];
  [self landCommand];
}

// The content start is the visual top, or the bottom when inverted.
- (CGFloat)offsetOf:(const FLMPendingTarget &)target
{
  switch (target.kind) {
    case FLMPendingTarget::Kind::Start:
      return [_layout targetOffsetForVisualEdge:_inverted ? flume::VisualEdge::Bottom : flume::VisualEdge::Top];
    case FLMPendingTarget::Kind::End:
      return [_layout targetOffsetForVisualEdge:_inverted ? flume::VisualEdge::Top : flume::VisualEdge::Bottom];
    case FLMPendingTarget::Kind::Offset:
      return [_layout targetOffsetForContentOffset:target.offset overflow:target.overflow];
    case FLMPendingTarget::Kind::Index:
      break;
  }
  return [_layout targetOffsetForIndex:_rows.position(target.index)
                          viewPosition:target.viewPosition
                            viewOffset:target.viewOffset
                                 under:FLMUnderOf(target)];
}

// The visual bottom is the content end, or the content start when inverted.
- (FLMPendingTarget)targetForVisualEdge:(flume::VisualEdge)edge
{
  const BOOL end = (edge == flume::VisualEdge::Bottom) != _inverted;
  return FLMPendingTarget{end ? FLMPendingTarget::Kind::End : FLMPendingTarget::Kind::Start,
                          end ? std::max(0, _rows.dataCount - 1) : 0, end ? 1.0 : 0.0, 0};
}

// A command or a status bar tap counts as an interaction for viewability, as a drag does.
- (void)scrollToTarget:(const FLMPendingTarget &)target animated:(BOOL)animated
{
  _viewability.interact();
  [self jumpTo:target animated:animated];
  [self startFollowScroll:[self reachesVisualBottom:target]];
}

// React rows paint a frame or more after their bind, so a jump first has the rows it will show rendered, as on Android.
- (void)jumpTo:(const FLMPendingTarget &)target animated:(BOOL)animated
{
  // UIKit's own status bar glide runs until the jump stops it, in stopSystemMotion or its instant write.
  [self dropJump];
  const int owner = ++_nextHolderId;
  const std::unordered_set<int> waiting = [self reserveJumpTo:[self landingFor:target] animated:animated owner:owner];
  const FLMJump jump{target, static_cast<bool>(animated), owner};
  if (waiting.empty() && ![self waitsForData:target]) {
    [self runJump:jump];
    return;
  }
  _jumps.request(jump, waiting, static_cast<int64_t>(FLMNowMs()), [self waitsForData:target]);
  __weak FLMView *weakSelf = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (flume::kJumpWaitMs + 1) * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
    [weakSelf jumpDue];
  });
}

// The jump reserves a slot for each React row it shows, rendered or not, so the free cap cannot drop one that scrolls away.
- (std::unordered_set<int>)reserveJumpTo:(const FLMPendingTarget &)target animated:(BOOL)animated owner:(int)owner
{
  return [self reserveJumpTo:target animated:animated owner:owner skipsHeld:NO];
}

// With skipsHeld it does not wait for rows a cell holds unrendered, as a fling brings them in: they show as they are either way.
- (std::unordered_set<int>)reserveJumpTo:(const FLMPendingTarget &)target
                                animated:(BOOL)animated
                                   owner:(int)owner
                               skipsHeld:(BOOL)skipsHeld
{
  std::unordered_set<int> waiting;
  const int count = static_cast<int>(std::min<NSInteger>(_itemCount, _rows.itemCount()));
  if (!_attached || count == 0) {
    return waiting;
  }
  const bool index = target.kind == FLMPendingTarget::Kind::Index;
  const bool offset = target.kind == FLMPendingTarget::Kind::Offset;
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  const CGFloat current = [self currentOffset];
  const CGFloat landing = [self offsetOf:target];
  const int position = index    ? _rows.position(target.index)
                       : offset ? [self positionAt:landing]
                       : target.kind == FLMPendingTarget::Kind::End ? count - 1
                                                                    : 0;
  const double viewPosition = index    ? target.viewPosition
                              : offset ? 0.5
                              : target.kind == FLMPendingTarget::Kind::End ? 1
                                                                           : 0;
  CGFloat glideStart = NAN;
  if (animated) {
    const std::optional<float> near = flume::preJumpOffset(static_cast<float>(current), static_cast<float>(landing),
                                                           static_cast<float>(viewport.length));
    glideStart = viewport.start + (near ? *near - current : 0);
  }
  const flume::IndexRange items = [_layout jumpItemsToIndex:position
                                              viewPosition:viewPosition
                                                viewOffset:index ? target.viewOffset : 0
                                                     under:FLMUnderOf(target)
                                                glideStart:glideStart];
  std::vector<int> positions;
  for (int at = items.first; at <= items.last; at++) {
    positions.push_back(at);
  }
  // The sticky row that pins at the landing comes from outside the window.
  positions.push_back([_layout pinnedIndexAt:viewport.start + landing - current]);
  if (index && target.belowHeader) {
    positions.push_back([_layout headerOverIndex:position]);
  }
  if (_layout.pinsListHeader) {
    positions.push_back(0);
  }
  // An offset can be anywhere in its item. It counts the rows before it too, so those renderAhead would draw there measure first.
  // In a masonry list one of those that renders after the landing would move its column alone.
  if (offset || _layout.masonry) {
    const double drawDistance = static_cast<const FlumeViewProps &>(*_props).drawDistance;
    const CGFloat distance = drawDistance < 0 ? viewport.length : drawDistance;
    const CGFloat from = viewport.start + landing - current;
    const std::vector<int> shown = _inverted
        ? [_layout itemsFrom:from to:from + viewport.length + distance]
        : [_layout itemsFrom:from - distance to:from + viewport.length];
    positions.insert(positions.end(), shown.begin(), shown.end());
    // Near the rows the list has from its top, the ones in between too, as too few of them cannot end level.
    const int top = shown.empty() ? 0 : *std::min_element(shown.begin(), shown.end());
    const std::vector<int> between = [_layout itemsAheadOf:top most:INT_MAX];
    positions.insert(positions.end(), between.begin(), between.end());
  }
  flume::SlotPool &pool = [_slots pool];
  for (const int at : positions) {
    const int viewType = at >= 0 && at < count ? FLMViewType(_storeId, _rows, at) : 0;
    if (viewType % 2 == 0) {
      continue;
    }
    const flume::SlotRequest request = [self slotRequestAt:at viewType:viewType];
    const BOOL waits = ![self slotShownFor:request] && !(skipsHeld && [self cellHolds:request rendered:NO]);
    const int slot = pool.reserve(owner, request.group, request.kind, request.key, request.index);
    if (waits && [_slots viewForSlot:slot] == nil) {
      waiting.insert(slot);
    }
  }
  if (pool.dirty()) {
    [self requestSlotsFlush];
  }
  return waiting;
}

// The item in the middle of the viewport with the list scrolled to offset, 0 when none is there.
- (int)positionAt:(CGFloat)offset
{
  const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
  const CGFloat middle = viewport.start + offset - [self currentOffset] + viewport.length / 2;
  const std::vector<int> items = [_layout itemsFrom:middle to:middle + 1];
  return items.empty() ? 0 : *std::min_element(items.begin(), items.end());
}

- (BOOL)slotShownFor:(const flume::SlotRequest &)request
{
  return [self cellHolds:request rendered:YES];
}

// A cell holds a slot of the row, with its view when rendered is YES.
- (BOOL)cellHolds:(const flume::SlotRequest &)request rendered:(BOOL)rendered
{
  flume::SlotPool &pool = [_slots pool];
  for (const int slot : pool.slotsFor(request.kind, request.key)) {
    const std::optional<flume::SlotGroup> group = pool.groupOf(slot);
    if ((!group || *group == request.group) && [_slots cellForSlot:slot] != nil &&
        (!rendered || [_slots viewForSlot:slot] != nil)) {
      return YES;
    }
  }
  return NO;
}

// A slot mounts inside a Fabric mount, so the jump it opens runs a main-queue turn later, outside it.
- (void)jumpSlotRendered:(int)slot
{
  std::optional<FLMJump> jump = _jumps.rendered(slot);
  if (!jump) {
    return;
  }
  _readyJump = jump;
  __weak FLMView *weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf runReadyJump];
  });
}

- (void)runReadyJump
{
  std::optional<FLMJump> jump = std::exchange(_readyJump, std::nullopt);
  if (!jump) {
    return;
  }
  // The rows the gate waited for measured as they rendered, which can bring rows it never waited for into view.
  std::unordered_set<int> waiting = [self reserveJumpTo:[self landingFor:jump->target]
                                               animated:jump->animated
                                                  owner:jump->owner
                                              skipsHeld:YES];
  if (!waiting.empty()) {
    if (_jumps.rewait(*jump, std::move(waiting), static_cast<int64_t>(FLMNowMs()))) {
      return;
    }
    // Past its deadline it lands on rows still unrendered, so it realigns as a jump that timed out does.
    jump->timedOut = true;
  }
  [self runJump:*jump];
}

// Nobody sees the rest of a scroll once the list leaves the window, so it lands at once, a glide or a jump still waiting.
- (void)landScrollInFlight
{
  std::optional<FLMPendingTarget> target = _glide.running() ? _pendingTarget : std::nullopt;
  if (_readyJump) {
    target = _readyJump->target;
  } else if (_jumps.pending()) {
    target = _jumps.pending()->target;
  }
  const BOOL index = target && target->kind == FLMPendingTarget::Kind::Index;
  if (!target || !_attached || _rows.itemCount() == 0 || (index && _rows.dataCount == 0)) {
    return;
  }
  [self dropJump];
  [self startScrollToTarget:[self landingFor:*target] animated:NO];
}

- (void)jumpDue
{
  std::optional<FLMJump> jump = _jumps.due(static_cast<int64_t>(FLMNowMs()));
  if (jump) {
    jump->timedOut = true;
    [self runJump:*jump];
  }
}

- (void)runJump:(const FLMJump &)jump
{
  // A finger can lift, and snap, while the jump waits for its rows.
  _snap.reset();
  _snapPoint.reset();
  _glidePaused = NO;
  flume::SlotPool &pool = [_slots pool];
  pool.lend(jump.owner);
  [self requestSlotsFlush];
  // An edge or an offset also scrolls over a header or footer alone, as on Android.
  const BOOL index = jump.target.kind == FLMPendingTarget::Kind::Index;
  if (!_attached || _rows.itemCount() == 0 || (index && _rows.dataCount == 0)) {
    pool.reclaim();
    [self landCommand];
    return;
  }
  if (jump.animated) {
    _reclaimAfterGlide = YES;
  } else {
    _reclaimSlots = YES;
  }
  const FLMPendingTarget landing = [self landingFor:jump.target];
  _realign.reset();
  if (jump.timedOut) {
    _realign = landing;
    _realigns = 0;
  }
  [self startScrollToTarget:landing animated:jump.animated];
  // One to where the list already is brings no layout.
  [self keepSnapPoint];
}

// The target on the rows there are now: an index past the data lands on the last item, the end on the new end.
- (FLMPendingTarget)landingFor:(const FLMPendingTarget &)target
{
  FLMPendingTarget landing = target;
  if (target.kind == FLMPendingTarget::Kind::End) {
    landing.index = std::max(0, _rows.dataCount - 1);
  } else if (target.kind == FLMPendingTarget::Kind::Index) {
    landing.index = flume::clampIndex(target.index, _rows.dataCount).value_or(0);
  }
  return landing;
}

// An index past the data waits for the data to grow, as when new data and the scroll come from one handler.
- (BOOL)waitsForData:(const FLMPendingTarget &)target
{
  return target.kind == FLMPendingTarget::Kind::Index && target.index >= _rows.dataCount;
}

// New data moves a waiting jump's target, so it waits for the new rows it shows, before the same deadline.
- (void)retargetJump
{
  if (!_jumps.pending()) {
    return;
  }
  FLMJump jump = *_jumps.pending();
  flume::SlotPool &pool = [_slots pool];
  pool.lend(jump.owner);
  pool.reclaim();
  jump.owner = ++_nextHolderId;
  std::unordered_set<int> waiting = [self reserveJumpTo:[self landingFor:jump.target]
                                               animated:jump.animated
                                                  owner:jump.owner];
  const BOOL waitsForData = [self waitsForData:jump.target];
  const BOOL ready = waiting.empty() && !waitsForData;
  _jumps.retarget(jump, std::move(waiting), waitsForData);
  [self requestSlotsFlush];
  if (ready) {
    _readyJump = _jumps.cancel();
    __weak FLMView *weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
      [weakSelf runReadyJump];
    });
  }
}

// A drag, another command, a reload or leaving the window ends a waiting jump and gives its slots back.
- (void)dropJump
{
  _snap.reset();
  _glidePaused = NO;
  _realign.reset();
  std::optional<FLMJump> jump = _jumps.cancel();
  if (!jump) {
    jump = std::exchange(_readyJump, std::nullopt);
  }
  if (jump) {
    [_slots pool].lend(jump->owner);
    [_slots pool].reclaim();
    [self requestSlotsFlush];
  }
  [self settleCommand];
}

// After the next layout pass, so the rows the glide ends on bind their lent slots first.
- (void)reclaimGlideSlots
{
  if (_reclaimAfterGlide) {
    _reclaimAfterGlide = NO;
    _reclaimSlots = YES;
    [_collectionView setNeedsLayout];
  }
}

// While the list rests, a jump that ran before its rows rendered goes back to its target until the rows in view render.
- (void)realignIfIdle
{
  if (!_realign || _collectionView.isDragging || _collectionView.isDecelerating || _glide.running() || _pendingTarget) {
    return;
  }
  const CGFloat offset = [self offsetOf:*_realign];
  if (std::fabs(offset - [self currentOffset]) > 0.5) {
    if (_realigns >= kFLMMaxRealigns) {
      _realign.reset();
    } else {
      _realigns++;
      [_collectionView setContentOffset:[self pointAt:offset] animated:NO];
    }
  } else if ([self visibleSlotCellsShow]) {
    _realign.reset();
  }
  [self settleCommand];
  [self keepSnapPoint];
}

// A glide still running belongs to the command before, so its end lands nothing.
- (void)beginCommand:(NSInteger)requestId
{
  _commands.begin(static_cast<int32_t>(requestId));
  _topTap.cancel();
  _commandGlides = NO;
}

- (void)landCommand
{
  _commands.land();
  [self settleCommand];
}

// What still moves the list, so neither a command nor a scroll in flight ends under it.
- (flume::ScrollCommands::Rest)listRest
{
  flume::ScrollCommands::Rest rest;
  rest.moving = _collectionView.isDecelerating || _glide.running() || _pendingTarget.has_value();
  rest.dragging = _collectionView.isDragging;
  rest.jumpWaiting = _jumps.pending().has_value() || _readyJump.has_value();
  rest.realignPending = _realign.has_value();
  return rest;
}

// Ends the command once its own movement landed and the list rests.
- (void)settleCommand
{
  const flume::ScrollCommands::Rest rest = [self listRest];
  [self emitCommandEnd:_commands.settle(rest)];
  [self settleFollowScroll:rest];
}

// A drag, the status bar, anchoring's own scroll or leaving the window ends the command in flight.
- (void)endCommand
{
  [self emitCommandEnd:_commands.end()];
}

- (void)emitCommandEnd:(int32_t)commandId
{
  auto emitter = std::static_pointer_cast<const FlumeViewEventEmitter>(_eventEmitter);
  if (commandId != 0 && emitter != nullptr) {
    emitter->onScrollCommandEnd(FlumeViewEventEmitter::OnScrollCommandEnd{commandId});
  }
}

#pragma mark - End follow

// A data row's new length follows as item layout, a header, footer or empty row's as component layout.
- (BOOL)followsLengthAt:(NSInteger)position
{
  if (position < 0 || position >= _rows.itemCount() || [self landingOnItsOwn]) {
    return NO;
  }
  const bool component = _rows.kind(static_cast<int>(position)) != flume::RowKind::Data;
  return _follow.follows(component ? flume::FollowTrigger::ComponentLayout : flume::FollowTrigger::ItemLayout);
}

- (std::optional<flume::VisualEdge>)edgeToHold
{
  if (!_realign || _realign->kind != FLMPendingTarget::Kind::End) {
    return std::nullopt;
  }
  return _inverted ? flume::VisualEdge::Top : flume::VisualEdge::Bottom;
}

- (BOOL)followsViewport
{
  return ![self landingOnItsOwn] && _follow.follows(flume::FollowTrigger::Viewport);
}

// A jump in the gate or a glide lands on the end itself, and keeping the end before its rows render would show them bare.
- (BOOL)landingOnItsOwn
{
  return _jumps.pending() || _readyJump || _pendingTarget || _glide.running() || _startingGlide;
}

// After a reload a list that follows its end lands on it in the next layout pass instead of on the kept rows.
- (void)scheduleVisualBottom
{
  FLMPendingOffset bottom{FLMPendingOffset::Kind::Edge};
  bottom.edge = flume::VisualEdge::Bottom;
  [self scheduleOffset:bottom];
}

// Lands on the visual bottom through the gate, where a jump to it already waiting lands on the new end itself.
- (void)followToEndAnimated:(BOOL)animated
{
  const std::optional<FLMJump> &waiting = _jumps.pending();
  if ((waiting && [self reachesVisualBottom:waiting->target]) || (_readyJump && [self reachesVisualBottom:_readyJump->target])) {
    return;
  }
  // A glide to the visual bottom gives way to a glide to the new end, which lands the command that owns it.
  const BOOL replacesGlide = _pendingTarget && [self reachesVisualBottom:*_pendingTarget];
  if (!replacesGlide) {
    [self endCommand];
  }
  _pendingTarget.reset();
  // A waiting status bar jump gives way, so its mark cannot start this glide at the sweep speed.
  _topTap.cancel();
  [self jumpTo:[self targetForVisualEdge:flume::VisualEdge::Bottom] animated:animated || replacesGlide];
  [self startFollowScroll:YES];
}

// Called once a scroll the app or the system started is issued with its moving state set.
- (void)startFollowScroll:(BOOL)toEnd systemGlide:(BOOL)glide
{
  _systemGlide = glide;
  // The scroll takes over from any fling, so its lift no longer credits growth.
  _liftLength.reset();
  _follow.commandStarted(toEnd, _collectionView.isTracking);
  _scrollInFlight.start();
  // A scroll that landed at once has no layout pass after it to settle it.
  [self settleFollowScroll:[self listRest]];
}

- (void)startFollowScroll:(BOOL)toEnd
{
  [self startFollowScroll:toEnd systemGlide:NO];
}

// The visual bottom is the content end upright and the content start inverted.
- (BOOL)reachesVisualBottom:(const FLMPendingTarget &)target
{
  return (target.kind == FLMPendingTarget::Kind::End && !_inverted) ||
         (target.kind == FLMPendingTarget::Kind::Start && _inverted);
}

- (CGFloat)followViewport
{
  return [_layout viewportFor:_collectionView.bounds].length;
}

// Content that grew below the viewport since the finger lifted does not count against a fling, as LegendList credits it.
- (CGFloat)followDistanceSinceLift
{
  const CGFloat distance = [_layout distanceToVisualBottom];
  const std::optional<CGFloat> lift = std::exchange(_liftLength, std::nullopt);
  if (!lift) {
    return distance;
  }
  // Growth above the viewport moved the offset with it, so only the rest of the growth pushed the end away.
  const CGFloat grown = [_layout contentLength] - *lift - (_layout.keptShift - _liftShift);
  return std::max<CGFloat>(0, distance - std::max<CGFloat>(0, grown));
}

// A layout pass after the opening tells the end follow how far the visual bottom is, while no jump or realign waits.
- (void)restFollow
{
  const CGFloat viewport = [self followViewport];
  if (!_attached || !_opened || _layout.hasPendingOffset || _jumps.pending() || _readyJump || _realign || viewport <= 0) {
    return;
  }
  _follow.rested([_layout distanceToVisualBottom], viewport);
}

// A scroll the app or the system started ends once the list rests, whether or not it carries a command id.
- (void)settleFollowScroll:(const flume::ScrollCommands::Rest &)list
{
  const flume::ScrollInFlight::Rest rest{list, static_cast<bool>(_layout.hasPendingOffset),
                                         static_cast<bool>(_systemGlide)};
  if (_scrollInFlight.settle(rest)) {
    _follow.commandEnded([_layout distanceToVisualBottom], [self followViewport]);
  }
}

- (BOOL)visibleSlotCellsShow
{
  for (UICollectionViewCell *cell in _collectionView.visibleCells) {
    if ([cell isKindOfClass:[FLMSlotCell class]] && ((FLMSlotCell *)cell).view == nil) {
      return NO;
    }
  }
  return YES;
}

// Past two viewports an animated scroll jumps first, so it glides over measured rows only.
- (void)startScrollToTarget:(const FLMPendingTarget &)target animated:(BOOL)animated
{
  _pendingTarget.reset();
  if (!animated) {
    [self scrollTo:[self offsetOf:target] animated:NO];
    return;
  }
  // Read before the fling stops: a glide toward where the fling heads carries its speed on.
  const double flingSpeed = [self flingSpeedAt:CACurrentMediaTime()];
  [self stopSystemMotion];
  const CGFloat viewport = [_layout viewportFor:_collectionView.bounds].length;
  const std::optional<float> near = flume::preJumpOffset(static_cast<float>([self currentOffset]),
                                                         static_cast<float>([self offsetOf:target]),
                                                         static_cast<float>(viewport));
  // The end follow hears of this scroll only once it starts, so rows sized before then must not pull the list back to the end.
  _startingGlide = YES;
  if (near) {
    _collectionView.contentOffset = [self pointAt:*near];
    [_collectionView layoutIfNeeded];
    // A retarget far away keeps gliding toward it, at no more than a from-rest glide over one viewport.
    if (_glide.running() && _glide.velocity() * ([self offsetOf:target] - [self currentOffset]) > 0) {
      _glide.capSpeed(1.5 * viewport / flume::kGlideSeconds);
    } else {
      [self stopGlide];
    }
  }
  if (target.kind == FLMPendingTarget::Kind::Offset) {
    [_layout measureGlideToIndex:[self positionAt:[self offsetOf:target]] viewPosition:0.5 viewOffset:0 under:FLMUnderNone];
  } else {
    [_layout measureGlideToIndex:_rows.position(target.index)
                   viewPosition:target.viewPosition
                     viewOffset:target.viewOffset
                          under:FLMUnderOf(target)];
  }
  _startingGlide = NO;
  const CGFloat offset = [self offsetOf:target];
  _pendingTarget = target;
  // The status bar tap leaves its jump at the speed UIKit's own sweep has at that distance, so both settle alike.
  const double start = _topTap.pending() ? kFLMStatusBarSweep * (offset - [self currentOffset]) : flingSpeed;
  [self scrollTo:offset animated:YES startVelocity:start];
}

- (void)scrollToIndex:(NSInteger)requestId
                index:(NSInteger)index
             animated:(BOOL)animated
         viewPosition:(double)viewPosition
           viewOffset:(double)viewOffset
          belowHeader:(BOOL)belowHeader
{
  [self beginCommand:requestId];
  if (!_attached) {
    [self landCommand];
    return;
  }
  FLMPendingTarget target{FLMPendingTarget::Kind::Index, static_cast<int>(index), viewPosition, viewOffset};
  target.belowHeader = belowHeader;
  [self scrollToTarget:target animated:animated];
}

// The content start lands on measured rows; further offsets stay on the estimates.
- (void)scrollToOffset:(NSInteger)requestId offset:(double)offset animated:(BOOL)animated
{
  offset = flume::commandOffset(offset);
  [self beginCommand:requestId];
  [self dropJump];
  if (!_attached || _rows.itemCount() == 0) {
    [self landCommand];
    return;
  }
  if (offset == 0 || (offset < 0 && !_scrollToOverflowEnabled)) {
    [self scrollToTarget:FLMPendingTarget{FLMPendingTarget::Kind::Start, 0, 0, 0} animated:animated];
    return;
  }
  [self scrollToTarget:[self offsetTarget:offset overflow:_scrollToOverflowEnabled] animated:animated];
}

- (FLMPendingTarget)offsetTarget:(double)offset overflow:(BOOL)overflow
{
  FLMPendingTarget target{FLMPendingTarget::Kind::Offset, 0, 0, 0};
  target.offset = offset;
  target.overflow = overflow;
  return target;
}

- (void)scrollToEnd:(NSInteger)requestId animated:(BOOL)animated
{
  [self beginCommand:requestId];
  if (!_attached || _rows.itemCount() == 0) {
    [self dropJump];
    [self landCommand];
    return;
  }
  [self scrollToTarget:FLMPendingTarget{FLMPendingTarget::Kind::End, std::max(0, _rows.dataCount - 1), 1, 0}
              animated:animated];
}

// ScrollView's scrollTo carries no command id: it ends the command in flight, then moves along the list's axis.
- (void)scrollTo:(double)x y:(double)y animated:(BOOL)animated
{
  [self endCommand];
  // As the events do, x counts from the left in a list that starts at the right.
  const double along = _mirrored ? [_layout contentBox] - _collectionView.bounds.size.width - x : x;
  [self scrollToOffset:0 offset:(_horizontal ? along : y) animated:animated];
}

- (void)flashScrollIndicators
{
  [_collectionView flashScrollIndicators];
}

// Where the list is, as a finger on it does.
- (void)cancelScroll
{
  _pendingTarget.reset();
  [self stopGlide];
  [self dropJump];
  _topTap.cancel();
  if (_collectionView.isDecelerating) {
    [_collectionView setContentOffset:_collectionView.contentOffset animated:NO];
  }
  [self endCommand];
  [self reclaimGlideSlots];
}

- (void)recordInteraction
{
  _viewability.interact();
  [self evaluateViewability];
}

// A row already fully in view ends the command where the list is. An index past the data lands at the end edge.
- (void)scrollIndexIntoView:(NSInteger)requestId
                      index:(NSInteger)index
                   animated:(BOOL)animated
                 viewOffset:(double)viewOffset
{
  [self beginCommand:requestId];
  if (!_attached) {
    [self landCommand];
    return;
  }
  std::optional<float> viewPosition = 1;
  if (_rows.dataCount > 0 && index < _rows.dataCount) {
    const FLMViewport viewport = [_layout viewportFor:_collectionView.bounds];
    const float covered = static_cast<float>(_layout.pinnedListHeaderLength);
    int firstFull = INT_MAX;
    int lastFull = -1;
    int lastVisible = -1;
    for (const flume::ItemSpan &span : [_layout spansIn:viewport]) {
      lastVisible = std::max(lastVisible, span.index);
      if (span.start >= covered - 0.5f && span.end <= viewport.length + 0.5f) {
        firstFull = std::min(firstFull, span.index);
        lastFull = std::max(lastFull, span.index);
      }
    }
    const int position = _rows.position(*flume::clampIndex(static_cast<int>(index), _rows.dataCount));
    viewPosition = flume::intoViewPosition(position, lastFull < 0 ? -1 : firstFull, lastFull, lastVisible);
  }
  if (!viewPosition) {
    [self dropJump];
    _pendingTarget.reset();
    [self stopGlide];
    // Still the newest command, so the end follow settles it here like one that moved.
    [self startFollowScroll:NO];
    [self landCommand];
    return;
  }
  [self scrollToTarget:FLMPendingTarget{FLMPendingTarget::Kind::Index, static_cast<int>(index), *viewPosition, viewOffset}
              animated:animated];
}

- (void)setNativeRefreshing:(BOOL)refreshing
{
  [_refresh setRefreshing:refreshing];
}

@end
