#import "FLMTextView.h"

#import <React/RCTLocalizationProvider.h>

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

// A text that has links inside, for VoiceOver. It says what its view says.
@interface FLMWholeTextElement : UIAccessibilityElement
@property (nonatomic, copy) NSString *linksHint;
@end

@implementation FLMWholeTextElement

- (NSString *)accessibilityLabel
{
  return ((UIView *)self.accessibilityContainer).accessibilityLabel;
}

- (NSString *)accessibilityValue
{
  return ((UIView *)self.accessibilityContainer).accessibilityValue;
}

- (UIAccessibilityTraits)accessibilityTraits
{
  return ((UIView *)self.accessibilityContainer).accessibilityTraits;
}

- (NSString *)accessibilityHint
{
  return ((UIView *)self.accessibilityContainer).accessibilityHint ?: _linksHint;
}

// At its corner, as in React Native, so a double tap on the text presses no link in its middle.
- (CGPoint)accessibilityActivationPoint
{
  const CGRect frame = self.accessibilityFrame;
  return CGPointMake(CGRectGetMinX(frame) + 1, CGRectGetMinY(frame) + 1);
}

@end

// React Native's own words, in the languages it has them in.
static NSString *FLMLinksHint(NSInteger links)
{
  if (links == 1) {
    return [RCTLocalizationProvider RCTLocalizedString:@"One link found, swipe to move to the link."
                                       withDescription:@"accessibility hint for one link inside text"];
  }
  NSString *many = [RCTLocalizationProvider RCTLocalizedString:@"%ld links found, swipe to move to the first link."
                                               withDescription:@"accessibility hint for multiple links inside text"];
  return [NSString stringWithFormat:many, static_cast<long>(links)];
}

@implementation FLMTextView {
  NSTextStorage *_storage;
  UIEdgeInsets _insets;
  CGSize _drawn;
  std::vector<flume::TextLink> _links;
  NSInteger _pressed;  // of the links, NSNotFound without a finger on one
  FLMPressTouch *_press;
  CAShapeLayer *_highlight;
  NSArray *_elements;  // for VoiceOver, made for a size
  CGSize _elementsSize;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    self.opaque = NO;
    _pressed = NSNotFound;
    _press = [[FLMPressTouch alloc] initWithView:self];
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
  // The same ones until the text is another, or VoiceOver loses its place among them.
  if (_elements != nil && CGSizeEqualToSize(_elementsSize, self.bounds.size)) {
    return _elements;
  }
  NSMutableArray<UIAccessibilityElement *> *elements = [NSMutableArray new];
  FLMWholeTextElement *whole = [[FLMWholeTextElement alloc] initWithAccessibilityContainer:self];
  whole.accessibilityFrameInContainerSpace = self.bounds;
  [elements addObject:whole];
  __weak FLMTextView *weakSelf = self;
  for (const flume::TextLink &link : _links) {
    const NSRange letters = [self lettersOf:link];
    if (link.wholeBox || letters.length == 0) {
      continue;
    }
    const CGRect box = [self boxOf:link];
    FLMLinkElement *element = [[FLMLinkElement alloc] initWithAccessibilityContainer:self];
    element.accessibilityLabel = [_storage.string substringWithRange:letters];
    element.accessibilityTraits = UIAccessibilityTraitLink;
    element.accessibilityFrameInContainerSpace = box;
    NSString *linkId = @(link.id.c_str());
    element.onActivate = ^{
      FLMTextView *view = weakSelf;
      if (view.onPress != nil && view.placeOfTouch != nil) {
        const CGPoint middle = CGPointMake(CGRectGetMidX(box), CGRectGetMidY(box));
        view.onPress(linkId, FLMPressKindPress, view.placeOfTouch(linkId, view, middle), NO);
      }
    };
    [elements addObject:element];
  }
  const long links = static_cast<long>(elements.count) - 1;
  whole.linksHint = FLMLinksHint(links);
  NSString *place = [RCTLocalizationProvider RCTLocalizedString:@"Link %ld of %ld." withDescription:@"index of the link"];
  for (long i = 1; i <= links; i++) {
    elements[i].accessibilityHint = [NSString stringWithFormat:place, i, links];
  }
  _elements = elements;
  _elementsSize = self.bounds.size;
  return elements;
}

