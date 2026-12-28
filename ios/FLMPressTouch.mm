#import "FLMPressTouch.h"

#include <algorithm>

static const int kLongPressMs = 500;

static int64_t FLMMs(NSTimeInterval seconds)
{
  return static_cast<int64_t>(seconds * 1000);
}

BOOL FLMHolds(CGRect box, UIEdgeInsets hitSlop, const flume::PressRules &rules, CGPoint finger)
{
  const auto &[top, right, bottom, left] = rules.retention;
  return finger.x > CGRectGetMinX(box) - hitSlop.left - left && finger.x < CGRectGetMaxX(box) + hitSlop.right + right &&
         finger.y > CGRectGetMinY(box) - hitSlop.top - top && finger.y < CGRectGetMaxY(box) + hitSlop.bottom + bottom;
}

@implementation FLMPressTouch {
  __weak UIView<FLMPressing> *_view;
  __weak UITouch *_touch;
  flume::Press _press;
  FLMPressPlace _place;
  BOOL _inside;
}

- (instancetype)initWithView:(UIView<FLMPressing> *)view
{
  if (self = [super init]) {
    _view = view;
  }
  return self;
}

- (BOOL)isDown
{
  return _touch != nil && _touch.phase != UITouchPhaseEnded && _touch.phase != UITouchPhaseCancelled;
}

- (void)began:(UITouch *)touch rules:(const flume::PressRules &)rules
{
  if (self.isDown) {
    return;
  }
  // The one before has its own place.
  [self drop];
  const CGPoint finger = [touch locationInView:_view];
  _touch = touch;
  _inside = YES;
  _place = [_view placeOf:finger];
  [self tell:_press.down(rules, kLongPressMs, finger.x, finger.y, FLMMs(touch.timestamp))];
}

- (BOOL)moved:(NSSet<UITouch *> *)touches
{
  UITouch *touch = _touch;
  if (touch == nil || ![touches containsObject:touch]) {
    return NO;
  }
  const CGPoint finger = [touch locationInView:_view];
  const BOOL inside = [_view holds:finger];
  if (inside != _inside) {
    _inside = inside;
    _place = [_view placeOf:finger];
  }
  [self tell:_press.move(inside, finger.x, finger.y, FLMMs(touch.timestamp))];
  return YES;
}

- (BOOL)ended:(NSSet<UITouch *> *)touches
{
  const int64_t at = [self endOf:touches];
  if (at >= 0) {
    [self tell:_press.up(at, [_view takesLongNow])];
  }
  return at >= 0;
}

- (BOOL)cancelled:(NSSet<UITouch *> *)touches
{
  const int64_t at = [self endOf:touches];
  if (at >= 0) {
    [self tell:_press.cancel(at)];
  }
  return at >= 0;
}

// When the finger let go, -1 for another one.
- (int64_t)endOf:(NSSet<UITouch *> *)touches
{
  UITouch *touch = _touch;
  if (touch == nil || ![touches containsObject:touch]) {
    return -1;
  }
  _touch = nil;
  if (_inside) {
    _place = [_view placeOf:[touch locationInView:_view]];
  }
  return FLMMs(touch.timestamp);
}

- (void)drop
{
  _touch = nil;
  [self tell:_press.drop()];
}

- (void)wake
{
  [self tell:_press.wake(FLMMs(NSProcessInfo.processInfo.systemUptime))];
}

- (void)tell:(const flume::PressSteps &)told
{
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(wake) object:nil];
  if (const int64_t next = _press.wakeAt(); next >= 0) {
    const NSTimeInterval wait = std::max(0.0, next / 1000.0 - NSProcessInfo.processInfo.systemUptime);
    // A list that scrolls runs the loop in a mode of its own.
    [self performSelector:@selector(wake) withObject:nil afterDelay:wait inModes:@[ NSRunLoopCommonModes ]];
  }
  UIView<FLMPressing> *view = _view;
  for (int i = 0; i < told.count; i++) {
    const BOOL pressNext = i + 1 < told.count && told.steps[i + 1] == flume::PressStep::Press;
    switch (told.steps[i]) {
      case flume::PressStep::In:
        [view told:FLMPressKindIn at:_place pressNext:NO];
        break;
      case flume::PressStep::Out:
        [view told:FLMPressKindOut at:_place pressNext:pressNext];
        break;
      case flume::PressStep::Press:
        [view told:FLMPressKindPress at:_place pressNext:NO];
        break;
      case flume::PressStep::Long:
        if ([view takesLongNow]) {
          [view told:FLMPressKindLong at:_place pressNext:NO];
        }
        break;
      case flume::PressStep::None:
        break;
    }
  }
}

@end
