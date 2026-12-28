#import "FLMText.h"

#import <React/RCTUtils.h>
#import <react/renderer/textlayoutmanager/RCTFontUtils.h>

#include <algorithm>
#include <cstdlib>

#import "FLMColor.h"
#include "core/TextRuns.h"

FLMTextStyle FLMTextStyleOf(const flume::TextMeasureRequest &request)
{
  FLMTextStyle style;
  style.family = std::string(request.fontFamily);
  style.size = request.fontSize;
  style.weight = request.fontWeight;
  style.italic = request.italic;
  style.lineHeight = request.lineHeight;
  style.letterSpacing = request.letterSpacing;
  style.align = request.textAlign;
  style.decoration = request.decoration;
  style.lines = request.numberOfLines;
  style.scaling = request.fontScaling;
  style.runs = std::string(request.runs);
  return style;
}

FLMTextStyle FLMTextStyleOf(const flume::TextSpec &spec)
{
  FLMTextStyle style;
  style.family = spec.fontFamily;
  style.size = spec.fontSize;
  style.weight = spec.fontWeight;
  style.italic = spec.italic;
  style.lineHeight = spec.lineHeight;
  style.letterSpacing = spec.letterSpacing;
  style.align = spec.textAlign;
  style.decoration = spec.decoration;
  style.lines = spec.numberOfLines;
  style.scaling = spec.fontScaling;
  style.color = spec.color;
  style.runs = spec.runs;
  return style;
}

static NSTextAlignment FLMAlignment(int align)
{
  switch (align) {
    case 1:
      return NSTextAlignmentLeft;
    case 2:
      return NSTextAlignmentRight;
    case 3:
      return NSTextAlignmentCenter;
    case 4:
      return NSTextAlignmentJustified;
    default:
      return NSTextAlignmentNatural;
  }
}

// NAN for a style without a weight, as <Text> asks for it.
static UIFontWeight FLMFontWeight(int weight)
{
  static const UIFontWeight weights[] = {UIFontWeightUltraLight, UIFontWeightThin, UIFontWeightLight, UIFontWeightRegular, UIFontWeightMedium,
                                         UIFontWeightSemibold, UIFontWeightBold, UIFontWeightHeavy, UIFontWeightBlack};
  return weight == 0 ? NAN : weights[std::clamp((weight + 50) / 100, 1, 9) - 1];
}

