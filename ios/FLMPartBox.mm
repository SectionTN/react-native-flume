#import "FLMPartBox.h"

#import "FLMSlotView.h"

BOOL FLMTouchesPart(UITouch *touch)
{
  for (UIView *view = touch.view; view != nil; view = view.superview) {
    if ([view isKindOfClass:FLMPartBox.class]) {
      FLMSlotView *slot = ((FLMPartBox *)view).view;
      return slot != nil && [touch.view isDescendantOfView:slot];
    }
  }
  return NO;
}

@implementation FLMPartBox

@synthesize owner = _owner;
@synthesize slot = _slot;
@synthesize view = _view;

- (UIView *)slotParent
{
  return self;
}

- (nullable UICollectionViewCell *)cell
{
  for (UIView *view = self.superview; view != nil; view = view.superview) {
    if ([view isKindOfClass:UICollectionViewCell.class]) {
      return (UICollectionViewCell *)view;
    }
  }
  return nil;
}

- (void)show:(nullable FLMSlotView *)view
{
  _view = view;
  if (view != nil && view.superview != self) {
    [self addSubview:view];
  }
  for (UIView *child in self.subviews) {
    child.hidden = view != nil && child != view;
  }
}

- (void)didAddSubview:(UIView *)subview
{
  [super didAddSubview:subview];
  subview.hidden = _view != nil && subview != _view;
}

// UIKit hands a touch nobody took to the views around, where it would press the row too.
- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (!FLMTouchesPart(touches.anyObject)) {
    [super touchesBegan:touches withEvent:event];
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (!FLMTouchesPart(touches.anyObject)) {
    [super touchesMoved:touches withEvent:event];
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (!FLMTouchesPart(touches.anyObject)) {
    [super touchesEnded:touches withEvent:event];
  }
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (!FLMTouchesPart(touches.anyObject)) {
    [super touchesCancelled:touches withEvent:event];
  }
}

@end
