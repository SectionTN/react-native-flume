#import "FLMCell.h"

#import "FLMBindStats.h"
#import "FLMCellViews.h"
#import "FLMLayoutAttributes.h"
#import "FLMPressTouch.h"
#import "FLMPressableView.h"
#import "FLMRowParts.h"
#import "FLMSlotView.h"
#import "FLMTextView.h"

#import <React/RCTSurfaceView.h>

#include <cmath>
#include <map>
#include <memory>
#include <time.h>

#include "bindings/Engine.h"

@implementation FLMCell {
  std::unique_ptr<FLMCellViews> _views;
  std::unique_ptr<flume::CellTree> _tree;
  flume::OpBatch _batch;
  BOOL _bound;
  BOOL _horizontal;
  int _storeId;
  CGFloat _natural;  // the root's own height from the last bind, what the cell reports for self-sizing
  CGFloat _stretched;  // the height the root is laid out at, 0 for its own
  FLMPressTouch *_press;
  BOOL _pressed;  // by a finger
  BOOL _byKey;
  NSHashTable<id<FLMPressing>> *_pressing;  // weak, the views in the row, or the row itself, that a finger was on
  std::string _key;  // of the row it shows
  // Of the views in the row that something listens to. A grid stretches the row after its bind, so they wait for that.
  std::map<std::string, CGRect> _frames;
}

@synthesize touchedView = _touchedView;

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _views = std::make_unique<FLMCellViews>(self.contentView);
    _press = [[FLMPressTouch alloc] initWithView:self];
    _pressing = [NSHashTable weakObjectsHashTable];
    __weak FLMCell *weakSelf = self;
    _views->onPress = ^(NSString *pressId, FLMPressKind kind, FLMPressPlace place, BOOL pressNext) {
      FLMCell *cell = weakSelf;
      if (cell.onPress != nil) {
        cell.onPress(cell, pressId, kind, place, pressNext);
      }
    };
    _views->placeOfTouch = ^(NSString *pressId, UIView *pressed, CGPoint at) {
      FLMCell *cell = weakSelf;
      return cell != nil ? [cell placeOf:at in:pressed of:pressId] : FLMPressPlace{};
    };
    _views->endRowPress = ^{
      [weakSelf endPress];
    };
    _views->onImage = ^(NSString *imageId, FLMImageStage stage, CGSize size, NSString *error) {
      FLMCell *cell = weakSelf;
      if (cell.onImage != nil) {
        cell.onImage(cell->_key, imageId, stage, size, error);
      }
    };
    _views->onLayout = ^(NSString *layoutId, CGRect frame) {
      FLMCell *cell = weakSelf;
      if (cell != nil && cell.onLayout != nil) {
        cell->_frames[std::string(layoutId.UTF8String)] = frame;
        [cell setNeedsLayout];
      }
    };
    _views->onTextLines = ^(NSString *linesId, const std::vector<float> &lines) {
      FLMCell *cell = weakSelf;
      if (cell.onTextLines != nil) {
        cell.onTextLines(cell->_key, linesId, lines);
      }
    };
    _views->takesLongPress = ^BOOL {
      FLMCell *cell = weakSelf;
      return cell.takesLongPress != nil && cell.takesLongPress();
    };
    _tree = std::make_unique<flume::CellTree>(*_views);
  }
  return self;
}

- (void)setNativeSource:(FLMNativeSource *)nativeSource
{
  _nativeSource = nativeSource;
  _views->nativeSource = nativeSource;
}

- (void)setRowParts:(FLMRowParts *)rowParts
{
  _rowParts = rowParts;
  _views->rowParts = rowParts;
}

- (const std::string &)key
{
  return _key;
}

- (NSString *)rowPressId
{
  return _views->rowPressId;
}

// A key presses the row through UIKit, which highlights it for that.
- (void)setHighlighted:(BOOL)highlighted
{
  const BOOL changes = highlighted != self.highlighted;
  [super setHighlighted:highlighted];
  [self showPress];
  if (changes && highlighted) {
    _byKey = YES;
    [self tellByKey:FLMPressKindIn];
  } else if (changes && _byKey) {
    // UIKit selects the row, which is the press, right after this.
    dispatch_async(dispatch_get_main_queue(), ^{
      [self endKey];
    });
  }
}

- (void)endKey
{
  if (_byKey && !self.highlighted) {
    _byKey = NO;
    [self tellByKey:FLMPressKindOut];
  }
}

- (void)tellByKey:(FLMPressKind)kind
{
  if (_onPress != nil) {
    _onPress(self, self.rowPressId, kind, [self placeOf:CGPointMake(CGRectGetMidX(self.bounds), CGRectGetMidY(self.bounds))], NO);
  }
}

