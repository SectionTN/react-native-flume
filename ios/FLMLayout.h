#import <UIKit/UIKit.h>

#include <vector>

#include "adapter/ContentAnchor.h"
#include "core/HiddenHeader.h"
#include "core/LockedLayout.h"
#include "adapter/ScrollSnap.h"
#include "adapter/ScrollTargets.h"
#include "adapter/Viewability.h"

struct FLMViewport {
  CGFloat start;  // along the scroll axis, in content coordinates
  CGFloat length;
};

struct FLMPendingOffset {
  enum class Kind { Landing, Edge, Anchor, Offset } kind;
  int index = 0;           // Landing and Anchor
  float viewPosition = 0;  // Landing
  flume::VisualEdge edge = flume::VisualEdge::Top;  // Edge
  float anchorDelta = 0;  // Anchor: the anchor edge's distance from the viewport start, or its end with fromEnd
  bool fromEnd = false;  // Anchor: a list anchored at its end keeps that end when the viewport resizes
  float viewOffset = 0;  // Landing: points, subtracted as FlatList does
  double contentOffset = 0;  // Offset: points from the content start, as onScroll reports it
  bool opens = false;  // the list opens here, so the rows no one has seen take the mean of the ones it shows
};

// The pinned headers an item lands under: none, the list's own, or the sticky row above the item too.
typedef NS_ENUM(NSInteger, FLMUnder) {
  FLMUnderNone,
  FLMUnderListHeader,
  FLMUnderEveryHeader,
};

// The collection view layout over the shared ListLayout model: estimates, self-sizing with offset compensation, sticky headers.
@interface FLMLayout : UICollectionViewLayout

- (FLMViewport)viewportFor:(CGRect)bounds;  // the part of the bounds inside the adjusted content insets

@property (nonatomic, strong, nullable) UIColor *separatorColor;  // nil keeps the gap and draws nothing
// contentContainerStyle's backgroundColor: the rows and their padding, scrolled with them. nil for none.
@property (nonatomic, strong, nullable) UIColor *contentBackgroundColor;

- (std::vector<flume::ItemSpan>)spansIn:(FLMViewport)viewport;  // the items in it, from its start, unpinned
- (std::vector<int>)itemsFrom:(CGFloat)start to:(CGFloat)end;  // along the scroll axis, in content coordinates
- (void)tellSeen;  // what the frame that ends here shows
- (void)measureAhead:(const std::vector<int> &)items;  // the worklet rows among the ones below, out of view
- (std::vector<int>)itemsAheadOf:(int)index most:(int)most;  // to measure before it shows at the top of a masonry list, the nearest first
- (BOOL)measuredWithin:(CGFloat)length;  // no row in the content's first length is an estimate
- (CGFloat)emptyMinLength;  // the viewport the padding, the header and the footer leave
- (CGFloat)growMinLength;  // a growing footer's share of the viewport, 0 without one
@property (nonatomic, readonly) int pinnedIndex;  // the sticky row pinned by the last layout pass, -1 for none
- (int)pinnedIndexAt:(CGFloat)viewportStart;  // the sticky row pinned with the viewport there, -1 for none
@property (nonatomic) BOOL keepsPinned;  // while an input in a pinned header has the focus, they stay
@property (nonatomic) CGFloat pinOffset;  // how far from the list's start headers pin
@property (nonatomic) BOOL hidesPinnedOnScroll;  // pinned headers leave as the user scrolls down and come back on the way up
@property (nonatomic, readonly) BOOL masonry;  // with more than one column
@property (nonatomic, readonly) BOOL pinsListHeader;  // the list's header is there and pins
@property (nonatomic, readonly) CGFloat pinnedListHeaderLength;  // 0 while it moves with the rows
// Breaks are the data rows with no line after them.
- (void)configure:(const flume::ListLayoutConfig &)config
            spans:(flume::LaneSpans)spans
           sticky:(std::vector<int>)sticky
           breaks:(std::vector<int>)breaks;
