#import "FLMKeyboardInset.h"

#import "FLMKeyboardTaps.h"

#include <algorithm>
#include <cmath>

static __weak UIResponder *FLMFoundResponder;

@implementation UIResponder (FLMFirstResponder)

- (void)flm_takeFirstResponder
{
  FLMFoundResponder = self;
}

@end

namespace {

constexpr CGFloat kRoomUnderInput = 12;

// An action without a target goes to the first responder, in whichever window it is.
UIResponder *_Nullable FLMFirstResponder()
{
  FLMFoundResponder = nil;
  [UIApplication.sharedApplication sendAction:@selector(flm_takeFirstResponder) to:nil from:nil forEvent:nil];
  return FLMFoundResponder;
}

// The line with the cursor of a text view, which can be taller than the space above the keyboard, else the whole field.
CGRect FLMTypedRect(UIView *input)
{
  if ([input isKindOfClass:UITextView.class]) {
    UITextView *text = (UITextView *)input;
    UITextRange *range = text.selectedTextRange;
    const CGRect caret = range != nil ? [text caretRectForPosition:range.end] : CGRectNull;
    if (!CGRectIsNull(caret) && !CGRectIsInfinite(caret)) {
      return [text convertRect:caret toView:nil];
    }
  }
  return [input convertRect:input.bounds toView:nil];
}

} // namespace

UIView *FLMFirstResponderIn(UIView *view)
{
  UIResponder *found = FLMFirstResponder();
  return [found isKindOfClass:UIView.class] && [(UIView *)found isDescendantOfView:view] ? (UIView *)found : nil;
}

@implementation FLMKeyboardInset {
  __weak UIScrollView *_scrollView;
}

- (instancetype)initWithScrollView:(UIScrollView *)scrollView
{
  if (self = [super init]) {
    _scrollView = scrollView;
    [NSNotificationCenter.defaultCenter addObserver:self
                                           selector:@selector(keyboardWillChangeFrame:)
                                               name:UIKeyboardWillChangeFrameNotification
                                             object:nil];
  }
  return self;
}

- (void)keyboardWillChangeFrame:(NSNotification *)notification
{
  UIWindow *window = _scrollView.window;
  if (!_enabled || window == nil) {
    return;
  }
  NSDictionary *info = notification.userInfo;
  const CGRect keyboard = FLMKeyboardFrameIn(window, [info[UIKeyboardFrameEndUserInfoKey] CGRectValue]);
  // The keyboard's own curve has no public constant, but its number shifts into an option as the others do.
  const UIViewAnimationOptions curve = [info[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue] << 16;
  [UIView animateWithDuration:[info[UIKeyboardAnimationDurationUserInfoKey] doubleValue]
                        delay:0
                      options:curve | UIViewAnimationOptionBeginFromCurrentState | UIViewAnimationOptionAllowUserInteraction
                   animations:^{
                     [self makeRoomFor:keyboard keyboardMoves:YES from:NAN];
                   }
                   completion:nil];
}

- (void)update
{
  [self updateAfterLayoutFrom:NAN];
}

- (void)updateAfterLayoutFrom:(CGFloat)offset
{
  UIWindow *window = _scrollView.window;
  const BOOL applies = _enabled && window != nil;
  if (applies || _added != 0) {
    [self makeRoomFor:applies ? FLMKeyboardFrameIn(window, FLMLastKeyboardFrame()) : CGRectNull
        keyboardMoves:NO
                 from:offset];
  }
}

// The keyboard in the window's coordinates, null while it is down.
- (void)makeRoomFor:(CGRect)keyboard keyboardMoves:(BOOL)keyboardMoves from:(CGFloat)offsetBefore
{
  UIScrollView *view = _scrollView;
  const CGRect frame = [view.superview convertRect:view.frame toView:nil];
  // An undocked keyboard floats over the rows and leaves the end of the list free.
  const BOOL docked = !CGRectIsNull(keyboard) && CGRectGetMaxY(keyboard) >= CGRectGetMaxY(view.window.bounds) - 1;
  const CGFloat covered = docked ? std::max<CGFloat>(0, CGRectGetMaxY(frame) - CGRectGetMinY(keyboard)) : 0;
  UIEdgeInsets inset = view.contentInset;
  // The home indicator's share is part of what the keyboard covers.
  const CGFloat system = view.adjustedContentInset.bottom - inset.bottom;
  const CGFloat added = covered > 0 ? std::max<CGFloat>(0, covered - system - _ownBottom) : 0;
  UIEdgeInsets indicator = view.verticalScrollIndicatorInsets;
  const CGFloat indicatorBottom = std::max(_ownIndicatorBottom, added > 0 ? covered - system : 0);
  if (indicator.bottom != indicatorBottom) {
    indicator.bottom = indicatorBottom;
    view.verticalScrollIndicatorInsets = indicator;
  }
  const CGFloat grown = added - _added;
  if (grown == 0 && !keyboardMoves) {
    return;
  }
  UIResponder *typing = FLMFirstResponder();
  UIView *input = [typing isKindOfClass:UIView.class] && [(UIView *)typing isDescendantOfView:view] ? (UIView *)typing : nil;
  const CGFloat typedAt = input != nil ? CGRectGetMinY(FLMTypedRect(input)) : 0;
  const CGFloat offset = view.contentOffset.y;
  if (grown != 0) {
    _added = added;
    inset.bottom += grown;
    view.contentInset = inset;
    // Inside the keyboard's animation, so a list that rests at its end moves with the keyboard.
    [view layoutIfNeeded];
    // UIKit pulled the rows back into the new size's range before the inset made it longer.
    if (!std::isnan(offsetBefore)) {
      [self moveBy:offsetBefore - view.contentOffset.y];
    }
  }
  if (input != nil && covered > 0) {
    [self showInput:input above:CGRectGetMinY(keyboard) top:std::min(CGRectGetMinY(frame), typedAt)];
  } else if (input == nil && typing.inputAccessoryView != nil) {
    // The rows move with an input that sits on the keyboard, unless the list moved them.
    [self moveBy:grown - (view.contentOffset.y - offset)];
  }
}

// Up over the keyboard, or back down when a list that keeps its end moved the line out at the top.
- (void)showInput:(UIView *)input above:(CGFloat)bottom top:(CGFloat)top
{
  const CGRect typed = FLMTypedRect(input);
  const CGFloat over = std::min(CGRectGetMaxY(typed) + kRoomUnderInput - bottom, CGRectGetMinY(typed) - top);
  if (over > 0 || CGRectGetMinY(typed) < top) {
    [self moveBy:over > 0 ? over : CGRectGetMinY(typed) - top];
  }
}

- (void)moveBy:(CGFloat)distance
{
  UIScrollView *view = _scrollView;
  const UIEdgeInsets inset = view.adjustedContentInset;
  const CGFloat start = -inset.top;
  const CGFloat end = std::max(start, view.contentSize.height + inset.bottom - view.bounds.size.height);
  CGPoint offset = view.contentOffset;
  const CGFloat target = std::clamp(offset.y + distance, start, end);
  // Never away from where it should go, for an offset past the ends already.
  offset.y = distance > 0 ? std::max(offset.y, target) : std::min(offset.y, target);
  if (offset.y != view.contentOffset.y) {
    view.contentOffset = offset;
  }
}

@end
