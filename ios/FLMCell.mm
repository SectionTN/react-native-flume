#import "FLMCell.h"

#import "FLMBindStats.h"
#import "FLMCellViews.h"
#import "FLMLayoutAttributes.h"
#import "FLMPressableView.h"
#import "FLMRowParts.h"
#import "FLMSlotView.h"
#import "FLMTextView.h"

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
  BOOL _told;  // that a finger is on the row
  __weak UITouch *_touch;  // the first finger on the row
  std::string _key;  // of the row it shows
  // Of the views in the row that something listens to. A grid stretches the row after its bind, so they wait for that.
  std::map<std::string, CGRect> _frames;
}

@synthesize touchedView = _touchedView;

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _views = std::make_unique<FLMCellViews>(self.contentView);
    __weak FLMCell *weakSelf = self;
    _views->onPress = ^(NSString *pressId, FLMPressKind kind, UIView *pressed, CGPoint at) {
      FLMCell *cell = weakSelf;
      if (cell.onPress != nil) {
        cell.onPress(cell, pressId, kind, pressed, at);
      }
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

- (NSString *)rowPressId
{
  return _views->rowPressId;
}

- (void)setHighlighted:(BOOL)highlighted
{
  const BOOL changes = highlighted != self.highlighted;
  [super setHighlighted:highlighted];
  if (changes && highlighted && !_told) {
    _told = YES;
    [self tellPress:FLMPressKindIn];
  } else if (changes && !highlighted) {
    // UIKit selects the row, which is the press, right after this.
    dispatch_async(dispatch_get_main_queue(), ^{
      [self endPress];
    });
  }
  [self showPress];
}

- (void)follow:(NSSet<UITouch *> *)touches
{
  if ([touches containsObject:_touch]) {
    _finger = [_touch locationInView:self];
  }
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (!FLMIsDown(_touch)) {
    _touch = touches.anyObject;
    _touchedView = -1;
  }
  [self follow:touches];
  [super touchesBegan:touches withEvent:event];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [self follow:touches];
  [super touchesMoved:touches withEvent:event];
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [self follow:touches];
  [super touchesEnded:touches withEvent:event];
  if ([touches containsObject:_touch]) {
    _touch = nil;
  }
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [self follow:touches];
  [super touchesCancelled:touches withEvent:event];
  if ([touches containsObject:_touch]) {
    _touch = nil;
  }
}

- (BOOL)rowTakesLong
{
  return _views->rowTakesLong;
}

- (void)setHeld:(BOOL)held
{
  _held = held;
  [self endPress];
  [self showPress];
}

- (void)endPress
{
  if (_told && !_held && !self.highlighted) {
    _told = NO;
    [self tellPress:FLMPressKindOut];
  }
}

- (void)showPress
{
  const BOOL pressed = self.highlighted || _held;
  self.contentView.alpha = pressed && self.rowPressId != nil ? _views->rowPressedOpacity : 1;
}

- (CGPoint)touch:(CGPoint)at in:(UIView *)pressed of:(NSString *)pressId
{
  // A list that runs from the right mirrors its cells, and their content back.
  if (pressed == self) {
    at = [self convertPoint:at toView:self.contentView];
  }
  // A link in a text counts from the text.
  if (pressId.length == 0 || ![pressed conformsToProtocol:@protocol(FLMTouched)]) {
    return at;
  }
  UIView<FLMTouched> *view = (UIView<FLMTouched> *)pressed;
  const auto found =
      flume::Engine::instance().touchedAt(_storeId, _holderId, pressId.UTF8String, at.x, at.y, view.touchedView);
  if (!found) {
    return at;
  }
  view.touchedView = found->viewId;
  return CGPointMake(found->x, found->y);
}

- (void)tellPress:(FLMPressKind)kind
{
  if (_onPress != nil) {
    _onPress(self, self.rowPressId, kind, self, _finger);
  }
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
  // A button or a link under the finger wins over one that takes the touch by its hitSlop.
  for (UIView *view = hit; view != nil && view != self; view = view.superview) {
    if (FLMTakesPress(view)) {
      return hit;
    }
  }
  return hit == nil ? nil : FLMPressableNear(self.contentView, self, point) ?: hit;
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
  self.held = NO;
  [self releaseParts];
  _views->withoutNativeViews(^{
    [super prepareForReuse];
  });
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
  _key = flume::Engine::instance().keyAt(storeId, static_cast<int>(index));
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
