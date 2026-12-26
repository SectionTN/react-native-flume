#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

UIView *_Nullable FLMFirstResponderIn(UIView *view);  // the view with the focus inside this one

// automaticallyAdjustKeyboardInsets: the list ends above the keyboard, and the line being typed on stays in view.
@interface FLMKeyboardInset : NSObject

- (instancetype)initWithScrollView:(UIScrollView *)scrollView;

@property (nonatomic) BOOL enabled;
@property (nonatomic) CGFloat ownBottom;  // the contentInset prop's, which counts while it is the larger one
@property (nonatomic) CGFloat ownIndicatorBottom;
@property (nonatomic, readonly) CGFloat added;  // what the keyboard adds to the bottom inset now

- (void)update;  // at once, after a prop changed or the list came to a window
// The same after the list got another place or size, with the offset from before it, or NAN when that one no longer holds.
- (void)updateAfterLayoutFrom:(CGFloat)offset;

@end

NS_ASSUME_NONNULL_END
