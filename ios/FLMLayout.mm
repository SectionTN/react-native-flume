#import "FLMLayout.h"

#import "FLMCollectionView.h"
#import "FLMLayoutAttributes.h"

#include <algorithm>
#include <cmath>
#include <optional>
#include <set>
#include <unordered_map>
#include <utility>

#include "adapter/ScrollEvents.h"

namespace {

// A batch update's anchor: the offset before it and the rows in view with their edges, the anchored row first.
struct FLMAnchorUpdate {
  flume::ListOps ops;
  flume::AnchorOutcome outcome;
  CGFloat offset;
  std::vector<std::pair<int, float>> items;
  std::vector<std::pair<int, float>> shown;  // the data rows in view alone
};

// The changes that move rows along the scroll axis, at once or when the cells measure again at a new width.
bool FLMLengthsDiffer(const flume::ListLayoutConfig &a, const flume::ListLayoutConfig &b)
{
  return a.paddingStart != b.paddingStart || a.paddingEnd != b.paddingEnd ||
      a.paddingCrossStart != b.paddingCrossStart || a.paddingCrossEnd != b.paddingCrossEnd ||
      a.estimatedItemLength != b.estimatedItemLength || a.separator != b.separator || a.mainGap != b.mainGap ||
      a.gridRowGap != b.gridRowGap || a.crossGap != b.crossGap || a.laneInsetStart != b.laneInsetStart ||
      a.laneInsetEnd != b.laneInsetEnd || a.justify != b.justify || a.growFooter != b.growFooter ||
      a.contentGrows != b.contentGrows;
}

}  // namespace

@implementation FLMLayout {
  flume::SharedLayout _model;
  flume::ListLayoutConfig _config;
  UIView *_contentBackground;
  std::vector<int> _sticky;
  CGSize _bounds;
  CGFloat _viewportLength;  // inside the adjusted insets, as of the last prepareLayout
  BOOL _listHeaderPinned;  // by the last layout pass
  flume::HiddenHeader _hiding;
  CGFloat _hidingFrom;  // the viewport's start inside the scroll range, as of the last bounds change
  BOOL _resizes;  // inside an animated change of the list's size, as when the phone turns
  BOOL _preparing;  // inside prepareLayout, where measuring leaves the offset to the caller
  float _measureViewport;  // the measuring session's viewport length
  int _measureAnchor;
  const flume::LaneSpans *_measureSpans;  // of the data a batch brings, only while its rows measure
  float _measureMoved;
  BOOL _measuredAny;
  int _wallMeasured;  // the rows of a masonry list before this one were asked for their lengths
  std::optional<FLMPendingOffset> _pendingOffset;
  std::optional<FLMAnchorUpdate> _update;
  std::vector<std::pair<NSInteger, CGFloat>> _lateLengths;  // slot lengths that arrived during a batch
  CGFloat _appearShift;  // the anchored offset minus the one UIKit proposed, during an update
  std::optional<CGFloat> _batchTarget;  // the offset the last batch goes to
  CGFloat _keptEdge;  // the edge keepEdge last kept, before UIKit rounded the offset to whole pixels
  CGRect _keptEdgeBounds;
  UIEdgeInsets _keptEdgeInsets;
  BOOL _keptEdgeFromEnd;
  CGFloat _keptShift;
  std::vector<std::pair<int, float>> _changedLengths;  // of the changed rows the batch can show
  std::set<int> _changedRows;  // the ones that were measured for it, at their next positions
  BOOL _placesChanged;  // the batch moves rows along with the changed ones
  int _changedCut;  // the item with new data in the row that the start of the viewport cuts, until it measures, -1 for none
  std::unordered_map<int, CGRect> _placesBefore;  // of the rows that a change can let in, for the way they come
  NSMutableIndexSet *_reloaded;  // the rows that the batch reloads
  CGFloat _lead;  // how far the rows stand after their place in the content, until that batch
}

- (instancetype)init
{
  if (self = [super init]) {
    _pinnedIndex = -1;
    _changedCut = -1;
    _keptEdge = NAN;
  }
  return self;
}

// A new column count or axis keeps the row in view where it was.
- (void)configure:(const flume::ListLayoutConfig &)config
            spans:(flume::LaneSpans)spans
           sticky:(std::vector<int>)sticky
           breaks:(std::vector<int>)breaks
{
  _keptEdge = NAN;  // which edge a resize keeps can change with the config
  const bool reshaped = config.lanes != _config.lanes || config.horizontal != _config.horizontal ||
      config.masonry != _config.masonry || config.masonryInTurn != _config.masonryInTurn;
  // A position still waiting for layout lands on the new lengths instead.
  const bool keep = !_pendingOffset && (reshaped || FLMLengthsDiffer(config, _config) || breaks != _model->breaks());
  const std::optional<FLMPendingOffset> kept = keep ? [self keptOffset] : std::nullopt;
  _config = config;
  _sticky = std::move(sticky);
  _model->setBreaks(std::move(breaks));
  _model->configure(config, std::move(spans));
  _wallMeasured = 0;
  if (kept) {
    [self scheduleOffset:*kept];
  } else {
    [self invalidateLayout];
  }
}

- (flume::SharedLayout)places
{
  return _model;
}

- (void)showWindow
{
  const CGRect bounds = self.collectionView.bounds;
  const FLMViewport viewport = [self viewportFor:bounds];
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  flume::LayoutWindow window;
  window.start = viewport.start;
  window.length = static_cast<float>(viewport.length);
  window.cross = static_cast<float>([self crossLength:bounds.size]);
  window.before = static_cast<float>(_config.horizontal ? insets.left : insets.top);
  window.after = static_cast<float>(_config.horizontal ? insets.right : insets.bottom);
  _model.access().show(window);
}

- (void)takeKnownLengths
{
  const std::optional<FLMPendingOffset> kept = _pendingOffset ? std::nullopt : [self keptOffset];
  _model->setKnown(self.knownLengths);
  if (!_model->takeKnown()) {
    return;
  }
  _wallMeasured = 0;
  if (kept) {
    [self scheduleOffset:*kept];
  } else {
    [self invalidateLayout];
  }
}

// New rows keep the position in view, as RecyclerView keeps its anchor across notifyDataSetChanged.
- (void)resetWithCount:(NSInteger)count typeOf:(flume::ListLayout::TypeOf)typeOf
{
  // A position still waiting for layout wins: the offset it would anchor on is the one before it lands.
  const std::optional<FLMPendingOffset> kept = _pendingOffset ? _pendingOffset : [self anchorOffset];
  _hiding.show();
  _model->setKnown(self.knownLengths);
  {
    const auto model = _model.access();
    model->reset(static_cast<int>(count), typeOf);
    model.holds(self.dataVersion);
  }
  _wallMeasured = 0;
  if (kept && count > 0) {
    [self scheduleOffset:*kept];
  } else {
    [self invalidateLayout];
  }
}

// The edge the list rests at when the viewport sits on it, as a list at its newest row stays there, else the row in view.
- (std::optional<FLMPendingOffset>)keptOffset
{
  // A list that follows its end lands back on it.
  if (!_model->bottomAnchored() && [self followsViewportNow] && _model->count() > 0) {
    return FLMPendingOffset{FLMPendingOffset::Kind::Edge, 0, 0, flume::VisualEdge::Bottom};
  }
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const auto edge =
      flume::restingEdgeAt(*_model.access(), static_cast<float>(viewport.start), static_cast<float>(viewport.length));
  if (edge) {
    return FLMPendingOffset{FLMPendingOffset::Kind::Edge, 0, 0, *edge};
  }
  return [self anchorOffset];
}

// The anchored row and its edge's distance from the viewport start, or its end when the list is anchored there.
- (std::optional<FLMPendingOffset>)anchorOffset
{
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float start = static_cast<float>(viewport.start);
  const float length = static_cast<float>(viewport.length);
  const int anchor = length > 0 ? _model->anchorAt(start, length) : -1;
  if (anchor < 0) {
    return std::nullopt;
  }
  FLMPendingOffset pending{FLMPendingOffset::Kind::Anchor, anchor};
  const float edge = _model->anchorEdgeOf(anchor, length);
  pending.fromEnd = _model->bottomAnchored();
  pending.anchorDelta = pending.fromEnd ? start + length - edge : edge - start;
  return pending;
}

- (std::vector<int>)applyOps:(const flume::ListOps &)ops
                       count:(NSInteger)count
                      typeOf:(flume::ListLayout::TypeOf)typeOf
                       spans:(flume::LaneSpans)spans
                      sticky:(std::vector<int>)sticky
                      breaks:(std::vector<int>)breaks
{
  _sticky = std::move(sticky);
  _model->setBreaks(std::move(breaks));
  _model->setKnown(self.knownLengths);
  std::vector<int> retyped;
  // It shows other rows next, so none of these has to stay.
  if (_update && _update->outcome == flume::AnchorOutcome::KeepOffset) {
    _model->see(0, 0, _viewportLength);
  }
  {
    const auto model = _model.access();
    retyped = model->apply(ops, static_cast<int>(count), typeOf, std::move(spans));
    if (ops.reset || !ops.removed.empty() || !ops.inserted.empty() || !ops.moved.empty()) {
      model.holds(self.dataVersion);
    } else {
      model.keeps(self.dataVersion);
    }
  }
  _wallMeasured = 0;
  [self placeChangedRows];
  // Also when rows only go and the list moves to others, whose lengths say where it lands.
  if (!ops.inserted.empty() || (_placesChanged && (!ops.removed.empty() || !ops.moved.empty())) || ![self keptRow]) {
    [self measureNewBatchRows];
  }
  return retyped;
}