// The box around all lines of a link.
- (CGRect)boxOf:(const flume::TextLink &)link
{
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  if (link.wholeBox || layoutManager == nil) {
    return self.bounds;
  }
  const NSRange glyphs = [layoutManager glyphRangeForCharacterRange:[self lettersOf:link] actualCharacterRange:nil];
  const CGRect box = [layoutManager boundingRectForGlyphRange:glyphs inTextContainer:layoutManager.textContainers.firstObject];
  const CGPoint origin = [self originOfText];
  return CGRectOffset(box, origin.x, origin.y);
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
  _elements = nil;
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
  // The words before a pressed link can change under the finger. Without that link the touch is over.
  NSInteger same = NSNotFound;
  for (size_t i = 0; i < links.size() && _pressed != NSNotFound; i++) {
    if (links[i].id == _links[_pressed].id) {
      same = static_cast<NSInteger>(i);
    }
  }
  if (same == NSNotFound) {
    [self endPress];
  }
  _links = links;
  _pressed = same;
  _elements = nil;
}

- (void)setRules:(const flume::PressRules &)rules ofLink:(int)link
{
  if (link >= 0 && link < static_cast<int>(_links.size())) {
    _links[link].rules = rules;
  }
}

- (NSInteger)letterAt:(CGPoint)point
{
  NSLayoutManager *layoutManager = _storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  if (container != nil && _storage.length > 0) {
    const CGPoint origin = [self originOfText];
    const CGPoint at = CGPointMake(point.x - origin.x, point.y - origin.y);
    const NSUInteger glyph = [layoutManager glyphIndexForPoint:at inTextContainer:container];
    // The nearest letter, which can be far away.
    if (CGRectContainsPoint([layoutManager boundingRectForGlyphRange:NSMakeRange(glyph, 1) inTextContainer:container], at)) {
      return static_cast<NSInteger>([layoutManager characterIndexForGlyphAtIndex:glyph]);
    }
  }
  return NSNotFound;
}

// The innermost link under a point, as one inside another comes after it.
- (NSInteger)linkAt:(CGPoint)point
{
  const NSInteger letter = [self letterAt:point];
  for (NSInteger i = static_cast<NSInteger>(_links.size()) - 1; i >= 0; i--) {
    const flume::TextLink &link = _links[i];
    if (link.wholeBox || (letter != NSNotFound && letter >= link.start && letter < link.end)) {
      return i;
    }
  }
  return NSNotFound;
}

- (BOOL)holds:(CGPoint)finger
{
  return _pressed != NSNotFound && FLMHolds([self boxOf:_links[_pressed]], UIEdgeInsetsZero, _links[_pressed].rules, finger);
}

- (FLMPressPlace)placeOf:(CGPoint)finger
{
  return _placeOfTouch != nil && _pressed != NSNotFound ? _placeOfTouch(@(_links[_pressed].id.c_str()), self, finger) : FLMPressPlace{};
}

- (BOOL)takesLongNow
{
  return _pressed != NSNotFound && _links[_pressed].takesLong && _takesLongPress != nil && _takesLongPress();
}

- (void)endPress
{
  [_press drop];
}

- (void)told:(FLMPressKind)kind at:(FLMPressPlace)place pressNext:(BOOL)pressNext
{
  if (_pressed == NSNotFound) {
    return;
  }
  if (_onPress != nil) {
    _onPress(@(_links[_pressed].id.c_str()), kind, place, pressNext);
  }
  if (kind == FLMPressKindIn || kind == FLMPressKindOut) {
    [self highlight:kind == FLMPressKindIn && _links[_pressed].highlights];
  }
}

- (BOOL)pointInside:(CGPoint)point withEvent:(UIEvent *)event
{
  return [super pointInside:point withEvent:event] && (_links.empty() || [self linkAt:point] != NSNotFound);
}

- (BOOL)hasLinks
{
  return !_links.empty();
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesBegan:touches withEvent:event];
    return;
  }
  const NSInteger link = [self linkAt:[touches.anyObject locationInView:self]];
  if (_press.isDown || link == NSNotFound) {
    return;
  }
  // The one before can still wait for its end.
  [self endPress];
  _pressed = link;
  [_press began:touches.anyObject rules:_links[link].rules];
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesMoved:touches withEvent:event];
    return;
  }
  [_press moved:touches];
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesEnded:touches withEvent:event];
    return;
  }
  [_press ended:touches];
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_links.empty()) {
    [super touchesCancelled:touches withEvent:event];
    return;
  }
  [_press cancelled:touches];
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
