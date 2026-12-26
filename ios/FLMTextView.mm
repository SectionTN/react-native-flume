#import "FLMTextView.h"

#import "FLMText.h"

@implementation FLMTextView {
  NSTextStorage *_storage;
  UIEdgeInsets _insets;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    self.opaque = NO;
    self.contentMode = UIViewContentModeRedraw;
    self.isAccessibilityElement = YES;
    self.accessibilityTraits = UIAccessibilityTraitStaticText;
  }
  return self;
}

// A text reads as its string unless the cell gives it a label, as <Text> does.
- (NSString *)accessibilityLabel
{
  return [super accessibilityLabel] ?: _storage.string;
}

- (void)setText:(NSAttributedString *)text lines:(int)lines maxWidth:(CGFloat)maxWidth insets:(UIEdgeInsets)insets
{
  _storage = FLMTextStorage(text, maxWidth, lines);
  _insets = insets;
  [self setNeedsDisplay];
}

- (void)drawRect:(CGRect)rect
{
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  if (container == nil) {
    return;
  }
  NSRange glyphs = [layoutManager glyphRangeForTextContainer:container];
  const CGFloat unused = CGRectGetWidth(self.bounds) - _insets.left - _insets.right - container.size.width;
  const CGPoint at = CGPointMake(_insets.left + unused * [self sideIn:layoutManager glyphs:glyphs], _insets.top);
  [layoutManager drawBackgroundForGlyphRange:glyphs atPoint:at];
  [layoutManager drawGlyphsForGlyphRange:glyphs atPoint:at];
}

// 0 for left, 0.5 for the middle and 1 for right. The text is laid out in the width its row offered, and this view is only
// as wide as the text, so a text that ends on the right moves back into view.
- (CGFloat)sideIn:(NSLayoutManager *)layoutManager glyphs:(NSRange)glyphs
{
  if (glyphs.length == 0) {
    return 0;
  }
  NSParagraphStyle *style = [_storage attribute:NSParagraphStyleAttributeName atIndex:0 effectiveRange:nil];
  switch (style.alignment) {
    case NSTextAlignmentRight:
      return 1;
    case NSTextAlignmentCenter:
      return 0.5;
    case NSTextAlignmentJustified:
    case NSTextAlignmentNatural:
      // Its script picks the side.
      return CGRectGetMinX([layoutManager lineFragmentUsedRectForGlyphAtIndex:glyphs.location effectiveRange:nil]) > 0.5 ? 1 : 0;
    default:
      return 0;
  }
}

@end