- (void)invalidateLengths
{
  _model->invalidateLengths();
  _wallMeasured = 0;
  [self invalidateLayout];
}

- (void)keepRows
{
  _model.access().keeps(self.dataVersion);
}

- (void)measureAgain
{
  _model->invalidateLengths(false);
  _wallMeasured = 0;
  [self invalidateLayout];
}

- (void)scrollBegan
{
  _model->scrollBegan();
}

- (void)scrollEnded
{
  _model->scrollEnded();
}

- (void)catchUp
{
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float length = static_cast<float>(viewport.length);
  const int anchor = _model->anchorAt(viewport.start, length);
  const double edge = _model->anchorEdgeOf(anchor, length);
  const std::vector<int> shown = _model->itemsIn(viewport.start, viewport.start + length, length);
  const auto [first, last] = std::minmax_element(shown.begin(), shown.end());
  if (shown.empty() || !_model->catchUp(*first, *last)) {
    return;
  }
  [self invalidateLayout];
  const CGFloat moved = _model->anchorEdgeOf(anchor, length) - edge;
  if (moved == 0) {
    return;
  }
  _keptShift += moved;
  CGPoint offset = self.collectionView.contentOffset;
  if (_config.horizontal) {
    offset.x += moved;
  } else {
    offset.y += moved;
  }
  [self moveOffset:offset];
}

- (CGFloat)bindCrossLengthForItem:(NSInteger)index
{
  const CGFloat cross = [self crossLength:self.collectionView.bounds.size];
  return _measureSpans ? _model->crossLength(static_cast<int>(index), cross, *_measureSpans)
                       : _model->crossLength(static_cast<int>(index), cross);
}

- (CGFloat)contentLength
{
  return _model->contentLength(0);
}

- (CGFloat)contentBox
{
  return _model->contentBox(static_cast<float>([self viewportFor:self.collectionView.bounds].length));
}

- (BOOL)measuredWithin:(CGFloat)length
{
  return _model->measuredWithin(static_cast<float>(length));
}

- (CGFloat)gridCellWidth
{
  const CGFloat width = self.collectionView.bounds.size.width;
  return _config.lanes > 1 && !_config.horizontal && width > 0 ? _model->laneLength(static_cast<float>(width)) : -1;
}

#pragma mark - Geometry

- (CGFloat)mainLength:(CGSize)size
{
  return _config.horizontal ? size.width : size.height;
}

// For the arguments of a call that measures rows, where _model-> would hold the lock until that call returns.
- (int)rowOf:(int)item
{
  return _model->rowOf(item);
}

- (int)rowCount
{
  return _model->rowCount();
}

- (CGFloat)crossLength:(CGSize)size
{
  return _config.horizontal ? size.height : size.width;
}

- (FLMViewport)viewportFor:(CGRect)bounds
{
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const CGFloat start = _config.horizontal ? insets.left : insets.top;
  const CGFloat end = _config.horizontal ? insets.right : insets.bottom;
  const CGFloat origin = _config.horizontal ? bounds.origin.x : bounds.origin.y;
  return FLMViewport{origin + start - _lead, std::max<CGFloat>(0, [self mainLength:bounds.size] - start - end)};
}

- (std::vector<int>)itemsFrom:(CGFloat)start to:(CGFloat)end
{
  return _model->itemsIn(static_cast<float>(start), static_cast<float>(end), _viewportLength);
}

- (std::vector<int>)itemsAheadOf:(int)index most:(int)most
{
  return _model->ahead(index, most);
}

// Once for each frame, since the rows that come in between have shown nowhere yet. What happens above the ones in view then moves
// no column of a masonry list on the screen.
- (void)tellSeen
{
  if (!_config.masonry) {
    return;
  }
  // Rows also show behind a bar that the insets leave room for.
  const CGRect bounds = self.collectionView.bounds;
  const double start = (_config.horizontal ? bounds.origin.x : bounds.origin.y) - _lead;
  _model->see(start, start + [self mainLength:bounds.size], _viewportLength);
}

- (int)pinnedIndexAt:(CGFloat)viewportStart
{
  const auto pinned = _model->pinned(_sticky, static_cast<float>(viewportStart + _pinOffset), _viewportLength);
  return pinned ? pinned->index : -1;
}

- (CGFloat)growMinLength
{
  return _model->growMinLength(static_cast<float>([self viewportFor:self.collectionView.bounds].length));
}

- (CGFloat)emptyMinLength
{
  return _model->emptyMinLength(static_cast<float>([self viewportFor:self.collectionView.bounds].length));
}

- (std::vector<flume::ItemSpan>)spansIn:(FLMViewport)viewport
{
  std::vector<flume::ItemSpan> spans;
  const float start = static_cast<float>(viewport.start);
  for (int index : _model->itemsIn(start, start + static_cast<float>(viewport.length), _viewportLength)) {
    const CGRect frame = [self frameOf:index];
    const CGFloat from = _config.horizontal ? CGRectGetMinX(frame) : CGRectGetMinY(frame);
    const CGFloat to = _config.horizontal ? CGRectGetMaxX(frame) : CGRectGetMaxY(frame);
    spans.push_back(flume::ItemSpan{index, static_cast<float>(from) - start, static_cast<float>(to) - start});
  }
  return spans;
}

- (CGRect)frameOf:(int)index
{
  flume::ItemRect rect = _model->rectOf(index, [self crossLength:_bounds], _viewportLength);
  return CGRectMake(rect.x, rect.y, rect.width, rect.height);
}

- (CGRect)led:(CGRect)frame
{
  return _config.horizontal ? CGRectOffset(frame, _lead, 0) : CGRectOffset(frame, 0, _lead);
}

- (UICollectionViewLayoutAttributes *)attributesOf:(int)index
{
  FLMLayoutAttributes *attributes =
      [FLMLayoutAttributes layoutAttributesForCellWithIndexPath:[NSIndexPath indexPathForItem:index inSection:0]];
  attributes.frame = [self led:[self frameOf:index]];
  auto separator = _model->separatorRect(index, [self crossLength:_bounds]);
  if (separator) {
    attributes.separatorFrame = CGRectMake(separator->x, separator->y, separator->width, separator->height);
    attributes.separatorColor = _separatorColor;
  }
  return attributes;
}


- (void)setContentBackgroundColor:(UIColor *)color
{
  _contentBackgroundColor = color;
  if (color != nil && _contentBackground == nil) {
    _contentBackground = [UIView new];
    _contentBackground.userInteractionEnabled = NO;
    _contentBackground.layer.zPosition = -1;  // under the cells, which UIKit reorders
  }
  _contentBackground.backgroundColor = color;
  [self placeContentBackground];
}

// The content span from the model, so it scrolls with the rows and ends where they end.
- (void)placeContentBackground
{
  UICollectionView *view = self.collectionView;
  if (_contentBackground == nil || view == nil) {
    return;
  }
  if (_contentBackgroundColor == nil) {
    [_contentBackground removeFromSuperview];
    return;
  }
  if (_contentBackground.superview != view) {
    [view insertSubview:_contentBackground atIndex:0];
  }
  const auto [from, to] = _model->contentSpan(_viewportLength);
  const CGSize size = view.bounds.size;
  _contentBackground.frame = [self led:_config.horizontal ? CGRectMake(from, 0, to - from, size.height)
                                                           : CGRectMake(0, from, size.width, to - from)];
}
- (void)setSeparatorColor:(UIColor *)separatorColor
{
  if (separatorColor == _separatorColor || [separatorColor isEqual:_separatorColor]) {
    return;
  }
  _separatorColor = separatorColor;
  [self invalidateLayout];
}

- (std::optional<flume::Pinned>)pinned
{
  if (_sticky.empty()) {
    return std::nullopt;
  }
  return _model->pinned(_sticky, [self pinLineIn:self.collectionView.bounds], _viewportLength);
}

// Where headers pin: the viewport's start and stickyHeaderConfig's offset, or above it by what a scroll down has hidden of them.
- (CGFloat)pinLineIn:(CGRect)bounds
{
  return [self viewportFor:bounds].start + _pinOffset - _hiding.hidden();
}

- (void)setPinOffset:(CGFloat)offset
{
  if (offset != _pinOffset) {
    _pinOffset = offset;
    [self invalidateLayout];
  }
}

- (void)setHidesPinnedOnScroll:(BOOL)hides
{
  if (hides != _hidesPinnedOnScroll) {
    _hidesPinnedOnScroll = hides;
    _hiding.show();
    [self invalidateLayout];
  }
}

