#import "FLMCellViews.h"

#import <React/RCTConversions.h>
#import <React/RCTLocalizedString.h>
#import <React/RCTUtils.h>
#import <react/renderer/components/view/accessibilityPropsConversions.h>

#import "FLMBoxView.h"
#import "FLMColor.h"
#import "FLMImageView.h"
#import "FLMNativeView.h"
#import "FLMPartBox.h"
#import "FLMPressableView.h"
#import "FLMRowParts.h"
#import "FLMSideBorders.h"
#import "FLMText.h"
#import "FLMTextView.h"

static UIView *FLMUIView(flume::ViewHandle handle)
{
  return (__bridge UIView *)handle;
}

// A row can bind inside a batch's animation, where a view it gained would fly in from the row's corner and fade into its
// style. A view without a frame yet shows as it is at once.
static void FLMShow(UIView *view, void (^change)(void))
{
  if (CGRectEqualToRect(view.frame, CGRectZero)) {
    [UIView performWithoutAnimation:change];
  } else {
    change();
  }
}

// The value of one state as Access packs it: 0 unset, 1 false, 2 true, 3 mixed.
static int FLMState(const flume::Access &access, int index)
{
  return access.state >> (2 * index) & 3;
}

static UIAccessibilityTraits FLMTraits(const flume::Access &access)
{
  facebook::react::AccessibilityTraits traits = facebook::react::AccessibilityTraits::None;
  facebook::react::fromString(access.role, traits);
  UIAccessibilityTraits result = RCTUIAccessibilityTraitsFromAccessibilityTraits(traits);
  if (FLMState(access, 0) == 2) {
    result |= UIAccessibilityTraitNotEnabled;
  }
  if (FLMState(access, 1) == 2) {
    result |= UIAccessibilityTraitSelected;
  }
  return result;
}

// iOS has no trait for these, so React Native says them in words, and a cell says the same.
static NSString *FLMSpokenState(const flume::Access &access, UIAccessibilityTraits traits)
{
  const int checked = FLMState(access, 2);
  if ((traits & AccessibilityTraitSwitch) == AccessibilityTraitSwitch && (checked == 1 || checked == 2)) {
    return checked == 2 ? @"1" : @"0";
  }
  NSMutableArray<NSString *> *words = [NSMutableArray array];
  if (access.role == "checkbox") {
    [words addObject:RCTLocalizedString("checkbox", "checkable interactive control")];
  }
  if (access.role == "radio") {
    [words addObject:RCTLocalizedString(
                         "radio button",
                         "a checkable input that when associated with other radio buttons, only one of which can be checked at a time")];
  }
  if (checked == 2) {
    [words addObject:RCTLocalizedString("checked", "a checkbox, radio button, or other widget which is checked")];
  }
  if (checked == 1) {
    [words addObject:RCTLocalizedString("unchecked", "a checkbox, radio button, or other widget which is unchecked")];
  }
  if (checked == 3) {
    [words addObject:RCTLocalizedString("mixed", "a checkbox, radio button, or other widget which is both checked and unchecked")];
  }
  if (FLMState(access, 4) == 2) {
    [words addObject:RCTLocalizedString("expanded", "a menu, dialog, accordian panel, or other widget which is expanded")];
  }
  if (FLMState(access, 3) == 2) {
    [words addObject:RCTLocalizedString("busy", "an element currently being updated or modified")];
  }
  return words.count > 0 ? [words componentsJoinedByString:@", "] : nil;
}

FLMCellViews::FLMCellViews(UIView *container)
    : natives_([NSHashTable weakObjectsHashTable]), parts_([NSHashTable weakObjectsHashTable]), pending_([NSMutableSet set])
{
  FLMBoxView *root = [[FLMBoxView alloc] initWithFrame:container.bounds];
  [container addSubview:root];
  root_ = root;
}

flume::ViewHandle FLMCellViews::root()
{
  return (__bridge flume::ViewHandle)root_;
}