- (void)resetWithCount:(NSInteger)count typeOf:(flume::ListLayout::TypeOf)typeOf;
// The spans and the sticky positions are the new data's, computed for its count.
- (std::vector<int>)applyOps:(const flume::ListOps &)ops
                       count:(NSInteger)count
                      typeOf:(flume::ListLayout::TypeOf)typeOf
                       spans:(flume::LaneSpans)spans
                      sticky:(std::vector<int>)sticky
                      breaks:(std::vector<int>)breaks;
// After prepareForOps, for an animated batch: measures the changed rows it can show, at its spans. Where a batch that only changes
// rows would move the offset, the rows and the offset move together first, as UIKit drops a row at once that leaves with the offset.
- (void)measureChangedRowsWithSpans:(const flume::LaneSpans &)spans;
- (BOOL)measuredChangedRow:(int)next;  // by its position in the new data
@property (nonatomic, readonly) BOOL leads;  // the rows and the offset are ahead of that batch, in a pass that nobody is told about
- (void)invalidateLengths;  // for a new size, which can change every row
- (void)keepRows;  // when the data changed and none of them moved
- (void)measureAgain;  // for rows that come back as they were
- (void)scrollBegan;  // by the user
- (void)scrollEnded;
- (void)moveOffset:(CGPoint)point;  // the list's own move, which keeps the card it rests on
- (void)catchUp;  // rows not measured since then change by as much as the ones that were, with the row in view kept in place
- (CGFloat)bindCrossLengthForItem:(NSInteger)index;
- (CGFloat)contentLength;  // without the space a short list is stretched by
- (CGFloat)contentBox;  // FlatList's content container on the scroll axis, at the current viewport
- (CGFloat)distanceToVisualBottom;  // in points, 0 at the end and for content shorter than the viewport
// Back inside the content, for a list at rest.
- (void)keepBeforeEnd;
- (CGFloat)gridCellWidth;  // a column of a vertical grid, -1 for any other list

// The lengths the app gave the data rows. A reset or an apply takes them with their rows, takeKnownLengths when only they changed.
@property (nonatomic) std::vector<float> knownLengths;
// The version of the data the next change of the rows brings.
@property (nonatomic) uint64_t dataVersion;
- (void)takeKnownLengths;
- (flume::SharedLayout)places;  // for JS to ask, with what the list shows of it
- (void)showWindow;  // after each layout pass, and when the insets change without one
@property (nonatomic, copy, nullable) CGFloat (^measureItem)(NSInteger index);  // a worklet row's length, negative for a React row
// The edge an opening or a jump rests on until its React rows render, whose lengths then never move the list off it.
@property (nonatomic, copy, nullable) std::optional<flume::VisualEdge> (^edgeToHold)();
// Whether a row can take a new length for the user to read: not while the list scrolls to its start, where rows load late.
@property (nonatomic, copy, nullable) BOOL (^readsOn)(void);
// Whether the list follows its end when this row's length changes, so the offset lands on the new content end.
@property (nonatomic, copy, nullable) BOOL (^followsLengthAt)(NSInteger index);
// Whether the list follows its end through a viewport change, so a resize, an inset or a reshape keeps that end.
@property (nonatomic, copy, nullable) BOOL (^followsViewport)(void);
// The clamped content offset that lands the item per viewPosition, after measuring the rows the landing shows.
- (CGFloat)targetOffsetForIndex:(NSInteger)index
                    viewPosition:(CGFloat)viewPosition
                      viewOffset:(CGFloat)viewOffset
                           under:(FLMUnder)under;