// A bounce past either end is no scroll, and neither is an offset the layout moves to keep the rows in place.
- (void)hidePinnedFor:(CGRect)newBounds
{
  const FLMViewport viewport = [self viewportFor:newBounds];
  const CGFloat last = std::max<CGFloat>(0, _model->contentLength(static_cast<float>(viewport.length)) - viewport.length);
  const CGFloat start = std::clamp<CGFloat>(viewport.start, 0, last);
  const CGFloat delta = start - _hidingFrom;
  _hidingFrom = start;
  if (!_hidesPinnedOnScroll || _config.inverted || _keepsOffset || delta == 0) {
    return;
  }
  const auto header = _model->pinnedListHeader(start + _pinOffset, viewport.length);
  const auto row = _model->pinned(_sticky, start + _pinOffset - _hiding.hidden(), viewport.length);
  const float pinned = (header ? _model->itemLength(header->index) : 0) + (row ? _model->itemLength(row->index) : 0);
  // They are out of view once they left the room above them too.
  const float length = pinned > 0 ? pinned + static_cast<float>(_pinOffset) : 0;
  UIScrollView *view = self.collectionView;
  if (!_keepsPinned && (view.isTracking || view.isDragging || view.isDecelerating)) {
    _hiding.scrolled(delta, start, length);
  } else {
    _hiding.moved(delta, start, length);
  }
}

- (BOOL)masonry
{
  return _model->walls();
}

- (BOOL)pinsListHeader
{
  return _config.pinsListHeader && !_config.inverted && _config.dataStart > 0;
}

- (std::optional<flume::Pinned>)pinnedListHeader
{
  return _model->pinnedListHeader([self pinLineIn:self.collectionView.bounds], _viewportLength);
}

- (CGFloat)pinnedListHeaderLength
{
  const auto header = [self pinnedListHeader];
  return header ? _pinOffset + _model->itemLength(header->index) : 0;
}

// The list's header is over the sticky row that a next one pushes under it.
- (void)pin:(UICollectionViewLayoutAttributes *)attributes at:(CGFloat)start
{
  CGRect frame = attributes.frame;
  if (_config.horizontal) {
    frame.origin.x = start + _lead;
  } else {
    frame.origin.y = start + _lead;
  }
  attributes.frame = frame;
  attributes.zIndex = attributes.indexPath.item < _config.dataStart ? 2 : 1;
}

#pragma mark - Measuring

// A measuring session keeps what is on screen in place: the anchor's summed move shifts the offset once at its end.
- (void)beginMeasuring
{
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  _measureViewport = static_cast<float>(viewport.length);
  _measureAnchor = _model->anchorAt(static_cast<float>(viewport.start), _measureViewport);
  _measureMoved = 0;
  _measuredAny = NO;
}

- (void)measureRows:(flume::IndexRange)rows
{
  [self measureRows:rows through:nullptr skipsGiven:NO];
}

// Before a batch the store already holds the data after its ops, so each item measures the data it will show.
- (void)measureRows:(flume::IndexRange)rows through:(const flume::ListOps *)ops
{
  [self measureRows:rows through:ops skipsGiven:NO];
}

- (void)measureRows:(flume::IndexRange)rows through:(const flume::ListOps *)ops skipsGiven:(BOOL)skipsGiven
{
  if (self.measureItem == nil) {
    return;
  }
  std::vector<std::pair<int, float>> wall;
  for (int row = rows.first; row <= rows.last; row++) {
    const flume::IndexRange items = _model->itemsOfRows(row, row);
    for (int index = items.first; index <= items.last; index++) {
      const std::optional<int> data = ops ? flume::mapIndex(*ops, index) : std::optional<int>(index);
      if (!data) {
        continue;
      }
      // A row that gained or lost its separator in these ops measures again, so the batch lays it out at its length.
      if (_model->measured(index) && !(ops != nullptr && flume::isNeighbor(*ops, *data))) {
        continue;
      }
      if (skipsGiven && _model->given(index)) {
        continue;
      }
      const CGFloat length = self.measureItem(*data);
      if (length < 0) {
        continue;
      }
      _measuredAny = YES;
      if (_config.masonry) {
        wall.emplace_back(index, static_cast<float>(length));
        continue;
      }
      _measureMoved += _model->setLength(index, static_cast<float>(length), _measureAnchor, _measureViewport, ops != nullptr).anchorMoved;
    }
  }
  // Each length places every item after it again, so all of them go in at once.
  if (!wall.empty()) {
    _measureMoved += _model->setLengths(wall, _measureAnchor, _measureViewport, ops != nullptr).anchorMoved;
  }
}

- (void)endMeasuring
{
  if (!_measuredAny || _preparing) {
    return;
  }
  if (_measureMoved != 0) {
    _keptShift += _measureMoved;
    CGPoint offset = self.collectionView.contentOffset;
    if (_config.horizontal) {
      offset.x += _measureMoved;
    } else {
      offset.y += _measureMoved;
    }
    [self moveOffset:offset];
  }
  [self invalidateLayout];
}

// Until a row is measured they all count as 50 points, so a screen of taller ones would build many cells for nothing.
- (void)measureFirstRows
{
  [self beginMeasuring];
  [self measureLandingOfRow:[self rowOf:std::max(0, _measureAnchor)] viewPosition:0 lengthBefore:0];
  // Inside prepareLayout, where the end of the measuring leaves the offset alone. An inverted list grows before its rows.
  if (_measureMoved == 0) {
    return;
  }
  CGPoint offset = self.collectionView.contentOffset;
  if (_config.horizontal) {
    offset.x = [self clampedOffset:offset.x + _measureMoved];
  } else {
    offset.y = [self clampedOffset:offset.y + _measureMoved];
  }
  self.collectionView.contentOffset = offset;
}

// The walk counts each row with the separator and the gaps after it.
- (flume::IndexRange)measureLandingOfRow:(int)row viewPosition:(CGFloat)viewPosition lengthBefore:(float)lengthBefore
{
  if (_model->walls() && _model->count() > 0) {
    const auto landing = [&] {
      return flume::landingItems(*_model.access(), row, static_cast<float>(viewPosition), _measureViewport, lengthBefore);
    };
    [self measureRows:flume::IndexRange{row, row}];
    // The lengths that come in move the items after them, so it looks again until it finds no other.
    for (flume::IndexRange rows = landing();;) {
      [self measureRows:rows];
      const flume::IndexRange shown = landing();
      if (shown.first >= rows.first && shown.last <= rows.last) {
        return rows;
      }
      rows = {std::min(rows.first, shown.first), std::max(rows.last, shown.last)};
    }
  }
  const flume::IndexRange rows =
      flume::landingRows(row, static_cast<float>(viewPosition), _measureViewport, [self rowCount], [&](int at) {
        [self measureRows:flume::IndexRange{at, at}];
        return _model->rowStride(at);
      }, lengthBefore);
  [self measureRows:rows];
  return rows;
}

// Inside beginMeasuring. An item of a masonry list that measures once a jump is past it moves its column alone, which shows
// as the columns sliding against each other on the way back.
- (void)measureWallBefore:(int)row
{
  if (!_config.masonry || _config.lanes < 2 || row <= _wallMeasured) {
    return;
  }
  // The app's lengths place them well enough.
  [self measureRows:flume::IndexRange{_wallMeasured, std::min(row, [self rowCount]) - 1} through:nullptr skipsGiven:YES];
  _wallMeasured = row;
}

- (void)measureAhead:(const std::vector<int> &)items
{
  if (items.empty()) {
    return;
  }
  [self beginMeasuring];
  std::vector<std::pair<int, float>> lengths;
  for (const int index : items) {
    const CGFloat length = self.measureItem != nil ? self.measureItem(index) : -1;
    if (length >= 0) {
      lengths.emplace_back(index, static_cast<float>(length));
    }
  }
  if (!lengths.empty()) {
    _measuredAny = YES;
    _measureMoved += _model->setLengths(lengths, _measureAnchor, _measureViewport, false).anchorMoved;
  }
  [self endMeasuring];
}

// UIScrollView's range on the scroll axis, with the adjusted insets.
- (CGFloat)clampedOffset:(float)offset
{
  return [self clampedOffset:offset grown:0];
}

// In content that long and a bit more.
- (CGFloat)clampedOffset:(float)offset grown:(double)grown
{
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const CGSize size = self.collectionView.bounds.size;
  const float content =
      static_cast<float>(_model->contentLength(static_cast<float>([self viewportFor:self.collectionView.bounds].length)) + grown);
  return flume::clampOffset(offset, content, static_cast<float>([self mainLength:size]),
                            static_cast<float>(_config.horizontal ? insets.left : insets.top),
                            static_cast<float>(_config.horizontal ? insets.right : insets.bottom));
}

// Rows that come out shorter than their estimates leave a list at the end of its content past it.
- (void)keepBeforeEnd
{
  CGPoint offset = self.collectionView.contentOffset;
  const CGFloat end = [self clampedOffset:INFINITY];
  if ((_config.horizontal ? offset.x : offset.y) <= end + 0.5) {
    return;
  }
  if (_config.horizontal) {
    offset.x = end;
  } else {
    offset.y = end;
  }
  [self moveOffset:offset];
}

// The visual bottom is the end of the scroll range in every list: upright, inverted and stacked from the end.
- (CGFloat)distanceToVisualBottom
{
  const CGPoint offset = self.collectionView.contentOffset;
  return std::max<CGFloat>(0, [self clampedOffset:INFINITY] - (_config.horizontal ? offset.x : offset.y));
}

- (int)headerOverIndex:(NSInteger)index
{
  return flume::headerOver(_sticky, static_cast<int>(index), _config.inverted).value_or(-1);
}

