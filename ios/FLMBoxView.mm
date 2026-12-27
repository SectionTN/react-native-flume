#import "FLMBoxView.h"

#import "FLMPartBox.h"
#import "FLMSlotView.h"
#import "FLMTextView.h"

#include <algorithm>

static BOOL FLMUniformRadii(const std::array<float, 4> &radii, CGFloat *radius)
{
  float value = 0;
  for (float r : radii) {
    if (r == 0) {
      continue;
    }
    if (value != 0 && r != value) {
      return NO;
    }
    value = r;
  }
  *radius = value;
  return YES;
}

static UIBezierPath *FLMRoundedPath(CGRect rect, const std::array<float, 4> &radii)
{
  const CGFloat limit = std::min(rect.size.width, rect.size.height) / 2;
  const CGFloat tl = std::min<CGFloat>(radii[0], limit);
  const CGFloat tr = std::min<CGFloat>(radii[1], limit);
  const CGFloat br = std::min<CGFloat>(radii[2], limit);
  const CGFloat bl = std::min<CGFloat>(radii[3], limit);
  UIBezierPath *path = [UIBezierPath bezierPath];
  [path moveToPoint:CGPointMake(CGRectGetMinX(rect) + tl, CGRectGetMinY(rect))];
  [path addLineToPoint:CGPointMake(CGRectGetMaxX(rect) - tr, CGRectGetMinY(rect))];
  [path addArcWithCenter:CGPointMake(CGRectGetMaxX(rect) - tr, CGRectGetMinY(rect) + tr)
                  radius:tr startAngle:-M_PI_2 endAngle:0 clockwise:YES];
  [path addLineToPoint:CGPointMake(CGRectGetMaxX(rect), CGRectGetMaxY(rect) - br)];
  [path addArcWithCenter:CGPointMake(CGRectGetMaxX(rect) - br, CGRectGetMaxY(rect) - br)
                  radius:br startAngle:0 endAngle:M_PI_2 clockwise:YES];
  [path addLineToPoint:CGPointMake(CGRectGetMinX(rect) + bl, CGRectGetMaxY(rect))];
  [path addArcWithCenter:CGPointMake(CGRectGetMinX(rect) + bl, CGRectGetMaxY(rect) - bl)
                  radius:bl startAngle:M_PI_2 endAngle:M_PI clockwise:YES];
  [path addLineToPoint:CGPointMake(CGRectGetMinX(rect), CGRectGetMinY(rect) + tl)];
  [path addArcWithCenter:CGPointMake(CGRectGetMinX(rect) + tl, CGRectGetMinY(rect) + tl)
                  radius:tl startAngle:M_PI endAngle:3 * M_PI_2 clockwise:YES];
  [path closePath];
  return path;
}

static NSString *const kFLMBorderLayer = @"FLMBorder";

static CAShapeLayer *FLMBorderOf(CALayer *layer)
{
  for (CALayer *sublayer in layer.sublayers) {
    if ([sublayer.name isEqualToString:kFLMBorderLayer]) {
      return (CAShapeLayer *)sublayer;
    }
  }
  return nil;
}

void FLMSetRadii(UIView<FLMShaped> *view, const std::array<float, 4> &radii)
{
  CALayer *layer = view.layer;
  view.radii = radii;
  CGFloat radius = 0;
  CAShapeLayer *border = FLMBorderOf(layer);
  if (FLMUniformRadii(radii, &radius)) {
    [border removeFromSuperlayer];
    layer.mask = nil;
    layer.cornerRadius = radius;
    CACornerMask corners = 0;
    if (radii[0] > 0) corners |= kCALayerMinXMinYCorner;
    if (radii[1] > 0) corners |= kCALayerMaxXMinYCorner;
    if (radii[2] > 0) corners |= kCALayerMaxXMaxYCorner;
    if (radii[3] > 0) corners |= kCALayerMinXMaxYCorner;
    layer.maskedCorners = radius > 0 ? corners : (kCALayerMinXMinYCorner | kCALayerMaxXMinYCorner |
                                                  kCALayerMaxXMaxYCorner | kCALayerMinXMaxYCorner);
  } else {
    layer.cornerRadius = 0;
    // The corner mask would cut the layer's rectangular border, so the border the style just set is stroked along the shape.
    if (layer.borderWidth > 0) {
      if (border == nil) {
        border = [CAShapeLayer layer];
        border.name = kFLMBorderLayer;
        border.fillColor = nil;
        border.zPosition = FLT_MAX;
        [layer addSublayer:border];
      }
      border.lineWidth = layer.borderWidth;
      border.strokeColor = layer.borderColor;
      layer.borderWidth = 0;
    } else {
      [border removeFromSuperlayer];
    }
  }
  [view setNeedsLayout];
}

void FLMLayoutShape(UIView<FLMShaped> *view)
{
  const std::array<float, 4> radii = view.radii;
  CGFloat radius = 0;
  if (!FLMUniformRadii(radii, &radius)) {
    CAShapeLayer *mask = [view.layer.mask isKindOfClass:CAShapeLayer.class] ? (CAShapeLayer *)view.layer.mask
                                                                             : [CAShapeLayer layer];
    mask.path = FLMRoundedPath(view.bounds, radii).CGPath;
    view.layer.mask = mask;
    CAShapeLayer *border = FLMBorderOf(view.layer);
    if (border != nil) {
      // The stroke's center line runs half its width inside the edge, on radii that much smaller.
      const CGFloat inset = border.lineWidth / 2;
      std::array<float, 4> inner = radii;
      for (float &r : inner) {
        r = std::max<float>(0, r - static_cast<float>(inset));
      }
      [CATransaction begin];
      [CATransaction setDisableActions:YES];
      border.frame = view.layer.bounds;
      border.path = FLMRoundedPath(CGRectInset(view.bounds, inset, inset), inner).CGPath;
      [CATransaction commit];
    }
  }
  if (view.layer.shadowOpacity > 0 && view.opaqueShadow) {
    view.layer.shadowPath = FLMRoundedPath(view.bounds, radii).CGPath;
  } else {
    view.layer.shadowPath = nil;
  }
}

@implementation FLMBoxView

- (void)layoutSubviews
{
  [super layoutSubviews];
  FLMLayoutShape(self);
}

// Without a label of its own a view VoiceOver stops at reads as the texts inside it, as React Native's iOS views do.
- (NSString *)accessibilityLabel
{
  NSString *label = [super accessibilityLabel];
  if (label != nil || !self.isAccessibilityElement) {
    return label;
  }
  NSMutableArray<NSString *> *texts = [NSMutableArray array];
  [self collectTexts:self into:texts];
  return texts.count > 0 ? [texts componentsJoinedByString:@" "] : nil;
}

- (void)collectTexts:(UIView *)view into:(NSMutableArray<NSString *> *)texts
{
  for (UIView *child in view.subviews) {
    if ([child isKindOfClass:FLMTextView.class]) {
      NSString *text = child.accessibilityLabel;
      if (text.length > 0) {
        [texts addObject:text];
      }
    } else if ([child isKindOfClass:FLMPartBox.class]) {
      NSString *text = ((FLMPartBox *)child).view.accessibilityLabel;
      if (text.length > 0) {
        [texts addObject:text];
      }
    } else {
      [self collectTexts:child into:texts];
    }
  }
}

@end
