#import "FLMPressableView.h"

@implementation FLMPressableView {
  CGFloat _restingAlpha;
  BOOL _pressed;
  FLMPressTouch *_press;
}

@synthesize touchedView = _touchedView;

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _pressedOpacity = 0.7;
    _restingAlpha = 1;
    _press = [[FLMPressTouch alloc] initWithView:self];
    self.isAccessibilityElement = YES;
    self.accessibilityTraits = UIAccessibilityTraitButton;
  }
  return self;
}

- (void)setPressId:(NSString *)pressId
{
  // The finger is on what it was before.
  if (![pressId isEqualToString:_pressId]) {
    [self endPress];
  }
  _pressId = [pressId copy];
}

- (BOOL)takesTouchAt:(CGPoint)point
{
  const UIEdgeInsets past = UIEdgeInsetsMake(-_hitSlop.top, -_hitSlop.left, -_hitSlop.bottom, -_hitSlop.right);
  return CGRectContainsPoint(UIEdgeInsetsInsetRect(self.bounds, past), point);
}

- (BOOL)holds:(CGPoint)finger
{
  return FLMHolds(self.bounds, _hitSlop, _rules, finger);
}

- (FLMPressPlace)placeOf:(CGPoint)finger
{
  return _placeOfTouch != nil ? _placeOfTouch(_pressId, self, finger) : FLMPressPlace{};
}

- (BOOL)takesLongNow
{
  return _takesLong && _takesLongPress != nil && _takesLongPress();
}

- (void)endPress
{
  [_press drop];
}

// A view style sets the resting alpha. The press dims from it and restores it.
- (void)setAlpha:(CGFloat)alpha
{
  if (!_pressed) {
    _restingAlpha = alpha;
  }
  [super setAlpha:alpha];
}

- (void)told:(FLMPressKind)kind at:(FLMPressPlace)place pressNext:(BOOL)pressNext
{
  if (_onPress != nil) {
    _onPress(_pressId, kind, place, pressNext);
  }
  if (kind == FLMPressKindIn) {
    [super setAlpha:_restingAlpha * _pressedOpacity];
    _pressed = YES;
  } else if (kind == FLMPressKindOut) {
    _pressed = NO;
    [super setAlpha:_restingAlpha];
  }
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_press.isDown) {
    return;
  }
  _touchedView = -1;
  [_press began:touches.anyObject rules:_rules];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [_press moved:touches];
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [_press ended:touches];
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [_press cancelled:touches];
}

@end