// Inside beginMeasuring. The view offset that places the item under the headers that pin above it.
- (float)measureHeadersOver:(int)target under:(FLMUnder)under viewPosition:(CGFloat)viewPosition
{
  float length = 0;
  const int sticky = under == FLMUnderEveryHeader ? [self headerOverIndex:target] : -1;
  const int list = under != FLMUnderNone && self.pinsListHeader && target > 0 ? 0 : -1;
  for (const int header : {list, sticky}) {
    if (header < 0 || header >= _model->count()) {
      continue;
    }
    const int row = _model->rowOf(header);
    [self measureRows:flume::IndexRange{row, row}];
    length += _model->itemLength(header);
  }
  if (length > 0) {
    length += static_cast<float>(_pinOffset);
  }
  return flume::headerLead(length, static_cast<float>(viewPosition), _config.inverted);
}

- (CGFloat)targetOffsetForIndex:(NSInteger)index
                    viewPosition:(CGFloat)viewPosition
                      viewOffset:(CGFloat)viewOffset
                           under:(FLMUnder)under
{
  const std::optional<int> target = flume::clampIndex(static_cast<int>(index), _model->count());
  if (!target) {
    return NAN;
  }
  [self beginMeasuring];
  const float lengthBefore =
      static_cast<float>(viewOffset) + [self measureHeadersOver:*target under:under viewPosition:viewPosition];
  [self measureWallBefore:[self rowOf:*target]];
  [self measureLandingOfRow:[self rowOf:*target] viewPosition:viewPosition lengthBefore:lengthBefore];
  [self endMeasuring];
  const flume::ItemRect rect = _model->rectOf(*target, [self crossLength:self.collectionView.bounds.size], _measureViewport);
  const float viewportStart = flume::alignedViewportStart(
      _config.horizontal ? rect.x : rect.y, _config.horizontal ? rect.width : rect.height, _measureViewport,
      static_cast<float>(viewPosition), lengthBefore, _config.inverted);
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  return [self clampedOffset:viewportStart - static_cast<float>(_config.horizontal ? insets.left : insets.top)];
}

- (CGFloat)offsetForVisualEdge:(flume::VisualEdge)edge
{
  const bool top = edge == flume::VisualEdge::Top;
  if (_model->count() > 0) {
    // Upright, the top shows item 0 at the content start; inverted, the last item at the content end.
    const bool contentStart = top != _config.inverted;
    [self beginMeasuring];
    [self measureLandingOfRow:contentStart ? 0 : [self rowCount] - 1 viewPosition:contentStart ? 0 : 1 lengthBefore:0];
    [self endMeasuring];
  }
  return [self clampedOffset:top ? -INFINITY : INFINITY];
}

- (CGFloat)targetOffsetForVisualEdge:(flume::VisualEdge)edge
{
  // The content start has nothing before it.
  if ((edge == flume::VisualEdge::Top) == _config.inverted) {
    [self beginMeasuring];
    [self measureWallBefore:[self rowCount]];
    [self endMeasuring];
  }
  return [self offsetForVisualEdge:edge];
}

- (CGFloat)targetOffsetForContentOffset:(CGFloat)offset overflow:(BOOL)overflow
{
  if (_config.masonry) {
    [self beginMeasuring];
    // The lengths that come in put other items at the offset.
    for (int row = -1, next = 0; next > row;) {
      row = next;
      [self measureWallBefore:row];
      next = _model->landingAt(offset, _measureViewport).index;
    }
    [self endMeasuring];
  }
  return [self offsetForContentOffset:offset overflow:overflow];
}

// Flipped for an inverted list, and inside the insets unless it may overflow.
- (CGFloat)offsetForContentOffset:(CGFloat)offset overflow:(BOOL)overflow
{
  const float content = _model->contentLength(static_cast<float>([self viewportFor:self.collectionView.bounds].length));
  const float bounds = static_cast<float>([self mainLength:self.collectionView.bounds.size]);
  const float start = flume::contentStartOffset(static_cast<float>(offset), content, bounds, _config.inverted);
  return overflow ? start : [self clampedOffset:start];
}

- (CGFloat)mainOffset
{
  const CGPoint offset = self.collectionView.contentOffset;
  return _config.horizontal ? offset.x : offset.y;
}

- (flume::ScrollBox)scrollBoxWithInsets:(UIEdgeInsets)insets
{
  return flume::ScrollBox{[self mainLength:self.collectionView.bounds.size], _config.horizontal ? insets.left : insets.top,
                          _config.horizontal ? insets.right : insets.bottom, static_cast<bool>(_config.inverted)};
}

// Moves nothing: UIKit leaves a fling standing when the offset changes inside the release callback.
- (std::optional<flume::SnapTarget>)snapFor:(const flume::SnapConfig &)config
                                  release:(const flume::SnapRelease &)release
                                   insets:(UIEdgeInsets)insets
{
  if (!config.active()) {
    return std::nullopt;
  }
  const auto measure = [&](int index) { return static_cast<float>(self.measureItem != nil ? self.measureItem(index) : -1); };
  // On a copy, as it binds the rows on the way.
  const flume::ListLayout model = *_model.access();
  return flume::scrollSnap(config, release, model, [self scrollBoxWithInsets:insets], measure);
}

- (CGFloat)snapOffsetOf:(int)index align:(flume::SnapAlign)align insets:(UIEdgeInsets)insets
{
  return flume::scrollSnapOffsetOf(index, align, *_model.access(), [self scrollBoxWithInsets:insets]);
}

- (std::optional<flume::SnapPoint>)snapPointFor:(const flume::SnapConfig &)config insets:(UIEdgeInsets)insets
{
  return flume::scrollSnapPointAt(config, [self mainOffset], *_model.access(), [self scrollBoxWithInsets:insets]);
}

- (std::optional<double>)offsetOfSnapPoint:(const flume::SnapPoint &)point
                                    config:(const flume::SnapConfig &)config
                                    insets:(UIEdgeInsets)insets
{
  return flume::scrollSnapPointOffset(point, config, [self mainOffset], *_model.access(), [self scrollBoxWithInsets:insets]);
}

- (BOOL)pagesAsScrollView:(const flume::SnapConfig &)config insets:(UIEdgeInsets)insets
{
  return flume::pagesAsScrollView(config, [self mainOffset], *_model.access(), [self scrollBoxWithInsets:insets]);
}

- (void)measureGlideToIndex:(NSInteger)index
               viewPosition:(CGFloat)viewPosition
                 viewOffset:(CGFloat)viewOffset
                      under:(FLMUnder)under
{
  const std::optional<int> target = flume::clampIndex(static_cast<int>(index), _model->count());
  if (!target) {
    return;
  }
  [self beginMeasuring];
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float start = static_cast<float>(viewport.start);
  const std::vector<int> visible = _model->itemsIn(start, start + _measureViewport, _measureViewport);
  const float lengthBefore =
      static_cast<float>(viewOffset) + [self measureHeadersOver:*target under:under viewPosition:viewPosition];
  [self measureWallBefore:[self rowOf:*target]];
  const flume::IndexRange landing = [self measureLandingOfRow:[self rowOf:*target]
                                                 viewPosition:viewPosition
                                                 lengthBefore:lengthBefore];
  if (!visible.empty()) {
    const auto [low, high] = std::minmax_element(visible.begin(), visible.end());
    [self measureRows:flume::glideWindow({[self rowOf:*low], [self rowOf:*high]}, landing)];
  }
  [self endMeasuring];
}

- (flume::IndexRange)jumpItemsToIndex:(NSInteger)index
                         viewPosition:(CGFloat)viewPosition
                           viewOffset:(CGFloat)viewOffset
                                under:(FLMUnder)under
                           glideStart:(CGFloat)glideStart
{
  const std::optional<int> target = flume::clampIndex(static_cast<int>(index), _model->count());
  if (!target) {
    return {0, -1};
  }
  [self beginMeasuring];
  const float lengthBefore =
      static_cast<float>(viewOffset) + [self measureHeadersOver:*target under:under viewPosition:viewPosition];
  [self measureWallBefore:[self rowOf:*target]];
  flume::IndexRange rows = [self measureLandingOfRow:[self rowOf:*target]
                                        viewPosition:viewPosition
                                        lengthBefore:lengthBefore];
  if (!std::isnan(glideStart)) {
    const float start = static_cast<float>(glideStart);
    const std::vector<int> from = _model->itemsIn(start, start + _measureViewport, _measureViewport);
    if (!from.empty()) {
      const auto [low, high] = std::minmax_element(from.begin(), from.end());
      rows = flume::glideWindow({[self rowOf:*low], [self rowOf:*high]}, rows);
    }
  }
  [self endMeasuring];
  return _model->itemsOfRows(rows.first, rows.last);
}

#pragma mark - Anchoring

// A row that self-sizes inside performBatchUpdates loses its offset adjustment, so the rows a batch can show measure first.
- (void)measureBatchRowsThrough:(const flume::ListOps *)ops
{
  [self beginMeasuring];
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float start = static_cast<float>(viewport.start);
  const std::vector<int> visible = _model->itemsIn(start, start + _measureViewport, _measureViewport);
  if (!visible.empty()) {
    const auto [low, high] = std::minmax_element(visible.begin(), visible.end());
    const flume::IndexRange rows{_model->rowOf(*low), _model->rowOf(*high)};
    [self measureRows:rows through:ops];
    flume::batchRows(rows, _measureViewport, [self rowCount], [&](int row) {
      [self measureRows:flume::IndexRange{row, row} through:ops];
      return _model->rowStride(row);
    });
  }
  [self endMeasuring];
}

