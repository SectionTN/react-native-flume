#import "FLMTextView.h"

#import "FLMText.h"

@implementation FLMTextView {
  NSTextStorage *_storage;
  UIEdgeInsets _insets;
  CGSize _drawn;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    self.opaque = NO;
    // Its words keep their size while an animation moves its edges, which would stretch them otherwise.
    self.contentMode = UIViewContentModeTopLeft;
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

- (void)layoutSubviews
{
  [super layoutSubviews];
  // Growing, it shows as much as it has room for. A corner radius or a shadow would cost or lose too much for that.
  self.clipsToBounds = self.layer.cornerRadius == 0 && self.layer.shadowOpacity == 0;
  if (!CGSizeEqualToSize(_drawn, self.bounds.size)) {
    [self setNeedsDisplay];
  }
}

- (void)drawRect:(CGRect)rect
{
  _drawn = self.bounds.size;
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  if (container == nil) {
    return;
  }
  NSRange glyphs = [layoutManager glyphRangeForTextContainer:container];
  const CGFloat unused = CGRectGetWidth(self.bounds) - _insets.left - _insets.right - container.size.width;
  const CGFloat side = FLMTextSide(_storage);
  self.contentMode = side == 1 ? UIViewContentModeTopRight : side == 0 ? UIViewContentModeTopLeft : UIViewContentModeTop;
  const CGPoint at = CGPointMake(_insets.left + unused * side, _insets.top);
  [layoutManager drawBackgroundForGlyphRange:glyphs atPoint:at];
  [layoutManager drawGlyphsForGlyphRange:glyphs atPoint:at];
}

@end
