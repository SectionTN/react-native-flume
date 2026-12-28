#import "FLMTextView.h"

#import "FLMPressableView.h"
#import "FLMText.h"

#include <algorithm>

BOOL FLMTakesPress(UIView *view)
{
  return [view isKindOfClass:FLMPressableView.class] || ([view isKindOfClass:FLMTextView.class] && ((FLMTextView *)view).hasLinks);
}

// One link of a text for VoiceOver.
@interface FLMLinkElement : UIAccessibilityElement
@property (nonatomic, copy) void (^onActivate)(void);
@end

@implementation FLMLinkElement

- (BOOL)accessibilityActivate
{
  _onActivate();
  return YES;
}

@end

@implementation FLMTextView {
  NSTextStorage *_storage;
  UIEdgeInsets _insets;
  CGSize _drawn;
  std::vector<flume::TextLink> _links;
  NSInteger _pressed;  // of the links, NSNotFound without a finger on one
  BOOL _on;            // the finger is still on it
  BOOL _held;          // after its long press
  CGPoint _finger;
  CAShapeLayer *_highlight;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    self.opaque = NO;
    _pressed = NSNotFound;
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

- (BOOL)hasLinksInside
{
  return std::any_of(_links.begin(), _links.end(), [](const flume::TextLink &link) { return !link.wholeBox; });
}

// With links inside, the text and each link are elements of their own, as in React Native's Text.
- (BOOL)isAccessibilityElement
{
  return [super isAccessibilityElement] && ![self hasLinksInside];
}

- (NSArray *)accessibilityElements
{
  if (![super isAccessibilityElement] || ![self hasLinksInside]) {
    return nil;
  }
  NSMutableArray *elements = [NSMutableArray new];
  UIAccessibilityElement *whole = [[UIAccessibilityElement alloc] initWithAccessibilityContainer:self];
  whole.accessibilityLabel = self.accessibilityLabel;
  whole.accessibilityTraits = self.accessibilityTraits;
  whole.accessibilityHint = self.accessibilityHint;
  whole.accessibilityValue = self.accessibilityValue;
  whole.accessibilityFrameInContainerSpace = self.bounds;
  [elements addObject:whole];
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  const CGPoint origin = [self originOfText];
  __weak FLMTextView *weakSelf = self;
  for (const flume::TextLink &link : _links) {
    const NSRange letters = [self lettersOf:link];
    if (link.wholeBox || letters.length == 0) {
      continue;
    }
    const NSRange glyphs = [layoutManager glyphRangeForCharacterRange:letters actualCharacterRange:nil];
    const CGRect box = [layoutManager boundingRectForGlyphRange:glyphs inTextContainer:layoutManager.textContainers.firstObject];
    FLMLinkElement *element = [[FLMLinkElement alloc] initWithAccessibilityContainer:self];
    element.accessibilityLabel = [_storage.string substringWithRange:letters];
    element.accessibilityTraits = UIAccessibilityTraitLink;
    element.accessibilityFrameInContainerSpace = CGRectOffset(box, origin.x, origin.y);
    NSString *linkId = @(link.id.c_str());
    element.onActivate = ^{
      FLMTextView *view = weakSelf;
      if (view.onPress != nil) {
        view.onPress(linkId, FLMPressKindPress, view, CGPointMake(CGRectGetMidX(box) + origin.x, CGRectGetMidY(box) + origin.y));
      }
    };
    [elements addObject:element];
  }
  return elements;
}

- (NSRange)lettersOf:(const flume::TextLink &)link
{
  const NSUInteger length = _storage.length;
  if (link.wholeBox) {
    return NSMakeRange(0, length);
  }
  const NSUInteger start = MIN(static_cast<NSUInteger>(link.start), length);
  return NSMakeRange(start, MIN(static_cast<NSUInteger>(link.end), length) - start);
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
  const CGFloat side = FLMTextSide(_storage);
  self.contentMode = side == 1 ? UIViewContentModeTopRight : side == 0 ? UIViewContentModeTopLeft : UIViewContentModeTop;
  const CGPoint at = [self originOfText];
  [layoutManager drawBackgroundForGlyphRange:glyphs atPoint:at];
  [layoutManager drawGlyphsForGlyphRange:glyphs atPoint:at];
}

- (CGPoint)originOfText
{
  NSTextContainer *container = _storage.layoutManagers.firstObject.textContainers.firstObject;
  const CGFloat unused = CGRectGetWidth(self.bounds) - _insets.left - _insets.right - container.size.width;
  return CGPointMake(_insets.left + unused * FLMTextSide(_storage), _insets.top);
}

- (void)setLinks:(const std::vector<flume::TextLink> &)links
{
  [self letGo];
  _links = links;
}

// The innermost link under a point, as one inside another comes after it.
- (NSInteger)linkAt:(CGPoint)point
{
  NSInteger letter = NSNotFound;
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  if (container != nil && _storage.length > 0) {
    const CGPoint origin = [self originOfText];
    const CGPoint at = CGPointMake(point.x - origin.x, point.y - origin.y);
    const NSUInteger glyph = [layoutManager glyphIndexForPoint:at inTextContainer:container];
    // The nearest letter, which can be far away.
    if (CGRectContainsPoint([layoutManager boundingRectForGlyphRange:NSMakeRange(glyph, 1) inTextContainer:container], at)) {
      letter = static_cast<NSInteger>([layoutManager characterIndexForGlyphAtIndex:glyph]);
    }
  }
  for (NSInteger i = static_cast<NSInteger>(_links.size()) - 1; i >= 0; i--) {
    const flume::TextLink &link = _links[i];
    if (link.wholeBox || (letter != NSNotFound && letter >= link.start && letter < link.end)) {
      return i;
    }
  }
  return NSNotFound;
}

- (BOOL)pointInside:(CGPoint)point withEvent:(UIEvent *)event
{
  return [super pointInside:point withEvent:event] && (_links.empty() || [self linkAt:point] != NSNotFound);
}

- (BOOL)hasLinks
{
  return !_links.empty();
}

- (void)tell:(FLMPressKind)kind
{
  if (_onPress != nil && _pressed != NSNotFound) {
    _onPress(@(_links[_pressed].id.c_str()), kind, self, _finger);
  }
}

- (void)press:(BOOL)on
{
  if (_pressed == NSNotFound || on == _on) {
    return;
  }
  _on = on;
  [self tell:on ? FLMPressKindIn : FLMPressKindOut];
  [self highlight:on && _links[_pressed].highlights];
}

- (void)hold
{
  _held = YES;
  [self tell:FLMPressKindLong];
}

- (void)letGo
{
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(hold) object:nil];
  [self press:NO];
  _pressed = NSNotFound;
  _held = NO;
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesBegan:touches withEvent:event];
    return;
  }
  _finger = [touches.anyObject locationInView:self];
  _pressed = [self linkAt:_finger];
  _held = NO;
  [self press:YES];
  if (_pressed != NSNotFound && _links[_pressed].takesLong) {
    [self performSelector:@selector(hold) withObject:nil afterDelay:0.5];
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesMoved:touches withEvent:event];
    return;
  }
  _finger = [touches.anyObject locationInView:self];
  const BOOL on = _pressed != NSNotFound && [self linkAt:_finger] == _pressed;
  if (!on) {
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(hold) object:nil];
  }
  [self press:on];
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesEnded:touches withEvent:event];
    return;
  }
  _finger = [touches.anyObject locationInView:self];
  // The press before its Out, as a pressable tells it.
  if (_on && !_held) {
    [self tell:FLMPressKindPress];
  }
  [self letGo];
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesCancelled:touches withEvent:event];
    return;
  }
  [self letGo];
}

// As RCTParagraphComponentView draws it.
- (void)highlight:(BOOL)shown
{
  [_highlight removeFromSuperlayer];
  _highlight = nil;
  if (!shown) {
    return;
  }
  const flume::TextLink &link = _links[_pressed];
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  const NSRange glyphs = [layoutManager glyphRangeForCharacterRange:[self lettersOf:link] actualCharacterRange:nil];
  UIBezierPath *path = [UIBezierPath bezierPath];
  [layoutManager enumerateEnclosingRectsForGlyphRange:glyphs
                             withinSelectedGlyphRange:glyphs
                                      inTextContainer:layoutManager.textContainers.firstObject
                                           usingBlock:^(CGRect rect, BOOL *) {
                                             [path appendPath:[UIBezierPath bezierPathWithRoundedRect:CGRectInset(rect, -2, -2)
                                                                                         cornerRadius:2]];
                                           }];
  _highlight = [CAShapeLayer layer];
  _highlight.fillColor = [UIColor colorWithWhite:0 alpha:0.25].CGColor;
  _highlight.position = [self originOfText];
  _highlight.path = path.CGPath;
  [self.layer addSublayer:_highlight];
}

@end