// What a text or a part of it looks like, without what the whole paragraph has.
static NSMutableDictionary<NSAttributedStringKey, id> *FLMLook(const FLMTextStyle &style, CGFloat multiplier)
{
  // The lookup <Text> uses, so a default font the app sets natively and a missing family give the same letters.
  RCTFontProperties wanted;
  wanted.family = style.family.empty() ? nil : @(style.family.c_str());
  wanted.size = style.size;
  wanted.weight = FLMFontWeight(style.weight);
  wanted.style = style.italic ? RCTFontStyleItalic : RCTFontStyleUndefined;
  wanted.sizeMultiplier = multiplier;
  NSMutableDictionary<NSAttributedStringKey, id> *attributes = [NSMutableDictionary dictionary];
  attributes[NSFontAttributeName] = RCTFontWithFontProperties(wanted);
  attributes[NSForegroundColorAttributeName] = FLMColor(style.color);
  // Left out at 0, which would turn the font's own kerning off.
  if (style.letterSpacing != 0) {
    attributes[NSKernAttributeName] = @(style.letterSpacing);
  }
  if (style.decoration & 1) {
    attributes[NSUnderlineStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  if (style.decoration & 2) {
    attributes[NSStrikethroughStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  return attributes;
}

static NSParagraphStyle *FLMParagraph(const FLMTextStyle &style, CGFloat multiplier)
{
  NSMutableParagraphStyle *paragraph = [NSMutableParagraphStyle new];
  paragraph.alignment = FLMAlignment(style.align);
  if (style.lineHeight > 0) {
    paragraph.minimumLineHeight = style.lineHeight * multiplier;
    paragraph.maximumLineHeight = style.lineHeight * multiplier;
  }
  return paragraph;
}

static void FLMAddRuns(NSMutableAttributedString *text, const FLMTextStyle &style, CGFloat fontScale)
{
  const char *at = style.runs.c_str();
  const char *const last = at + style.runs.size();
  const auto field = [&] {
    const char *end = std::find(at, last, flume::kFieldEnd);
    std::string value(at, end);
    at = std::min(end + 1, last);
    return value;
  };
  const auto whole = [&] { return std::strtoul(field().c_str(), nullptr, 10); };
  const auto decimal = [&] { return std::strtof(field().c_str(), nullptr); };
  while (at < last) {
    FLMTextStyle part = style;
    const NSUInteger start = whole();
    const NSUInteger end = std::min<NSUInteger>(whole(), text.length);
    part.size = decimal();
    part.weight = static_cast<int>(whole());
    part.italic = whole() == 1;
    part.letterSpacing = decimal();
    part.decoration = static_cast<int>(whole());
    part.color = static_cast<uint32_t>(whole());
    const auto background = static_cast<uint32_t>(whole());
    part.lineHeight = decimal();
    part.scaling = static_cast<int>(whole());
    part.family = field();
    at++;  // kRunEnd
    if (start >= end) {
      continue;
    }
    const CGFloat multiplier = flume::fontScaleOf(part.scaling, static_cast<float>(fontScale));
    NSMutableDictionary<NSAttributedStringKey, id> *look = FLMLook(part, multiplier);
    look[NSParagraphStyleAttributeName] = FLMParagraph(part, multiplier);
    if (background != 0) {
      look[NSBackgroundColorAttributeName] = FLMColor(background);
    }
    // In place of what the text around it has, which a part can take away.
    [text setAttributes:look range:NSMakeRange(start, end - start)];
  }
}

// React Native centers the glyphs in a line taller than the tallest font in it (RCTApplyBaselineOffsetForRange).
static void FLMCenterInLine(NSMutableAttributedString *text)
{
  __block CGFloat line = 0;
  __block CGFloat font = 0;
  const NSRange all = NSMakeRange(0, text.length);
  [text enumerateAttributesInRange:all
                           options:NSAttributedStringEnumerationLongestEffectiveRangeNotRequired
                        usingBlock:^(NSDictionary<NSAttributedStringKey, id> *look, NSRange, BOOL *) {
                          line = MAX(line, ((NSParagraphStyle *)look[NSParagraphStyleAttributeName]).maximumLineHeight);
                          font = MAX(font, ((UIFont *)look[NSFontAttributeName]).lineHeight);
                        }];
  if (line > 0 && line >= font) {
    [text addAttribute:NSBaselineOffsetAttributeName value:@((line - font) / 2) range:all];
  }
}

NSAttributedString *FLMAttributedString(std::string_view text, const FLMTextStyle &style, CGFloat fontScale)
{
  NSString *string = [[NSString alloc] initWithBytes:text.data() length:text.size() encoding:NSUTF8StringEncoding] ?: @"";
  const CGFloat multiplier = flume::fontScaleOf(style.scaling, static_cast<float>(fontScale));
  NSMutableDictionary<NSAttributedStringKey, id> *attributes = FLMLook(style, multiplier);
  attributes[NSParagraphStyleAttributeName] = FLMParagraph(style, multiplier);
  if (!style.runs.empty()) {
    NSMutableAttributedString *result = [[NSMutableAttributedString alloc] initWithString:string attributes:attributes];
    FLMAddRuns(result, style, fontScale);
    // A paragraph has the line height of its first letter, and React Native shifts the letters after that is settled.
    [result fixAttributesInRange:NSMakeRange(0, result.length)];
    FLMCenterInLine(result);
    return result;
  }
  const CGFloat lineHeight = style.lineHeight * multiplier;
  const CGFloat fontHeight = ((UIFont *)attributes[NSFontAttributeName]).lineHeight;
  // React Native centers the glyphs in a line taller than the font's (RCTApplyBaselineOffsetForRange).
  if (lineHeight > 0 && lineHeight >= fontHeight) {
    attributes[NSBaselineOffsetAttributeName] = @((lineHeight - fontHeight) / 2);
  }
  return [[NSAttributedString alloc] initWithString:string attributes:attributes];
}

NSTextStorage *FLMTextStorage(NSAttributedString *text, CGFloat maxWidth, int numberOfLines)
{
  NSTextContainer *container = [[NSTextContainer alloc] initWithSize:CGSizeMake(maxWidth, CGFLOAT_MAX)];
  container.lineFragmentPadding = 0;
  container.maximumNumberOfLines = numberOfLines > 0 ? numberOfLines : 0;
  container.lineBreakMode = numberOfLines > 0 ? NSLineBreakByTruncatingTail : NSLineBreakByClipping;
  NSLayoutManager *layoutManager = [NSLayoutManager new];
  layoutManager.usesFontLeading = NO;
  [layoutManager addTextContainer:container];
  NSTextStorage *storage = [[NSTextStorage alloc] initWithAttributedString:text];
  [storage addLayoutManager:layoutManager];
  return storage;
}

CGFloat FLMTextSide(NSTextStorage *storage)
{
  NSLayoutManager *layoutManager = storage.layoutManagers.firstObject;
  const NSRange glyphs = [layoutManager glyphRangeForTextContainer:layoutManager.textContainers.firstObject];
  if (glyphs.length == 0) {
    return 0;
  }
  NSParagraphStyle *style = [storage attribute:NSParagraphStyleAttributeName atIndex:0 effectiveRange:nil];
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

NSTextStorage *FLMTextMeasurer::storageOf(const flume::TextMeasureRequest &request) const
{
  FLMTextStyle style = FLMTextStyleOf(request);
  const CGFloat fontScale = fontScale_ > 0 ? fontScale_ : RCTFontSizeMultiplier();
  return FLMTextStorage(FLMAttributedString(request.text, style, fontScale), request.maxWidth, request.numberOfLines);
}

// As RCTTextLayoutManager gives them to onTextLayout.
std::vector<flume::TextLine> FLMTextMeasurer::lines(const flume::TextMeasureRequest &request, float boxWidth)
{
  NSTextStorage *storage = storageOf(request);
  NSLayoutManager *layoutManager = storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  const NSRange glyphs = [layoutManager glyphRangeForTextContainer:container];
  const CGFloat shift = (boxWidth - container.size.width) * FLMTextSide(storage);
  __block std::vector<flume::TextLine> lines;
  [layoutManager
      enumerateLineFragmentsForGlyphRange:glyphs
                               usingBlock:^(CGRect whole, CGRect used, NSTextContainer *, NSRange lineGlyphs, BOOL *) {
                                 const NSRange words = [layoutManager characterRangeForGlyphRange:lineGlyphs actualGlyphRange:nil];
                                 UIFont *font = [storage attribute:NSFontAttributeName atIndex:words.location effectiveRange:nil];
                                 const CGFloat baseline = [layoutManager locationForGlyphAtIndex:lineGlyphs.location].y;
                                 lines.push_back({static_cast<float>(words.location),
                                                  static_cast<float>(NSMaxRange(words)),
                                                  static_cast<float>(used.origin.x + shift),
                                                  static_cast<float>(used.origin.y),
                                                  static_cast<float>(used.size.width),
                                                  static_cast<float>(used.size.height),
                                                  static_cast<float>(whole.size.height - baseline),
                                                  static_cast<float>(font.capHeight),
                                                  static_cast<float>(baseline),
                                                  static_cast<float>(font.xHeight)});
                               }];
  return lines;
}

flume::TextMetrics FLMTextMeasurer::measure(const flume::TextMeasureRequest &request)
{
  NSTextStorage *storage = storageOf(request);
  NSLayoutManager *layoutManager = storage.layoutManagers.firstObject;
  NSTextContainer *container = layoutManager.textContainers.firstObject;
  [layoutManager ensureLayoutForTextContainer:container];
  const CGSize size = [layoutManager usedRectForTextContainer:container].size;
  return {static_cast<float>(RCTCeilPixelValue(size.width)), static_cast<float>(RCTCeilPixelValue(size.height))};
}
