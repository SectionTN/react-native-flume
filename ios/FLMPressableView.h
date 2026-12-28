#import "FLMBoxView.h"
#import "FLMPressKind.h"

// A pressable cell view: dims while touched, a long press included, presses on a lift inside, long presses at 500 ms.
@interface FLMPressableView : FLMBoxView <UIGestureRecognizerDelegate>

@property (nonatomic, copy) NSString *pressId;
@property (nonatomic) CGFloat pressedOpacity;
@property (nonatomic) UIEdgeInsets hitSlop;  // how far past its box it takes a touch
@property (nonatomic) BOOL takesLong;  // without it, a finger that stays down still gives a press when it lets go

- (BOOL)takesTouchAt:(CGPoint)point;  // in its own space, with its hitSlop

@property (nonatomic, copy) void (^onPress)(NSString *pressId, FLMPressKind kind);
// Whether anybody listens to a long press. If not, a finger that stays down still gives a press when it lets go.
@property (nonatomic, copy) BOOL (^takesLongPress)(void);

@end
