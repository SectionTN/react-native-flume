#import <UIKit/UIKit.h>

// In and Out tell when a finger goes down on a pressable and when it lets go or leaves it, for a list that listens.
typedef NS_ENUM(NSInteger, FLMPressKind) {
  FLMPressKindPress,
  FLMPressKindLong,
  FLMPressKindIn,
  FLMPressKindOut,
};

// Where a press is, on the page and in the view React Native counts it from.
typedef struct {
  CGPoint page;
  CGPoint in;
} FLMPressPlace;

// What happened to a pressable. pressNext is on an Out whose press comes right after it.
typedef void (^FLMPressBlock)(NSString *pressId, FLMPressKind kind, FLMPressPlace place, BOOL pressNext);
typedef FLMPressPlace (^FLMPlaceBlock)(NSString *pressId, UIView *pressed, CGPoint at);

// A view that takes presses. A second finger on it is not a press of its own.
@protocol FLMTouched <NSObject>
@property (nonatomic) int touchedView;  // the engine's id of the view in it the finger went down on, -1 until it is looked up
@end