// What is on screen stays in place, or the end of a list that follows it.
- (void)measureShownRows
{
  const BOOL follows = !_model->bottomAnchored() && [self followsViewportNow];
  [self measureBatchRowsThrough:nullptr];
  if (!follows || _pendingOffset) {
    return;
  }
  CGPoint offset = self.collectionView.contentOffset;
  if (_config.horizontal) {
    offset.x = [self clampedOffset:INFINITY];
  } else {
    offset.y = [self clampedOffset:INFINITY];
  }
  [self moveOffset:offset];
}

- (BOOL)leads
{
  return _lead != 0;
}

- (void)measureChangedRowsWithSpans:(const flume::LaneSpans &)spans
{
  _changedLengths.clear();
  _changedRows.clear();
  _placesBefore.clear();
  if (!_update || self.measureItem == nil) {
    return;
  }
  UICollectionView *view = self.collectionView;
  const std::vector<int> &changed = _update->ops.changed;
  const double start = [self viewportFor:view.bounds].start;
  double shrunk = 0;
  // The rows are at their previous positions here, and the data at the next ones.
  const auto measure = [&](int index) {
    const std::optional<int> next = flume::mapIndex(_update->ops, index);
    if (!next || std::find(changed.begin(), changed.end(), *next) == changed.end() || !_changedRows.insert(*next).second) {
      return;
    }
    const CGFloat length = self.measureItem(*next);
    if (length >= 0 && length != _model->itemLength(index)) {
      _changedLengths.emplace_back(*next, static_cast<float>(length));
      shrunk += std::max(0., static_cast<double>(_model->itemLength(index)) - length);
    }
  };
  _placesChanged = YES;
  _measureSpans = &spans;
  // UIKit binds every one that has a cell with the batch: the pinned ones, and those it prepared ahead, too.
  for (NSIndexPath *path in view.indexPathsForVisibleItems) {
    measure(static_cast<int>(path.item));
  }
  for (int index : _model->itemsIn(start - _viewportLength, start + 2 * _viewportLength, _viewportLength)) {
    if ([view cellForItemAtIndexPath:[NSIndexPath indexPathForItem:index inSection:0]] != nil) {
      measure(index);
    }
  }
  // A shorter row lets in the ones next to the viewport.
  std::vector<int> entering;
  if (shrunk > 0) {
    entering = _model->itemsIn(start - shrunk, start + _viewportLength + shrunk, _viewportLength);
    for (int index : entering) {
      measure(index);
    }
  }
  _measureSpans = nullptr;
  [self keepReadRow];
  const flume::ListOps &ops = _update->ops;
  if (ops.removed.empty() && ops.inserted.empty() && ops.moved.empty()) {
    [self leadBatchWithSpans:spans];
  }
  for (int index : entering) {
    if (const std::optional<int> next = flume::mapIndex(ops, index)) {
      _placesBefore[*next] = [self led:[self frameOf:index]];
    }
  }
}

// What the user reads stays in place of the first row that starts in view, when the batch measured the row for it.
- (void)keepReadRow
{
  const std::optional<std::pair<int, int>> cut = [self changedCutRow];
  _changedCut = -1;
  if (!cut || _update->outcome == flume::AnchorOutcome::KeepOffset) {
    return;
  }
  float length = 0;
  const flume::IndexRange items = _model->itemsOfRows(_model->rowOf(cut->first), _model->rowOf(cut->first));
  for (int index = items.first; index <= items.last; index++) {
    const std::optional<int> next = flume::mapIndex(_update->ops, index);
    const auto changed = std::find_if(_changedLengths.begin(), _changedLengths.end(),
                                      [&](const auto &entry) { return next && entry.first == *next; });
    length = std::max(length, changed != _changedLengths.end() ? changed->second : _model->itemLength(index));
  }
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float viewportLength = static_cast<float>(viewport.length);
  if (const auto move = _model->readingMove(cut->first, length, viewport.start, viewportLength)) {
    // The edge of a list anchored at its bottom is the row's end, which moves with its length.
    const float grown = _model->bottomAnchored() ? length - [self rowLengthOf:cut->first] : 0;
    const float edge = static_cast<float>(_model->anchorEdgeOf(cut->first, viewportLength) + grown - *move);
    _update->items.insert(_update->items.begin(), {cut->first, edge});
  }
}

- (float)rowLengthOf:(int)index
{
  const flume::IndexRange items = _model->itemsOfRows(_model->rowOf(index), _model->rowOf(index));
  float length = 0;
  for (int item = items.first; item <= items.last; item++) {
    length = std::max(length, _model->itemLength(item));
  }
  return length;
}

// An item with new data in the row that the start of the viewport cuts, or its end when the list is anchored there, before and
// after the ops. None when they move it away from the first row that starts in view.
- (std::optional<std::pair<int, int>>)changedCutRow
{
  if (!_update || _update->items.empty()) {
    return std::nullopt;
  }
  const flume::ListOps &ops = _update->ops;
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const BOOL atEnd = _model->bottomAnchored();
  const int anchor = _update->items.front().first;
  const std::optional<int> anchorNext = flume::mapIndex(ops, anchor);
  for (const auto &[index, edge] : _update->items) {
    const std::optional<int> next = flume::mapIndex(ops, index);
    const BOOL isCut = atEnd ? edge > viewport.start + viewport.length + 0.5 : edge < viewport.start - 0.5;
    if (isCut && next && std::find(ops.changed.begin(), ops.changed.end(), *next) != ops.changed.end() &&
        (!anchorNext || *anchorNext - *next == anchor - index)) {
      return std::pair<int, int>{index, *next};
    }
  }
  return std::nullopt;
}

- (BOOL)measuredChangedRow:(int)next
{
  return _changedRows.count(next) != 0;
}

- (void)leadBatchWithSpans:(const flume::LaneSpans &)spans
{
  const std::optional<std::pair<int, float>> kept = [self keptItem];
  if (_changedLengths.empty() || !kept || !(spans == _model->spans())) {
    return;
  }
  const flume::LengthChange change = _model->changeWith(_changedLengths, kept->first, _viewportLength);
  const CGFloat target = [self clampedOffset:static_cast<float>(_update->offset + change.anchorMoved) grown:change.contentMoved];
  const CGFloat lead = target - _update->offset;
  if (std::fabs(lead) < 0.5) {
    return;
  }
  _lead = lead;
  _keptShift += lead;
  CGPoint offset = self.collectionView.contentOffset;
  if (_config.horizontal) {
    offset.x += lead;
  } else {
    offset.y += lead;
  }
  [UIView performWithoutAnimation:^{
    [self invalidateLayout];
    [self moveOffset:offset];
    [self.collectionView layoutIfNeeded];
  }];
}

// The new lengths go in with the batch, so UIKit moves the rows after a changed one along with it.
- (void)placeChangedRows
{
  if (_changedLengths.empty()) {
    return;
  }
  _model->setLengths(_changedLengths, -1, _viewportLength);
  _changedLengths.clear();
  if (_lead == 0) {
    return;
  }
  _lead = 0;
  // The next scroll counts from here, or it would hide a pinned header by the lead.
  const BOOL nested = _keepsOffset;
  _keepsOffset = YES;
  [self hidePinnedFor:self.collectionView.bounds];
  _keepsOffset = nested;
}

// The rows a batch adds, and the changed ones it lets in, measure once its ops are in the layout, around the row it keeps in place
// or the kept offset.
- (void)measureNewBatchRows
{
  if (!_update) {
    return;
  }
  [self beginMeasuring];
  const std::optional<std::pair<int, float>> kept = [self keptItem];
  const int item = kept ? kept->first : _measureAnchor;
  if (item < 0) {
    return;
  }
  const int row = _model->rowOf(item);
  [self measureRows:flume::IndexRange{row, row}];
  // A viewport past each edge of the screen, which UIKit prepares, also when that row is at the other edge.
  const float inside =
      kept ? static_cast<float>(std::fabs(kept->second - [self viewportFor:self.collectionView.bounds].start)) : 0;
  flume::batchRows(flume::IndexRange{row, row}, _measureViewport + std::min(inside, _measureViewport), [self rowCount], [&](int at) {
    [self measureRows:flume::IndexRange{at, at}];
    [self measureChangedRowsIn:at];
    return _model->rowStride(at);
  });
  // UIKit asks for the offset with these lengths, so nothing moves here.
  _measureMoved = 0;
  _measuredAny = NO;
}

- (void)measureChangedRowsIn:(int)row
{
  if (!_placesChanged) {
    return;
  }
  const std::vector<int> &changed = _update->ops.changed;
  const flume::IndexRange items = _model->itemsOfRows(row, row);
  for (int index = items.first; index <= items.last; index++) {
    if (std::find(changed.begin(), changed.end(), index) == changed.end() || !_changedRows.insert(index).second) {
      continue;
    }
    const CGFloat length = self.measureItem(index);
    if (length >= 0 && length != _model->itemLength(index)) {
      const std::pair<int, float> placed{index, static_cast<float>(length)};
      _model->setLengths({&placed, 1}, -1, _viewportLength);
    }
  }
}