- (void)showPress
{
  self.contentView.alpha = (self.highlighted || _pressed) && self.rowPressId != nil ? _views->rowPressedOpacity : 1;
}

// UIKit hears of no finger that presses the row, or it would select it by rules of its own.
- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_press.isDown) {
    return;
  }
  if (_takesPress == nil || !_takesPress(self)) {
    [super touchesBegan:touches withEvent:event];
    return;
  }
  _touchedView = -1;
  [_press began:touches.anyObject rules:_views->rowRules];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![_press moved:touches]) {
    [super touchesMoved:touches withEvent:event];
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![_press ended:touches]) {
    [super touchesEnded:touches withEvent:event];
  }
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![_press cancelled:touches]) {
    [super touchesCancelled:touches withEvent:event];
  }
}

- (BOOL)holds:(CGPoint)finger
{
  return FLMHolds(self.bounds, UIEdgeInsetsZero, _views->rowRules, finger);
}

- (FLMPressPlace)placeOf:(CGPoint)finger
{
  return [self placeOf:finger in:self of:self.rowPressId];
}

- (void)told:(FLMPressKind)kind at:(FLMPressPlace)place pressNext:(BOOL)pressNext
{
  if (_onPress != nil) {
    _onPress(self, self.rowPressId, kind, place, pressNext);
  }
  if (kind == FLMPressKindIn || kind == FLMPressKindOut) {
    _pressed = kind == FLMPressKindIn;
    [self showPress];
  }
}

- (void)press
{
  [self tellByKey:FLMPressKindPress];
}

- (BOOL)takesLongNow
{
  return _views->rowTakesLong && _takesLongPress != nil && _takesLongPress();
}

- (void)endPress
{
  [_press drop];
}

// Before it shows another row, or none.
- (void)endPresses
{
  for (id<FLMPressing> view in _pressing.allObjects) {
    [view endPress];
  }
  [_pressing removeAllObjects];
}

// A point of a pressed view of the row, in the innermost view the finger went down on, and on the page as React Native counts it: from the
// corner of the surface, or of the window in a modal.
- (FLMPressPlace)placeOf:(CGPoint)at in:(UIView *)pressed of:(NSString *)pressId
{
  [_pressing addObject:(id<FLMPressing>)pressed];
  UIView *surface = pressed;
  while (surface != nil && ![surface isKindOfClass:RCTSurfaceView.class]) {
    surface = surface.superview;
  }
  FLMPressPlace place{.page = [pressed convertPoint:at toView:surface], .in = at};
  // A list that runs from the right mirrors its cells, and their content back.
  if (pressed == self) {
    place.in = [self convertPoint:at toView:self.contentView];
  }
  // A link in a text counts from the text.
  if (pressId.length == 0 || ![pressed conformsToProtocol:@protocol(FLMTouched)]) {
    return place;
  }
  UIView<FLMTouched> *view = (UIView<FLMTouched> *)pressed;
  const auto found =
      flume::Engine::instance().touchedAt(_storeId, _holderId, pressId.UTF8String, place.in.x, place.in.y, view.touchedView);
  if (found) {
    view.touchedView = found->viewId;
    place.in = CGPointMake(found->x, found->y);
  }
  return place;
}

- (BOOL)hasParts
{
  return _views->hasParts();
}

- (void)showPartsWithKey:(const std::string &)key index:(int)index
{
  for (FLMPartBox *box in _views->parts()) {
    [_rowParts show:box key:key index:index];
  }
}

- (void)releaseParts
{
  if (!self.hasParts) {
    return;
  }
  for (FLMPartBox *box in _views->parts()) {
    [_rowParts release:box];
  }
}

// The topmost pressable drawn at a point of the cell, or that takes it by its hitSlop. UIKit stops at the edge of a view for
// what is inside it, and only a box that cuts there does here.
static UIView *FLMPressableNear(UIView *view, UIView *cell, CGPoint point)
{
  for (UIView *child in view.subviews.reverseObjectEnumerator) {
    const CGPoint at = [cell convertPoint:point toView:child];
    if (child.hidden || ![child isKindOfClass:FLMBoxView.class] || (child.clipsToBounds && !CGRectContainsPoint(child.bounds, at))) {
      continue;
    }
    UIView *inside = FLMPressableNear(child, cell, point);
    if (inside != nil) {
      return inside;
    }
    if ([child isKindOfClass:FLMPressableView.class] && [(FLMPressableView *)child takesTouchAt:at]) {
      return child;
    }
  }
  return nil;
}

