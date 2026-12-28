#import <UIKit/UIKit.h>

// In and Out tell when a finger goes down on a pressable and when it lets go or leaves it, for a list that listens.
typedef NS_ENUM(NSInteger, FLMPressKind) {
  FLMPressKindPress,
  FLMPressKindLong,
  FLMPressKindIn,
  FLMPressKindOut,
};

// What happened to a pressable, in which view, and where in it the finger is.
typedef void (^FLMPressBlock)(NSString *pressId, FLMPressKind kind, UIView *pressed, CGPoint at);

// A view that takes presses. A second finger on it is not a press of its own.
@protocol FLMTouched <NSObject>
@property (nonatomic) int touchedView;  // the engine's id of the view in it the finger went down on, -1 until it is looked up
@end

// Whether a finger is still on the screen.
static inline BOOL FLMIsDown(UITouch *touch)
{
  return touch != nil && touch.phase != UITouchPhaseEnded && touch.phase != UITouchPhaseCancelled;
}
