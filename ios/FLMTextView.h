#import "FLMBoxView.h"
#import "FLMPressTouch.h"

#include <vector>

#include "core/TextRuns.h"

// Draws a cell text from the same TextKit stack its measure used; the insets are the node's padding plus border.
@interface FLMTextView : FLMBoxView <FLMPressing>

- (void)setText:(NSAttributedString *)text lines:(int)lines maxWidth:(CGFloat)maxWidth insets:(UIEdgeInsets)insets;

// The parts of it that take a press of their own. A touch anywhere else goes to what is around the text.
- (void)setLinks:(const std::vector<flume::TextLink> &)links;
- (void)setRules:(const flume::PressRules &)rules ofLink:(int)link;  // after setLinks, which has React Native's for all of them
@property (nonatomic, readonly) BOOL hasLinks;  // it is hit only on one of them then
@property (nonatomic, copy) FLMPressBlock onPress;
@property (nonatomic, copy) FLMPlaceBlock placeOfTouch;
@property (nonatomic, copy) BOOL (^takesLongPress)(void);  // as on a pressable

@end

// Whether a view that was hit takes the press: a pressable, or a text whose link the finger is on.
BOOL FLMTakesPress(UIView *view);
