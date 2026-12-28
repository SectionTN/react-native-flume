#import "FLMPressKind.h"

#include "core/Press.h"

// A view whose presses an FLMPressTouch counts.
@protocol FLMPressing <NSObject>
- (BOOL)holds:(CGPoint)finger;  // whether a finger there, in the view, still presses it
- (FLMPressPlace)placeOf:(CGPoint)finger;
- (void)told:(FLMPressKind)kind at:(FLMPressPlace)place pressNext:(BOOL)pressNext;
- (void)endPress;  // the view is gone or another row's
- (BOOL)takesLongNow;  // whether it takes a long press and somebody listens to one, which can change under the finger
@end

// Whether a finger that is down still presses a box with that hitSlop.
BOOL FLMHolds(CGRect box, UIEdgeInsets hitSlop, const flume::PressRules &rules, CGPoint finger);

// Follows the first finger on a view that takes presses. cpp/core/Press.h has the rules.
@interface FLMPressTouch : NSObject

- (instancetype)initWithView:(UIView<FLMPressing> *)view;
@property (nonatomic, readonly) BOOL isDown;
- (void)began:(UITouch *)touch rules:(const flume::PressRules &)rules;
// NO for touches that are not its own.
- (BOOL)moved:(NSSet<UITouch *> *)touches;
- (BOOL)ended:(NSSet<UITouch *> *)touches;
- (BOOL)cancelled:(NSSet<UITouch *> *)touches;
- (void)drop;

@end