// The first recorded row that survives the batch and where its edge was. None when other rows come for all the data in view: a
// footer stays too, and can be thousands of rows further then.
- (std::optional<std::pair<int, float>>)keptRow
{
  if (!_update) {
    return std::nullopt;
  }
  const auto &shown = _update->shown;
  const auto goes = [&](const auto &row) { return !flume::mapIndex(_update->ops, row.first); };
  if (!shown.empty() && std::all_of(shown.begin(), shown.end(), goes)) {
    return std::nullopt;
  }
  for (const auto &[index, edge] : _update->items) {
    const std::optional<int> now = flume::mapIndex(_update->ops, index);
    if (now && *now < _model->count()) {
      return std::pair<int, float>{*now, edge};
    }
  }
  return std::nullopt;
}

// That row, or the one that takes the place of the first one when none survives. None when the batch keeps the offset.
- (std::optional<std::pair<int, float>>)keptItem
{
  if (!_update || _update->outcome == flume::AnchorOutcome::KeepOffset) {
    return std::nullopt;
  }
  if (const auto row = [self keptRow]) {
    return row;
  }
  if (_update->shown.empty() || _model->count() == 0) {
    return std::nullopt;
  }
  const auto &[index, edge] = _update->shown.front();
  return std::pair<int, float>{std::min(flume::placeOf(_update->ops, index), _model->count() - 1), edge};
}

- (flume::AnchorDecision)prepareForOps:(const flume::ListOps &)ops
                                 count:(NSInteger)count
                                 spans:(const flume::LaneSpans &)spans
                                 edges:(flume::EdgeInserts)edges
{
  // The rows measure the new data, so at its widths.
  _measureSpans = &spans;
  [self measureBatchRowsThrough:&ops];
  _measureSpans = nullptr;
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float start = static_cast<float>(viewport.start);
  const float length = static_cast<float>(viewport.length);
  const CGPoint offset = self.collectionView.contentOffset;
  FLMAnchorUpdate update{ops, flume::AnchorOutcome::KeepAnchor, _config.horizontal ? offset.x : offset.y, {}};
  const int anchor = _model->anchorAt(start, length);
  if (anchor >= 0) {
    std::vector<int> visible = _model->itemsIn(start, start + length, length);
    // From the anchored edge: item order for upright and inverted lists, reversed for one stacked from its end.
    std::sort(visible.begin(), visible.end());
    if (_config.stackFromEnd) {
      std::reverse(visible.begin(), visible.end());
    }
    update.items.emplace_back(anchor, _model->anchorEdgeOf(anchor, length));
    for (int index : visible) {
      if (index != anchor) {
        update.items.emplace_back(index, _model->anchorEdgeOf(index, length));
      }
      if (_model->isData(index)) {
        update.shown.emplace_back(index, _model->anchorEdgeOf(index, length));
      }
    }
  }
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const float low = -static_cast<float>(_config.horizontal ? insets.left : insets.top);
  const float high = [self clampedOffset:INFINITY];
  const float current = static_cast<float>(update.offset);
  const flume::AnchorState state{std::max(0.f, current - low), std::max(0.f, high - current), length,
                                 _pendingOffset.has_value()};
  // A kept position follows its row through the ops.
  if (_pendingOffset && _pendingOffset->kind == FLMPendingOffset::Kind::Anchor) {
    _pendingOffset->index = flume::mapIndex(ops, _pendingOffset->index).value_or(_pendingOffset->index);
  }
  const flume::AnchorDecision decision = flume::decideAnchor(_anchorConfig, state, edges.visualTop, edges.visualBottom);
  update.outcome = decision.outcome;
  _update = std::move(update);
  _appearShift = 0;
  _batchTarget.reset();
  const std::optional<std::pair<int, int>> cut = [self changedCutRow];
  _changedCut = cut ? cut->second : -1;
  return decision;
}

#pragma mark - UICollectionViewLayout

+ (Class)layoutAttributesClass
{
  return FLMLayoutAttributes.class;
}

- (void)scheduleOffset:(const FLMPendingOffset &)pending
{
  _pendingOffset = pending;
  [self invalidateLayout];
}

- (BOOL)hasPendingOffset
{
  return _pendingOffset.has_value();
}

- (CGFloat)keptShift
{
  return _keptShift;
}

- (CGFloat)offsetOfPending:(const FLMPendingOffset &)pending
{
  switch (pending.kind) {
    case FLMPendingOffset::Kind::Landing:
      return [self targetOffsetForIndex:pending.index viewPosition:pending.viewPosition viewOffset:pending.viewOffset under:FLMUnderListHeader];
    case FLMPendingOffset::Kind::Edge:
      return [self targetOffsetForVisualEdge:pending.edge];
    case FLMPendingOffset::Kind::Offset:
      return [self targetOffsetForContentOffset:pending.contentOffset overflow:NO];
    case FLMPendingOffset::Kind::Anchor:
      break;
  }
  const int index = std::min(pending.index, _model->count() - 1);
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const float edge = _model->anchorEdgeOf(index, static_cast<float>(_viewportLength));
  const float start =
      flume::keptViewportStart(edge, pending.anchorDelta, pending.fromEnd, static_cast<float>(_viewportLength));
  return [self clampedOffset:start - static_cast<float>(_config.horizontal ? insets.left : insets.top)];
}

- (void)prepareLayout
{
  [super prepareLayout];
  _reloadPending = NO;
  _preparing = YES;
  _bounds = self.collectionView.bounds.size;
  _viewportLength = [self viewportFor:self.collectionView.bounds].length;
  if (_pendingOffset && _model->count() > 0 && _viewportLength > 0) {
    const FLMPendingOffset pending = *_pendingOffset;
    _pendingOffset.reset();
    CGFloat offset = [self offsetOfPending:pending];
    if (pending.opens) {
      _model->takeMeans();
      offset = [self offsetOfPending:pending];
    }
    CGPoint point = self.collectionView.contentOffset;
    if (_config.horizontal) {
      point.x = offset;
    } else {
      point.y = offset;
    }
    self.collectionView.contentOffset = point;
  }
  if (!_update && _viewportLength > 0 && _model->count() > 0 && !_model->anyRowMeasured()) {
    [self measureFirstRows];
  }
  [self placeContentBackground];
  _preparing = NO;
}

- (CGSize)collectionViewContentSize
{
  CGFloat content = _model->contentLength(_viewportLength) + _lead;
  return _config.horizontal ? CGSizeMake(content, _bounds.height) : CGSizeMake(_bounds.width, content);
}

- (NSArray<UICollectionViewLayoutAttributes *> *)layoutAttributesForElementsInRect:(CGRect)rect
{
  const float start = (_config.horizontal ? CGRectGetMinX(rect) : CGRectGetMinY(rect)) - _lead;
  const float end = (_config.horizontal ? CGRectGetMaxX(rect) : CGRectGetMaxY(rect)) - _lead;
  std::vector<int> items = _model->itemsIn(start, end, _viewportLength);
  if (!items.empty()) {
    const auto [first, last] = std::minmax_element(items.begin(), items.end());
    _model->place(*first, *last);
  }
  const auto sticky = [self pinned];
  const auto listHeader = [self pinnedListHeader];
  NSMutableArray<UICollectionViewLayoutAttributes *> *out = [NSMutableArray arrayWithCapacity:items.size() + 2];
  for (int index : items) {
    if ((sticky && sticky->index == index) || (listHeader && listHeader->index == index)) {
      continue;
    }
    [out addObject:[self attributesOf:index]];
  }
  for (const auto &pinned : {sticky, listHeader}) {
    if (pinned) {
      UICollectionViewLayoutAttributes *attributes = [self attributesOf:pinned->index];
      [self pin:attributes at:pinned->start];
      [out addObject:attributes];
    }
  }
  _pinnedIndex = sticky ? sticky->index : -1;
  _listHeaderPinned = listHeader.has_value();
  return out;
}

- (UICollectionViewLayoutAttributes *)layoutAttributesForItemAtIndexPath:(NSIndexPath *)indexPath
{
  const int index = static_cast<int>(indexPath.item);
  if (index < 0 || index >= _model->count()) {
    return nil;
  }
  UICollectionViewLayoutAttributes *attributes = [self attributesOf:index];
  for (const auto &pinned : {[self pinned], [self pinnedListHeader]}) {
    if (pinned && pinned->index == index) {
      [self pin:attributes at:pinned->start];
    }
  }
  return attributes;
}

// Any new size lays out again: an inverted list shorter than its viewport sits at the viewport's end.
// How far a list anchored at its end moves to keep that end in view, inside the scroll range at these bounds.
- (CGFloat)endKeepingShiftFrom:(CGFloat)oldEnd to:(CGFloat)newEnd bounds:(CGRect)bounds
{
  if (![self keepsEnd] || _pendingOffset || _model->count() == 0) {
    return 0;
  }
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const float start = static_cast<float>(_config.horizontal ? insets.left : insets.top);
  const float end = static_cast<float>(_config.horizontal ? insets.right : insets.bottom);
  const float length = static_cast<float>([self mainLength:bounds.size]);
  const float content = _model->contentLength(static_cast<float>([self viewportFor:bounds].length));
  const float offset = static_cast<float>(_config.horizontal ? bounds.origin.x : bounds.origin.y);
  const float kept = flume::offsetAfterViewportChange(true, offset, static_cast<float>(oldEnd), static_cast<float>(newEnd),
                                                      flume::clampOffset(-INFINITY, content, length, start, end),
                                                      flume::clampOffset(INFINITY, content, length, start, end));
  return kept - offset;
}

