#import "FLMCollectionView.h"

#import "FLMLayout.h"

@implementation FLMCollectionView {
  BOOL _resizing;
  BOOL _inLayout;
}

- (void)setFrame:(CGRect)frame
{
  [self resizeTo:frame.size applying:^{
    [super setFrame:frame];
  }];
}

- (void)setBounds:(CGRect)bounds
{
  if (CGSizeEqualToSize(bounds.size, self.bounds.size)) {
    [super setBounds:bounds];
    return;
  }
  [self resizeTo:bounds.size applying:^{
    [super setBounds:bounds];
  }];
}

// UIKit moves the offset inside a resize, so the list puts its kept edge back once, after UIKit is done.
- (void)resizeTo:(CGSize)size applying:(void (^)(void))apply
{
  if (_resizing || CGSizeEqualToSize(size, self.bounds.size)) {
    apply();
    return;
  }
  FLMLayout *layout = (FLMLayout *)self.collectionViewLayout;
  const CGFloat edge = layout != nil ? [layout keptEdge] : NAN;
  _resizing = YES;
  apply();
  _resizing = NO;
  [layout keepEdge:edge];
}

- (void)placeRows:(void (NS_NOESCAPE ^)(void))place
{
  if (UIView.inheritedAnimationDuration > 0 && _keepsStill != nil && _keepsStill()) {
    [UIView performWithoutAnimation:place];
  } else {
    place();
  }
}

- (BOOL)layingOut
{
  return _inLayout || _resizing || ((FLMLayout *)self.collectionViewLayout).keepsOffset;
}

- (void)layoutSubviews
{
  const BOOL nested = _inLayout;
  _inLayout = YES;
  [self placeRows:^{
    [super layoutSubviews];
  }];
  _inLayout = nested;
  if (_didLayout != nil) {
    _didLayout();
  }
}

// The hit test runs before a touch stops a glide or a deceleration, so the list's motion still shows here.
- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event
{
  UIView *hit = [super hitTest:point withEvent:event];
  if (_touchDown != nil && event != nil && event.type == UIEventTypeTouches && [self pointInside:point withEvent:event]) {
    _touchDown(hit);
  }
  return hit;
}

@end