// The sticky row that covers the top of the list with this item in view, -1 for none.
- (int)headerOverIndex:(NSInteger)index;
// The content offset of a visual edge, after measuring the rows it shows; the content end includes the padding.
- (CGFloat)offsetForVisualEdge:(flume::VisualEdge)edge;
// The same for a jump, which measures all of a masonry list before the place it goes to.
- (CGFloat)targetOffsetForVisualEdge:(flume::VisualEdge)edge;
- (CGFloat)targetOffsetForContentOffset:(CGFloat)offset overflow:(BOOL)overflow;
- (CGFloat)offsetForContentOffset:(CGFloat)offset overflow:(BOOL)overflow;  // from the content start, as scrollToOffset takes it
// Where a release rests with the snap props, in the insets the list rests in. None leaves it to its momentum.
- (std::optional<flume::SnapTarget>)snapFor:(const flume::SnapConfig &)config
                                  release:(const flume::SnapRelease &)release
                                   insets:(UIEdgeInsets)insets;
- (CGFloat)snapOffsetOf:(int)index align:(flume::SnapAlign)align insets:(UIEdgeInsets)insets;
// The point the list rests on now, and the offset that shows it with the rows, the size and the props of now.
- (std::optional<flume::SnapPoint>)snapPointFor:(const flume::SnapConfig &)config insets:(UIEdgeInsets)insets;
- (std::optional<double>)offsetOfSnapPoint:(const flume::SnapPoint &)point
                                    config:(const flume::SnapConfig &)config
                                    insets:(UIEdgeInsets)insets;
- (BOOL)pagesAsScrollView:(const flume::SnapConfig &)config insets:(UIEdgeInsets)insets;  // UIScrollView's own pager would turn the same pages
// Measures the rows between the viewport and the item's landing, capped at the rows nearest the landing.
- (void)measureGlideToIndex:(NSInteger)index
               viewPosition:(CGFloat)viewPosition
                 viewOffset:(CGFloat)viewOffset
                      under:(FLMUnder)under;
// The items a jump shows: its landing, and for a glide the rows from the viewport at glideStart, NAN for none.
- (flume::IndexRange)jumpItemsToIndex:(NSInteger)index
                         viewPosition:(CGFloat)viewPosition
                           viewOffset:(CGFloat)viewOffset
                                under:(FLMUnder)under
                           glideStart:(CGFloat)glideStart;
// Applied at the end of the next prepareLayout with rows and a size, so the rows at the wrong end never bind.
- (void)scheduleOffset:(const FLMPendingOffset &)pending;
// The viewport edge the list keeps across a resize, in content coordinates: the end when it is anchored there, else the start.
- (CGFloat)keptEdge;
// After a resize, puts that edge back in one write, since UIKit moves the offset inside the resize on its own.
- (void)keepEdge:(CGFloat)edge;
// A list anchored at its end keeps the viewport's end where it was when the end inset moves, as a keyboard inset does.
- (void)keepVisibleEnd:(CGFloat)visibleEnd;
@property (nonatomic, readonly) BOOL hasPendingOffset;
@property (nonatomic, readonly) BOOL keepsOffset;  // while the layout itself moves the offset, to keep a row or an edge in place
@property (nonatomic, readonly) CGFloat keptShift;  // the offset moves that kept content in place, summed

@property (nonatomic) flume::AnchorConfig anchorConfig;
// The rows on screen and one viewport around them, before their cells bind again in place.
- (void)measureShownRows;
// Before performBatchUpdates, at list positions: records the rows in view and decides what the batch keeps.
- (flume::AnchorDecision)prepareForOps:(const flume::ListOps &)ops
                                 count:(NSInteger)count
                                 spans:(const flume::LaneSpans &)spans
                                 edges:(flume::EdgeInserts)edges;
- (void)placeAfterBatch;  // right after one without an animation, before the next layout pass

// A React row's length from its slot: the anchor's move becomes the offset adjustment, or it waits for the batch.
- (void)setLength:(CGFloat)length forItem:(NSInteger)index;

// A bound cell as long as its estimate, which counts as measured from then on.
- (void)confirmLength:(CGFloat)length forItem:(NSInteger)index;
@property (nonatomic, readonly) BOOL updating;  // between prepareForCollectionViewUpdates: and finalizeCollectionViewUpdates
@property (nonatomic) BOOL reloadPending;  // set with each reloadData, cleared when UIKit lays the reload out

@end