// A control of a part takes touches past the part's box too, by its hitSlop, as in any React Native view.
- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event
{
  if (self.hasParts && !self.hidden && self.userInteractionEnabled && [self pointInside:point withEvent:event]) {
    for (FLMPartBox *box in _views->parts()) {
      const CGPoint at = [self convertPoint:point toView:box];
      UIView *hit = [box pointInside:at withEvent:event] ? nil : [box.view hitTest:[self convertPoint:point toView:box.view] withEvent:event];
      if (hit != nil) {
        return hit;
      }
    }
  }
  UIView *hit = [super hitTest:point withEvent:event];
  if (hit == nil) {
    return nil;
  }
  // The touch is on what takes its press, as a view drawn in that can go away under the finger. React takes the ones on a part.
  const BOOL inPart = FLMInPart(hit);
  // A button or a link under the finger wins over one that takes the touch by its hitSlop.
  for (UIView *view = hit; view != nil && view != self; view = view.superview) {
    if (FLMTakesPress(view)) {
      return inPart ? hit : view;
    }
  }
  UIView *row = !inPart && _takesPress != nil && _takesPress(self) ? self : hit;
  return FLMPressableNear(self.contentView, self, point) ?: row;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  std::map<std::string, CGRect> frames;
  frames.swap(_frames);
  for (const auto &[layoutId, frame] : frames) {
    _onLayout(_key, @(layoutId.c_str()), frame);
  }
}

- (void)prepareForReuse
{
  [self endPresses];
  [self releaseParts];
  _views->withoutNativeViews(^{
    [super prepareForReuse];
  });
  [self endKey];
}

- (void)applyLayoutAttributes:(UICollectionViewLayoutAttributes *)layoutAttributes
{
  [super applyLayoutAttributes:layoutAttributes];
  if (self.onPlace != nil) {
    self.onPlace(self, layoutAttributes.indexPath.item);
  }
  [self stretchTo:layoutAttributes.size.height];
}

// The root view takes its Yoga size, so a grid tile with its own height keeps it inside a longer row.
- (void)placeRoot
{
  ((__bridge UIView *)_views->root()).frame = CGRectMake(0, 0, _tree->rootWidth(), _tree->rootHeight());
}

// A bind lays the root out at its own height again, so it stretches after every bind as well as on a new size.
- (void)stretchTo:(CGFloat)height
{
  if (!_bound || !_stretches) {
    return;
  }
  const CGFloat pixel = 1 / MAX(self.traitCollection.displayScale, 1.0);
  const CGFloat target = height > _natural + pixel / 2 ? height : 0;
  if (std::fabs(target - _stretched) < pixel / 2) {
    return;
  }
  if (!flume::Engine::instance().relayout(_storeId, self.holderId, target > 0 ? static_cast<float>(target) : NAN,
                                          _batch)) {
    return;
  }
  _tree->apply(_batch);
  [self placeRoot];
  if (self.hasParts) {
    for (FLMPartBox *box in _views->parts()) {
      [_rowParts placeChanged:box];
    }
  }
  _stretched = target;
}

- (BOOL)bindStore:(int)storeId index:(NSInteger)index width:(CGFloat)width height:(CGFloat)height horizontal:(BOOL)horizontal
{
  _horizontal = horizontal;
  uint64_t start = FLMBindStats.enabled ? clock_gettime_nsec_np(CLOCK_UPTIME_RAW) : 0;
  if (!flume::Engine::instance().bind(storeId, _holderId, static_cast<int>(index), width, height, _batch)) {
    return NO;
  }
  std::string key = flume::Engine::instance().keyAt(storeId, static_cast<int>(index));
  if (_bound && key != _key) {
    [self endPresses];
  }
  _key = std::move(key);
  _boundIndex = static_cast<int>(index);
  _frames.clear();
  _tree->apply(_batch);
  [self placeRoot];
  if (_batch.timed) {
    [FLMBindStats record:static_cast<int64_t>(clock_gettime_nsec_np(CLOCK_UPTIME_RAW) - start) stats:_batch.stats];
  }
  _bound = YES;
  _storeId = storeId;
  _natural = _tree->rootHeight();
  _stretched = 0;
  [self stretchTo:self.bounds.size.height];
  return YES;
}

// Its own, not the row length a grid stretches it to.
- (CGFloat)length
{
  return _horizontal ? _tree->rootWidth() : _natural;
}

- (UICollectionViewLayoutAttributes *)preferredLayoutAttributesFittingAttributes:
    (UICollectionViewLayoutAttributes *)layoutAttributes
{
  if (!_bound) {
    return layoutAttributes;
  }
  UICollectionViewLayoutAttributes *attributes = [layoutAttributes copy];
  if ([attributes isKindOfClass:FLMLayoutAttributes.class]) {
    ((FLMLayoutAttributes *)attributes).fitted = YES;
  }
  CGSize size = attributes.size;
  if (_horizontal) {
    size.width = self.length;
  } else {
    size.height = self.length;
  }
  attributes.size = size;
  return attributes;
}

@end
