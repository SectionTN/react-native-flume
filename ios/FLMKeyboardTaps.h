#import <UIKit/UIKit.h>

#import "FLMCollectionView.h"

#include "adapter/KeyboardTaps.h"

NS_ASSUME_NONNULL_BEGIN

// Whether a touch's view is a text input or inside one, up to the container. React Native's inputs subclass UIKit's.
BOOL FLMIsTextInput(UIView *_Nullable view, UIView *_Nullable container);

// The keyboard's last end frame in screen coordinates, empty while it is down.
CGRect FLMLastKeyboardFrame(void);
// An end frame in the window's coordinates, null while it covers nothing of the window.
CGRect FLMKeyboardFrameIn(UIWindow *window, CGRect end);

// keyboardShouldPersistTaps on a scroll view: a swallowing tap for never, a pass-through tap for handled.
@interface FLMKeyboardTaps : NSObject

- (instancetype)initWithScrollView:(FLMCollectionView *)scrollView pressableAt:(BOOL (^)(UITouch *touch))pressableAt;

@property (nonatomic) flume::KeyboardTaps mode;
@property (nonatomic, readonly) BOOL keyboardUp;

@end

NS_ASSUME_NONNULL_END