flume::ViewHandle FLMCellViews::create(flume::ViewKind kind)
{
  UIView *view;
  switch (kind) {
    case flume::ViewKind::Text:
      view = [FLMTextView new];
      ((FLMTextView *)view).onPress = onPress;
      ((FLMTextView *)view).placeOfTouch = placeOfTouch;
      ((FLMTextView *)view).takesLongPress = takesLongPress;
      break;
    case flume::ViewKind::Image: {
      FLMImageView *image = [FLMImageView new];
      image.onStage = onImage;
      view = image;
      break;
    }
    case flume::ViewKind::Pressable: {
      FLMPressableView *pressable = [FLMPressableView new];
      pressable.onPress = onPress;
      pressable.placeOfTouch = placeOfTouch;
      pressable.takesLongPress = takesLongPress;
      view = pressable;
      break;
    }
    case flume::ViewKind::Native:
      view = [FLMNativeView new];
      [natives_ addObject:view];
      break;
    case flume::ViewKind::React:
      view = [rowParts newBox];
      [parts_ addObject:(FLMPartBox *)view];
      break;
    default:
      view = [FLMBoxView new];
  }
  [pending_ addObject:view];
  return (__bridge flume::ViewHandle)view;
}

void FLMCellViews::add(flume::ViewHandle parent, flume::ViewHandle child, int index)
{
  UIView *view = FLMUIView(child);
  [FLMUIView(parent) insertSubview:view atIndex:index];
  [pending_ removeObject:view];
}

// Of a view on its way out and of the boxes in it, while the row still hears them.
static void FLMEndPresses(UIView *view)
{
  if ([view conformsToProtocol:@protocol(FLMPressing)]) {
    [(id<FLMPressing>)view endPress];
  }
  for (UIView *child in view.subviews) {
    if ([child isKindOfClass:FLMBoxView.class]) {
      FLMEndPresses(child);
    }
  }
}

void FLMCellViews::remove(flume::ViewHandle, flume::ViewHandle child)
{
  UIView *view = FLMUIView(child);
  FLMEndPresses(view);
  if ([view isKindOfClass:FLMPartBox.class]) {
    [rowParts drop:(FLMPartBox *)view];
    [parts_ removeObject:(FLMPartBox *)view];
  }
  [view removeFromSuperview];
}

void FLMCellViews::move(flume::ViewHandle parent, flume::ViewHandle child, int index)
{
  [FLMUIView(parent) insertSubview:FLMUIView(child) atIndex:index];
}

void FLMCellViews::removeAll()
{
  for (FLMPartBox *box in parts()) {
    [rowParts release:box];
  }
  [parts_ removeAllObjects];
  for (UIView *view in [root_.subviews copy]) {
    FLMEndPresses(view);
    [view removeFromSuperview];
  }
  [pending_ removeAllObjects];
  viewStyle(root(), flume::ViewStyleSpec{});
  clip(root(), false);
  accessibility(root(), std::nullopt, flume::Access{});
  rowPressId = nil;
}

void FLMCellViews::withoutNativeViews(void (^block)(void))
{
  NSArray<FLMNativeView *> *natives = natives_.allObjects;
  for (FLMNativeView *native in natives) {
    [native takeOut];
  }
  block();
  for (FLMNativeView *native in natives) {
    [native putBack];
  }
}

void FLMCellViews::frame(flume::ViewHandle handle, float x, float y, float width, float height)
{
  UIView *view = FLMUIView(handle);
  FLMShow(view, ^{
    // A view with a transform has no frame to set, only the box the transform starts from.
    view.bounds = CGRectMake(0, 0, width, height);
    view.center = CGPointMake(x + width / 2, y + height / 2);
  });
}

void FLMCellViews::clip(flume::ViewHandle handle, bool clips)
{
  UIView *view = FLMUIView(handle);
  view.clipsToBounds = clips;
  // A shape its corner radius cannot give the box is a mask then.
  [view setNeedsLayout];
}

