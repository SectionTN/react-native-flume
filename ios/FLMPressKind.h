#import <Foundation/Foundation.h>

// In and Out tell when a finger goes down on a pressable and when it lets go or leaves it, for a list that listens.
typedef NS_ENUM(NSInteger, FLMPressKind) {
  FLMPressKindPress,
  FLMPressKindLong,
  FLMPressKindIn,
  FLMPressKindOut,
};
