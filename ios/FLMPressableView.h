#import "FLMBoxView.h"
#import "FLMPressKind.h"

// A pressable cell view: dims while touched, presses on a lift inside, long presses at 500 ms.
@interface FLMPressableView : FLMBoxView <UIGestureRecognizerDelegate>

@property (nonatomic, copy) NSString *pressId;
@property (nonatomic) CGFloat pressedOpacity;
@property (nonatomic) UIEdgeInsets hitSlop;  // how far past its box it takes a touch

- (BOOL)takesTouchAt:(CGPoint)point;  // in its own space, with its hitSlop

@property (nonatomic, copy) void (^onPress)(NSString *pressId, FLMPressKind kind);

@end