void FLMCellViews::transform(flume::ViewHandle handle, const flume::Matrix &m)
{
  UIView *view = FLMUIView(handle);
  const CATransform3D transform = {m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], m[12], m[13], m[14], m[15]};
  void (^change)(void) = ^{
    view.layer.transform = transform;
  };
  // A view that has not been on screen yet starts with its transform, also inside a batch's animation.
  if (view.layer.presentationLayer == nil) {
    [UIView performWithoutAnimation:change];
  } else {
    change();
  }
}

static void FLMApplyStyle(UIView *plain, const flume::ViewStyleSpec &style)
{
  if (![plain conformsToProtocol:@protocol(FLMShaped)]) {
    return;
  }
  UIView<FLMShaped> *view = (UIView<FLMShaped> *)plain;
  CALayer *layer = view.layer;
  // On the layer, as React Native does: a drawRect view would paint backgroundColor into contents the radii don't clip.
  layer.backgroundColor = style.backgroundColor == 0 ? nil : FLMColor(style.backgroundColor).CGColor;
  view.alpha = style.opacity;
  layer.borderWidth = style.borderWidth;
  layer.borderColor = style.borderWidth > 0 ? FLMColor(style.borderColor).CGColor : nil;
  [[FLMSideBorders of:layer] removeFromSuperlayer];
  FLMSetRadii(view, style.radii);
  // React Native's iOS shadow: the color's alpha scales shadowOpacity.
  const CGFloat shadowAlpha = ((style.shadowColor >> 24) & 0xFF) / 255.0;
  layer.shadowColor = [FLMColor(style.shadowColor) colorWithAlphaComponent:1].CGColor;
  layer.shadowOpacity = shadowAlpha * style.shadowOpacity;
  layer.shadowRadius = style.shadowRadius;
  layer.shadowOffset = CGSizeMake(style.shadowOffsetX, style.shadowOffsetY);
  view.opaqueShadow = ((style.backgroundColor >> 24) & 0xFF) == 0xFF;
  [view setNeedsLayout];
}

void FLMCellViews::sides(flume::ViewHandle handle, const flume::SidesSpec &sides)
{
  UIView *view = FLMUIView(handle);
  if (![view conformsToProtocol:@protocol(FLMShaped)]) {
    return;
  }
  FLMShow(view, ^{
    FLMSideBorders *borders = [FLMSideBorders layer];
    borders.sides = sides;
    // Under what is inside the box, and over a native view, which fills it.
    borders.zPosition = [view isKindOfClass:FLMNativeView.class] ? FLT_MAX : -1;
    [view.layer addSublayer:borders];
    // Where the box is now, so a box that also changes its size takes the new border along from there.
    [borders placeIn:view.bounds];
    [view setNeedsLayout];
  });
}

void FLMCellViews::viewStyle(flume::ViewHandle handle, const flume::ViewStyleSpec &style)
{
  UIView *view = FLMUIView(handle);
  FLMShow(view, ^{
    FLMApplyStyle(view, style);
  });
}

void FLMCellViews::text(flume::ViewHandle handle, const flume::TextSpec &text, float insetLeft, float insetTop, float insetRight)
{
  UIView *view = FLMUIView(handle);
  if (![view isKindOfClass:FLMTextView.class]) {
    return;
  }
  [(FLMTextView *)view setText:FLMAttributedString(text.text, FLMTextStyleOf(text), RCTFontSizeMultiplier())
                         lines:text.numberOfLines
                      maxWidth:text.maxWidth
                         insets:UIEdgeInsetsMake(insetTop, insetLeft, 0, insetRight)];
}

void FLMCellViews::image(flume::ViewHandle handle, const flume::ImageSpec &image)
{
  UIView *view = FLMUIView(handle);
  if ([view isKindOfClass:FLMImageView.class]) {
    [(FLMImageView *)view setSpec:image];
  }
}

void FLMCellViews::imageInsets(flume::ViewHandle handle, float left, float top, float right, float bottom)
{
  UIView *view = FLMUIView(handle);
  if ([view isKindOfClass:FLMImageView.class]) {
    [(FLMImageView *)view setInsets:UIEdgeInsetsMake(top, left, bottom, right)];
  }
}

