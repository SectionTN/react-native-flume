#import "FLMBoxView.h"

#include <string>

#include "core/Value.h"

@class FLMNativeSource;

// The box of a cell.native. It makes the library's component view itself, without React. The core gives a box one name
// for life.
@interface FLMNativeView : FLMBoxView

// Around UIKit's prepareForReuse, which stops every animation in a cell for good, a spinner's too.
- (void)takeOut;
- (void)putBack;

- (void)showName:(const std::string &)name props:(const flume::Value &)props source:(FLMNativeSource *)source;

@end