- (CGFloat)keptEdge
{
  const CGRect bounds = self.collectionView.bounds;
  if ([self mainLength:bounds.size] <= 0) {
    return NAN;
  }
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  // UIKit rounds each kept offset to whole pixels, so a run of resizes starts from the unrounded edge instead of drifting.
  if (!std::isnan(_keptEdge) && CGRectEqualToRect(bounds, _keptEdgeBounds) &&
      UIEdgeInsetsEqualToEdgeInsets(insets, _keptEdgeInsets) && _keptEdgeFromEnd == [self keepsEnd]) {
    return _keptEdge;
  }
  return [self edgeDistanceIn:bounds insets:insets] + (_config.horizontal ? bounds.origin.x : bounds.origin.y);
}

// A list anchored at its end, or one that follows it, keeps that end through a viewport change.
- (BOOL)keepsEnd
{
  return _model->bottomAnchored() || [self followsViewportNow];
}

- (BOOL)followsViewportNow
{
  return _followsViewport != nil && _followsViewport();
}

// From the content offset to the kept edge: the end inside the insets for a list that keeps it, else the start.
- (CGFloat)edgeDistanceIn:(CGRect)bounds insets:(UIEdgeInsets)insets
{
  if ([self keepsEnd]) {
    return [self mainLength:bounds.size] - (_config.horizontal ? insets.right : insets.bottom);
  }
  return _config.horizontal ? insets.left : insets.top;
}

- (void)keepEdge:(CGFloat)edge
{
  // A pending offset lands in the next prepareLayout and replaces whatever UIKit did to the offset.
  if (std::isnan(edge) || _pendingOffset) {
    return;
  }
  const CGRect bounds = self.collectionView.bounds;
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const CGFloat lead = [self edgeDistanceIn:bounds insets:insets];
  const float content = _model->contentLength(static_cast<float>([self viewportFor:bounds].length));
  const float length = static_cast<float>([self mainLength:bounds.size]);
  const float start = static_cast<float>(_config.horizontal ? insets.left : insets.top);
  const float end = static_cast<float>(_config.horizontal ? insets.right : insets.bottom);
  const CGFloat low = flume::clampOffset(-INFINITY, content, length, start, end);
  const CGFloat high = flume::clampOffset(INFINITY, content, length, start, end);
  const CGFloat target = std::clamp(edge - lead, low, high);
  CGPoint point = self.collectionView.contentOffset;
  const CGFloat scale = self.collectionView.traitCollection.displayScale;
  if (std::fabs((_config.horizontal ? point.x : point.y) - target) >= (scale > 0 ? 0.5 / scale : 0.5)) {
    if (_config.horizontal) {
      point.x = target;
    } else {
      point.y = target;
    }
    [self moveOffset:point];
  }
  _keptEdge = target + lead;
  _keptEdgeBounds = self.collectionView.bounds;
  _keptEdgeInsets = insets;
  _keptEdgeFromEnd = [self keepsEnd];
}

// UIKit may already have clamped the offset into a shrunk range, which keeps the end, so this restores the end itself.
- (void)keepVisibleEnd:(CGFloat)visibleEnd
{
  if (std::isnan(visibleEnd)) {
    return;
  }
  const CGRect bounds = self.collectionView.bounds;
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const CGFloat offset = _config.horizontal ? bounds.origin.x : bounds.origin.y;
  const CGFloat end = [self mainLength:bounds.size] - (_config.horizontal ? insets.right : insets.bottom);
  const CGFloat shift = [self endKeepingShiftFrom:visibleEnd - offset to:end bounds:bounds];
  if (shift == 0) {
    return;
  }
  CGPoint point = self.collectionView.contentOffset;
  if (_config.horizontal) {
    point.x += shift;
  } else {
    point.y += shift;
  }
  [self moveOffset:point];
}

- (void)moveOffset:(CGPoint)point
{
  const BOOL nested = _keepsOffset;
  _keepsOffset = YES;
  [(FLMCollectionView *)self.collectionView placeRows:^{
    self.collectionView.contentOffset = point;
  }];
  _keepsOffset = nested;
}

// A row's new length moves the offset by the context's adjustment.
- (void)invalidateLayoutWithContext:(UICollectionViewLayoutInvalidationContext *)context
{
  const BOOL nested = _keepsOffset;
  _keepsOffset = YES;
  if (self.collectionView == nil) {
    [super invalidateLayoutWithContext:context];
  } else {
    [(FLMCollectionView *)self.collectionView placeRows:^{
      [super invalidateLayoutWithContext:context];
    }];
  }
  _keepsOffset = nested;
}

- (BOOL)shouldInvalidateLayoutForBoundsChange:(CGRect)newBounds
{
  return !CGSizeEqualToSize(newBounds.size, _bounds) || !_sticky.empty() || self.pinsListHeader;
}

// A scroll with pinned headers moves only them and the one taking a sticky row's place.
- (UICollectionViewLayoutInvalidationContext *)invalidationContextForBoundsChange:(CGRect)newBounds
{
  UICollectionViewLayoutInvalidationContext *context = [super invalidationContextForBoundsChange:newBounds];
  if (!CGSizeEqualToSize(newBounds.size, _bounds)) {
    // FLMCollectionView puts the kept edge back after the resize, once UIKit has moved the offset itself.
    return context;
  }
  NSMutableArray<NSIndexPath *> *paths = [NSMutableArray array];
  if (_pinnedIndex >= 0 && _pinnedIndex < _model->count()) {
    [paths addObject:[NSIndexPath indexPathForItem:_pinnedIndex inSection:0]];
  }
  [self hidePinnedFor:newBounds];
  const FLMViewport viewport = [self viewportFor:newBounds];
  const CGFloat line = [self pinLineIn:newBounds];
  auto after = _model->pinned(_sticky, line, viewport.length);
  if (after && after->index != _pinnedIndex) {
    [paths addObject:[NSIndexPath indexPathForItem:after->index inSection:0]];
  }
  const BOOL listHeaderPins = _model->pinnedListHeader(line, viewport.length).has_value();
  if (_listHeaderPinned || listHeaderPins) {
    [paths addObject:[NSIndexPath indexPathForItem:0 inSection:0]];
  }
  // UIKit can ask for these alone, and never for the rows around them.
  _pinnedIndex = after ? after->index : -1;
  _listHeaderPinned = listHeaderPins;
  if (paths.count > 0) {
    [context invalidateItemsAtIndexPaths:paths];
  }
  return context;
}

- (BOOL)shouldInvalidateLayoutForPreferredLayoutAttributes:(UICollectionViewLayoutAttributes *)preferred
                                    withOriginalAttributes:(UICollectionViewLayoutAttributes *)original
{
  const int index = static_cast<int>(original.indexPath.item);
  // A React row's length comes from its slot. UIKit can ask to self-size it with the cell's old attributes after that.
  const BOOL fitted = [preferred isKindOfClass:FLMLayoutAttributes.class] && ((FLMLayoutAttributes *)preferred).fitted;
  if (!fitted || index < 0 || index >= _model->count()) {
    return NO;
  }
  const CGFloat scale = self.collectionView.traitCollection.displayScale;
  const CGFloat pixel = scale > 0 ? 1 / scale : 1;
  const CGFloat length = [self mainLength:preferred.size];
  // A grid frame is its row's length, so the cell's own length is what a self-size compares with.
  if (std::fabs(length - _model->itemLength(index)) > pixel) {
    return YES;
  }
  _model->confirm(index, static_cast<float>(length), static_cast<float>(pixel));
  return NO;
}

- (void)confirmLength:(CGFloat)length forItem:(NSInteger)index
{
  const CGFloat scale = self.collectionView.traitCollection.displayScale;
  _model->confirm(static_cast<int>(index), static_cast<float>(length), scale > 0 ? static_cast<float>(1 / scale) : 1);
}

- (UICollectionViewLayoutInvalidationContext *)
    invalidationContextForPreferredLayoutAttributes:(UICollectionViewLayoutAttributes *)preferred
                             withOriginalAttributes:(UICollectionViewLayoutAttributes *)original
{
  UICollectionViewLayoutInvalidationContext *context =
      [super invalidationContextForPreferredLayoutAttributes:preferred withOriginalAttributes:original];
  const int index = static_cast<int>(original.indexPath.item);
  const std::optional<flume::VisualEdge> edge = [self edgeHeldFor:index];
  const flume::LengthChange change = [self placeLength:static_cast<float>([self mainLength:preferred.size])
                                                    at:index
                                              viewport:_viewportLength];
  const CGFloat moved = [self offsetMoveAfter:change atItem:index holding:edge];
  const CGFloat grown = change.contentMoved;
  context.contentOffsetAdjustment = _config.horizontal ? CGPointMake(moved, 0) : CGPointMake(0, moved);
  context.contentSizeAdjustment = _config.horizontal ? CGSizeMake(grown, 0) : CGSizeMake(0, grown);
  return context;
}

// Without an animation UIKit leaves the offset to the next layout pass. A list past its new end would start to scroll back there,
// and go on by that distance from wherever it is by then, so it goes to its place first.
- (void)placeAfterBatch
{
  const std::optional<CGFloat> target = std::exchange(_batchTarget, std::nullopt);
  UIScrollView *view = self.collectionView;
  CGPoint offset = view.contentOffset;
  CGFloat &at = _config.horizontal ? offset.x : offset.y;
  const CGFloat end = [self clampedOffset:INFINITY];
  if (!target || at <= end || view.isTracking || view.isDragging || view.isDecelerating) {
    return;
  }
  at = std::min(*target, end);
  [self moveOffset:offset];
}

