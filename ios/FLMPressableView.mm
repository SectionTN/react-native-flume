#import "FLMPressableView.h"

#import "FLMPartBox.h"
#import "FLMTextView.h"

@implementation FLMPressableView {
  CGFloat _restingAlpha;
  BOOL _pressed;
  __weak UITouch *_touch;  // the first finger on it
  CGPoint _finger;
  BOOL _held;  // after its long press, until the finger lets go
  UILongPressGestureRecognizer *_longPress;
}

@synthesize touchedView = _touchedView;

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _pressedOpacity = 0.7;
    _restingAlpha = 1;
    _longPress = [[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(longPressed:)];
    _longPress.minimumPressDuration = 0.5;
    _longPress.delegate = self;
    [self addGestureRecognizer:_longPress];
    self.isAccessibilityElement = YES;
    self.accessibilityTraits = UIAccessibilityTraitButton;
  }
  return self;
}

// A button or a link inside it has its own long press, or none.
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)recognizer shouldReceiveTouch:(UITouch *)touch
{
  for (UIView *view = touch.view; view != nil && view != self; view = view.superview) {
    if (FLMTakesPress(view)) {
      return NO;
    }
  }
  return !FLMTouchesPart(touch);
}

- (void)setTakesLong:(BOOL)takesLong
{
  _longPress.enabled = takesLong;
}

- (BOOL)takesLong
{
  return _longPress.enabled;
}

- (BOOL)gestureRecognizerShouldBegin:(UIGestureRecognizer *)recognizer
{
  return _takesLongPress != nil && _takesLongPress();
}

- (BOOL)takesTouchAt:(CGPoint)point
{
  const UIEdgeInsets past = UIEdgeInsetsMake(-_hitSlop.top, -_hitSlop.left, -_hitSlop.bottom, -_hitSlop.right);
  return CGRectContainsPoint(UIEdgeInsetsInsetRect(self.bounds, past), point);
}

// A view style sets the resting alpha; the press dims from it and restores it.
- (void)setAlpha:(CGFloat)alpha
{
  if (!_pressed) {
    _restingAlpha = alpha;
  }
  [super setAlpha:alpha];
}

- (void)dim:(BOOL)pressed
{
  if (pressed != _pressed) {
    [self tell:pressed ? FLMPressKindIn : FLMPressKindOut];
  }
  if (pressed) {
    [super setAlpha:_restingAlpha * _pressedOpacity];
    _pressed = YES;
  } else {
    _pressed = NO;
    [super setAlpha:_restingAlpha];
  }
}

- (void)tell:(FLMPressKind)kind
{
  if (_onPress != nil) {
    _onPress(_pressId, kind, self, _finger);
  }
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (FLMIsDown(_touch)) {
    return;
  }
  _touch = touches.anyObject;
  _touchedView = -1;
  _finger = [_touch locationInView:self];
  [self dim:YES];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![touches containsObject:_touch]) {
    return;
  }
  _finger = [_touch locationInView:self];
  [self dim:[self takesTouchAt:_finger]];
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![touches containsObject:_touch]) {
    return;
  }
  _finger = [_touch locationInView:self];
  _touch = nil;
  // The press before its Out, as on Android.
  if ([self takesTouchAt:_finger]) {
    [self tell:FLMPressKindPress];
  }
  [self dim:NO];
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (![touches containsObject:_touch]) {
    return;
  }
  _finger = [_touch locationInView:self];
  _touch = nil;
  if (!_held) {
    [self dim:NO];
  }
}

- (void)longPressed:(UILongPressGestureRecognizer *)recognizer
{
  // The recognizer cancels the touch it takes, and follows the finger from there.
  if (recognizer.state == UIGestureRecognizerStateBegan) {
    _held = YES;
    [self tell:FLMPressKindLong];
  } else if (recognizer.state == UIGestureRecognizerStateChanged) {
    _finger = [recognizer locationInView:self];
    [self dim:[self takesTouchAt:_finger]];
  } else if (_held) {
    _held = NO;
    [self dim:NO];
  }
}

@end
