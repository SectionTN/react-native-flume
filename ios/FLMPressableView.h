#import "FLMBoxView.h"
#import "FLMPressTouch.h"

// A pressable cell view: dims while it is pressed, and tells its presses.
@interface FLMPressableView : FLMBoxView <FLMTouched, FLMPressing>

@property (nonatomic, copy) NSString *pressId;
@property (nonatomic) CGFloat pressedOpacity;
@property (nonatomic) UIEdgeInsets hitSlop;  // how far past its box it takes a touch
@property (nonatomic) BOOL takesLong;  // without it, a finger that stays down still gives a press when it lets go
@property (nonatomic) flume::PressRules rules;

- (BOOL)takesTouchAt:(CGPoint)point;  // in its own space, with its hitSlop

@property (nonatomic, copy) FLMPressBlock onPress;
@property (nonatomic, copy) FLMPlaceBlock placeOfTouch;
// Whether anybody listens to a long press. If not, a finger that stays down still gives a press when it lets go.
@property (nonatomic, copy) BOOL (^takesLongPress)(void);

@end