// A batch keeps the first recorded row that survives it where it was.
- (CGPoint)targetContentOffsetForProposedContentOffset:(CGPoint)proposed
{
  const std::optional<std::pair<int, float>> kept = _updating ? [self keptItem] : std::nullopt;
  if (_updating) {
    _batchTarget = _config.horizontal ? proposed.x : proposed.y;
  }
  if (!kept) {
    return proposed;
  }
  const float length = static_cast<float>([self viewportFor:self.collectionView.bounds].length);
  const auto &[index, edge] = *kept;
  const CGFloat target =
      [self clampedOffset:static_cast<float>(_update->offset) + _model->anchorEdgeOf(index, length) - edge];
  _batchTarget = target;
  _appearShift = target - (_config.horizontal ? proposed.x : proposed.y);
  return _config.horizontal ? CGPointMake(target, proposed.y) : CGPointMake(proposed.x, target);
}

// Rows that come into view because the offset moved start where the old offset showed them.
- (void)prepareForAnimatedBoundsChange:(CGRect)oldBounds
{
  [super prepareForAnimatedBoundsChange:oldBounds];
  _resizes = !CGSizeEqualToSize(oldBounds.size, self.collectionView.bounds.size);
}

- (void)finalizeAnimatedBoundsChange
{
  [super finalizeAnimatedBoundsChange];
  _resizes = NO;
}

- (UICollectionViewLayoutAttributes *)initialLayoutAttributesForAppearingItemAtIndexPath:(NSIndexPath *)indexPath
{
  // Rows that scroll in during an animation, as when the keyboard closes, are there at once. UIKit would fade them in.
  if (!_updating && !_resizes && UIView.inheritedAnimationDuration > 0) {
    return [[self layoutAttributesForItemAtIndexPath:indexPath] copy];
  }
  // UIKit knows the old places of the rows around the viewport only.
  const auto before = _placesBefore.find(static_cast<int>(indexPath.item));
  if (_updating && before != _placesBefore.end()) {
    UICollectionViewLayoutAttributes *attributes = [[self layoutAttributesForItemAtIndexPath:indexPath] copy];
    attributes.frame = before->second;
    return attributes;
  }
  // UIKit would fade the new cell in.
  if ([_reloaded containsIndex:indexPath.item]) {
    return [[self layoutAttributesForItemAtIndexPath:indexPath] copy];
  }
  // The kept offset is a float, so one that did not move can be off by a hair.
  if (std::fabs(_appearShift) < 0.1) {
    return nil;
  }
  UICollectionViewLayoutAttributes *attributes = [[self layoutAttributesForItemAtIndexPath:indexPath] copy];
  CGRect frame = attributes.frame;
  if (_config.horizontal) {
    frame.origin.x -= _appearShift;
  } else {
    frame.origin.y -= _appearShift;
  }
  attributes.frame = frame;
  return attributes;
}

- (void)prepareForCollectionViewUpdates:(NSArray<UICollectionViewUpdateItem *> *)updateItems
{
  [super prepareForCollectionViewUpdates:updateItems];
  _updating = YES;
  _reloaded = [NSMutableIndexSet new];
  for (UICollectionViewUpdateItem *item in updateItems) {
    // A reload of the whole section has no row, and shows its rows without an animation.
    const NSInteger index = item.indexPathBeforeUpdate.item;
    if (item.updateAction == UICollectionUpdateActionReload && index != NSNotFound) {
      [_reloaded addIndex:index];
    }
  }
}

- (void)finalizeCollectionViewUpdates
{
  [super finalizeCollectionViewUpdates];
  _updating = NO;
  _reloaded = nil;
  _placesChanged = NO;
  _placesBefore.clear();
  _update.reset();
  _keptShift += _appearShift;
  _appearShift = 0;
  const std::vector<std::pair<NSInteger, CGFloat>> late = std::move(_lateLengths);
  _lateLengths.clear();
  for (const auto &[index, length] : late) {
    [self setLength:length forItem:index];
  }
}

// With the row in place that the user reads, see readingMove in ListLayout.h. A React row tells no more than its new length.
- (flume::LengthChange)placeLength:(float)length at:(int)index viewport:(float)viewportLength
{
  const double start = [self viewportFor:self.collectionView.bounds].start;
  const BOOL reads = index == _changedCut || (_model->measured(index) && _readsOn != nil && _readsOn());
  std::optional<double> move;
  float grown = 0;  // the end of the row, which is the anchor of a list anchored at its bottom
  if (reads) {
    float row = length;
    const flume::IndexRange items = _model->itemsOfRows(_model->rowOf(index), _model->rowOf(index));
    for (int other = items.first; other <= items.last; other++) {
      row = other == index ? row : std::max(row, _model->itemLength(other));
    }
    move = _model->readingMove(index, row, start, viewportLength);
    grown = _model->bottomAnchored() ? row - [self rowLengthOf:index] : 0;
  }
  if (index == _changedCut) {
    _changedCut = -1;
  }
  flume::LengthChange change =
      _model->setLength(index, length, move ? index : _model->anchorFor(index, start, viewportLength), viewportLength);
  if (move) {
    change.anchorMoved += *move - grown;
  }
  return change;
}

// The edge that a row's new length leaves the list on, asked before it. A masonry list at its end stays there while a row gets
// its first length, since that moves one column and not the end with it.
- (std::optional<flume::VisualEdge>)edgeHeldFor:(int)index
{
  if (const auto edge = _edgeToHold != nil ? _edgeToHold() : std::nullopt) {
    return edge;
  }
  UIScrollView *view = self.collectionView;
  if (!_config.masonry || _model->measured(index) || view.isTracking || view.isDragging || view.isDecelerating) {
    return std::nullopt;
  }
  const CGFloat top = [self clampedOffset:-INFINITY];
  const CGFloat bottom = [self clampedOffset:INFINITY];
  const CGFloat end = _config.inverted ? top : bottom;
  // Content that fits rests at both edges.
  if (bottom - top < 1 || std::fabs(end - view.contentOffset.y) > 0.5) {
    return std::nullopt;
  }
  return _config.inverted ? flume::VisualEdge::Top : flume::VisualEdge::Bottom;
}

// The anchor's move, or the move onto the new content end while the list follows it, as LegendList pins it.
- (CGFloat)offsetMoveAfter:(const flume::LengthChange &)change atItem:(int)index holding:(std::optional<flume::VisualEdge>)edge
{
  if (edge) {
    const CGPoint offset = self.collectionView.contentOffset;
    return [self clampedOffset:*edge == flume::VisualEdge::Top ? -INFINITY : INFINITY] - (_config.horizontal ? offset.x : offset.y);
  }
  if (_followsLengthAt == nil || !_followsLengthAt(index)) {
    _keptShift += change.anchorMoved;
    return change.anchorMoved;
  }
  const CGRect bounds = self.collectionView.bounds;
  const UIEdgeInsets insets = self.collectionView.adjustedContentInset;
  const float content = _model->contentLength(static_cast<float>([self viewportFor:bounds].length));
  const float length = static_cast<float>([self mainLength:bounds.size]);
  const float start = static_cast<float>(_config.horizontal ? insets.left : insets.top);
  const float end = static_cast<float>(_config.horizontal ? insets.right : insets.bottom);
  const float offset = static_cast<float>(_config.horizontal ? bounds.origin.x : bounds.origin.y);
  const float target = flume::offsetAfterLengthChange(true, offset, change.anchorMoved,
                                                      flume::clampOffset(-INFINITY, content, length, start, end),
                                                      flume::clampOffset(INFINITY, content, length, start, end));
  return target - offset;
}

#pragma mark - React rows

// UIKit drops an offset adjustment inside performBatchUpdates, so a length that arrives then waits for its end.
- (void)setLength:(CGFloat)length forItem:(NSInteger)index
{
  const int item = static_cast<int>(index);
  if (item < 0 || item >= _model->count() || length < 0) {
    return;
  }
  if (_updating) {
    _lateLengths.emplace_back(index, length);
    return;
  }
  const CGFloat scale = self.collectionView.traitCollection.displayScale;
  const CGFloat pixel = scale > 0 ? 1 / scale : 1;
  if (_model->measured(item) && std::fabs(length - _model->itemLength(item)) <= pixel) {
    _model->confirm(item, static_cast<float>(length), static_cast<float>(pixel));
    return;
  }
  // React rows report between a resize and its layout pass, when _viewportLength is still the old one.
  const FLMViewport viewport = [self viewportFor:self.collectionView.bounds];
  const float viewportLength = static_cast<float>(viewport.length);
  const std::optional<flume::VisualEdge> edge = [self edgeHeldFor:item];
  const flume::LengthChange change = [self placeLength:static_cast<float>(length) at:item viewport:viewportLength];
  UICollectionViewLayoutInvalidationContext *context = [UICollectionViewLayoutInvalidationContext new];
  const CGFloat moved = [self offsetMoveAfter:change atItem:item holding:edge];
  const CGFloat grown = change.contentMoved;
  context.contentOffsetAdjustment = _config.horizontal ? CGPointMake(moved, 0) : CGPointMake(0, moved);
  context.contentSizeAdjustment = _config.horizontal ? CGSizeMake(grown, 0) : CGSizeMake(0, grown);
  [self invalidateLayoutWithContext:context];
}

@end
