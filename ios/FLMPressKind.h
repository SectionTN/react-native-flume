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