void FLMCellViews::pressable(flume::ViewHandle handle, const std::string &pressId, float pressedOpacity,
                             const std::array<float, 4> &hitSlop, bool takesLong)
{
  UIView *view = FLMUIView(handle);
  if (view == root_) {
    NSString *next = pressId.empty() ? nil : @(pressId.c_str());
    if (rowPressId != next && ![rowPressId isEqualToString:next] && endRowPress != nil) {
      endRowPress();
    }
    rowPressId = next;
    rowRules = {};
    rowPressedOpacity = pressedOpacity;
    rowTakesLong = takesLong;
    return;
  }
  if ([view isKindOfClass:FLMPressableView.class]) {
    FLMPressableView *pressable = (FLMPressableView *)view;
    pressable.pressId = @(pressId.c_str());
    pressable.pressedOpacity = pressedOpacity;
    pressable.hitSlop = UIEdgeInsetsMake(hitSlop[0], hitSlop[3], hitSlop[2], hitSlop[1]);
    pressable.takesLong = takesLong;
    pressable.rules = {};
  }
}

void FLMCellViews::pressRules(flume::ViewHandle handle, int link, const flume::PressRules &rules)
{
  UIView *view = FLMUIView(handle);
  if (view == root_) {
    rowRules = rules;
  } else if ([view isKindOfClass:FLMPressableView.class]) {
    ((FLMPressableView *)view).rules = rules;
  } else if ([view isKindOfClass:FLMTextView.class]) {
    [(FLMTextView *)view setRules:rules ofLink:link];
  }
}

void FLMCellViews::native(flume::ViewHandle handle, const std::string &name, const flume::Value &props)
{
  UIView *view = FLMUIView(handle);
  if ([view isKindOfClass:FLMNativeView.class]) {
    [(FLMNativeView *)view showName:name props:props source:nativeSource];
  }
}

void FLMCellViews::part(flume::ViewHandle handle, int part)
{
  UIView *view = FLMUIView(handle);
  if ([view isKindOfClass:FLMPartBox.class]) {
    ((FLMPartBox *)view).part = part;
  }
}

void FLMCellViews::layout(const std::string &layoutId, const std::array<float, 4> &frame)
{
  if (onLayout != nil) {
    onLayout(@(layoutId.c_str()), CGRectMake(frame[0], frame[1], frame[2], frame[3]));
  }
}

void FLMCellViews::textLinks(flume::ViewHandle handle, const std::vector<flume::TextLink> &links)
{
  UIView *view = FLMUIView(handle);
  if ([view isKindOfClass:FLMTextView.class]) {
    [(FLMTextView *)view setLinks:links];
  }
}

void FLMCellViews::textLines(const std::string &linesId, const std::vector<float> &lines)
{
  if (onTextLines != nil) {
    onTextLines(@(linesId.c_str()), lines);
  }
}

void FLMCellViews::accessibility(flume::ViewHandle handle, const std::optional<std::string> &label, const flume::Access &access)
{
  UIView *view = FLMUIView(handle);
  view.accessibilityLabel = label ? @(label->c_str()) : nil;
  view.accessibilityIdentifier = access.testID.empty() ? nil : @(access.testID.c_str());
  view.accessibilityIgnoresInvertColors = access.ignoresInvertColors;
  view.accessibilityElementsHidden = access.hidden;
  view.accessibilityHint = access.hint.empty() ? nil : @(access.hint.c_str());
  UIAccessibilityTraits traits = FLMTraits(access);
  if ([view isKindOfClass:FLMTextView.class]) {
    traits |= UIAccessibilityTraitStaticText;
  } else if ([view isKindOfClass:FLMImageView.class] && access.role.empty()) {
    traits |= UIAccessibilityTraitImage;
  }
  view.accessibilityTraits = traits;
  view.accessibilityValue = FLMSpokenState(access, traits);
  // Without accessible a reused view goes back to its own default, as Android's AUTO does.
  view.isAccessibilityElement = !access.hidden && access.accessible.value_or(
      [view isKindOfClass:[FLMPressableView class]] || [view isKindOfClass:[FLMTextView class]]);
}
