#import "FLMBoxView.h"

#import "FLMNativeView.h"
#import "FLMPartBox.h"
#import "FLMSideBorders.h"
#import "FLMSlotView.h"
#import "FLMTextView.h"

#include <algorithm>
#include <cmath>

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

std::array<float, 4> FLMFittingRadii(const std::array<float, 4> &radii, CGSize size)
{
  CGFloat fits = 1;
  for (size_t i = 0; i < 4; i++) {
    const CGFloat both = radii[i] + radii[(i + 1) % 4];
    if (both > 0) {
      fits = std::min(fits, (i % 2 == 0 ? size.width : size.height) / both);
    }
  }
  std::array<float, 4> fitting = radii;
  for (float &r : fitting) {
    r *= fits;
  }
  return fitting;
}

static UIBezierPath *FLMRoundedPath(CGRect rect, const std::array<float, 4> &wanted)
{
  const std::array<float, 4> radii = FLMFittingRadii(wanted, rect.size);
  const CGFloat tl = radii[0];
  const CGFloat tr = radii[1];
  const CGFloat br = radii[2];
  const CGFloat bl = radii[3];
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

static NSString *const kFLMFillLayer = @"FLMFill";

static __kindof CALayer *FLMLayerNamed(NSString *name, CALayer *layer)
{
  for (CALayer *sublayer in layer.sublayers) {
    if ([sublayer.name isEqualToString:name]) {
      return sublayer;
    }
  }
  return nil;
}

BOOL FLMChangesSize(CALayer *layer)
{
  for (NSString *key in layer.animationKeys) {
    if ([key hasPrefix:@"bounds"]) {
      return YES;
    }
  }
  return NO;
}

void FLMFollowSize(CALayer *layer, CALayer *box)
{
  for (NSString *key in layer.animationKeys) {
    if ([key hasPrefix:@"bounds"] && [box animationForKey:key] == nil) {
      [layer removeAnimationForKey:key];
    }
  }
  for (NSString *key in box.animationKeys) {
    if ([key hasPrefix:@"bounds"]) {
      CAAnimation *along = [[box animationForKey:key] copy];
      along.delegate = nil;
      [layer addAnimation:along forKey:key];
    }
  }
}

// Drawn once for all the boxes that look the same, as the bubbles of a chat do.
static UIImage *FLMFillPicture(CGSize size, const std::array<float, 4> &radii, CGColorRef color)
{
  static NSCache<NSString *, UIImage *> *pictures;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    pictures = [NSCache new];
    pictures.countLimit = 64;
  });
  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat preferredFormat];
  NSMutableString *key = [NSMutableString stringWithFormat:@"%g %g %g %g %g %@", radii[0], radii[1], radii[2], radii[3],
                                                           format.scale, CGColorSpaceGetName(CGColorGetColorSpace(color))];
  for (size_t i = 0; i < CGColorGetNumberOfComponents(color); i++) {
    [key appendFormat:@" %g", CGColorGetComponents(color)[i]];
  }
  UIImage *picture = [pictures objectForKey:key];
  if (picture == nil) {
    const std::array<float, 4> corners = radii;
    picture = [[[UIGraphicsImageRenderer alloc] initWithSize:size format:format]
        imageWithActions:^(UIGraphicsImageRendererContext *context) {
          [[UIColor colorWithCGColor:color] setFill];
          [FLMRoundedPath(CGRectMake(0, 0, size.width, size.height), corners) fill];
        }];
    [pictures setObject:picture forKey:key];
  }
  return picture;
}

// A box with differing corners as a small picture whose middle stretches. Unlike a path it can take every animation of the box
// along, also those of a box that changes its size again before the last change has ended.
@interface FLMFillLayer : CALayer
@property (nonatomic, strong) id color;  // a CGColor
- (void)fit:(const std::array<float, 4> &)radii to:(CALayer *)box;
@end

@implementation FLMFillLayer {
  std::array<float, 4> _drawn;
  id _drawnColor;
}

- (id<CAAction>)actionForKey:(NSString *)event
{
  return nil;
}

- (void)fit:(const std::array<float, 4> &)radii to:(CALayer *)box
{
  self.anchorPoint = CGPointZero;
  self.position = CGPointZero;
  self.bounds = box.bounds;
  FLMFollowSize(self, box);
  const std::array<float, 4> fitting = FLMFittingRadii(radii, box.bounds.size);
  if (_drawnColor != nil && fitting == _drawn && CFEqual((__bridge CFTypeRef)_drawnColor, (__bridge CFTypeRef)_color)) {
    return;
  }
  _drawn = fitting;
  _drawnColor = _color;
  // Whole points around a middle of one, so the edges stay sharp.
  const CGFloat left = std::ceil(std::max(fitting[0], fitting[3]));
  const CGFloat right = std::ceil(std::max(fitting[1], fitting[2]));
  const CGFloat top = std::ceil(std::max(fitting[0], fitting[1]));
  const CGFloat bottom = std::ceil(std::max(fitting[2], fitting[3]));
  const CGSize size = CGSizeMake(left + 1 + right, top + 1 + bottom);
  UIImage *picture = FLMFillPicture(size, fitting, (__bridge CGColorRef)_color);
  self.contents = (__bridge id)picture.CGImage;
  self.contentsScale = picture.scale;
  self.contentsCenter = CGRectMake(left / size.width, top / size.height, 1 / size.width, 1 / size.height);
}

@end

// A box that draws nothing itself but its background and border, so what is inside it can show past its shape. The others
// draw into their own layer or fill it, and only a mask rounds that.
static BOOL FLMIsPlainBox(UIView *view)
{
  return [view isKindOfClass:FLMBoxView.class] && ![view isKindOfClass:FLMTextView.class] && ![view isKindOfClass:FLMNativeView.class];
}

void FLMSetRadii(UIView<FLMShaped> *view, const std::array<float, 4> &radii)
{
  CALayer *layer = view.layer;
  view.radii = radii;
  // The style has just given the layer its background, which the shape takes over while the corners stay different.
  FLMFillLayer *fill = FLMLayerNamed(kFLMFillLayer, layer);
  CGFloat radius = 0;
  CAShapeLayer *border = FLMLayerNamed(kFLMBorderLayer, layer);
  if (FLMUniformRadii(radii, &radius)) {
    [border removeFromSuperlayer];
    [fill removeFromSuperlayer];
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
    if (fill != nil) {
      fill.color = (__bridge id)layer.backgroundColor;
      layer.backgroundColor = nil;
    }
    layer.cornerRadius = 0;
    // The corner mask would cut the layer's rectangular border, so the border the style just set is stroked along the shape.
    if (layer.borderWidth > 0) {
      if (border == nil) {
        border = [CAShapeLayer layer];
        border.name = kFLMBorderLayer;
        border.fillColor = nil;
        // Over what fills the view, and under the views in a box, as in React Native.
        border.zPosition = FLMIsPlainBox(view) ? -1023 : FLT_MAX;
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

void FLMSetPath(CAShapeLayer *shape, CGPathRef path, CALayer *box)
{
  // The newest one, when the box changed its size again before the last change has ended.
  CAAnimation *growing = nil;
  for (NSString *key in box.animationKeys) {
    if ([key hasPrefix:@"bounds"]) {
      growing = [box animationForKey:key];
    }
  }
  if (growing != nil && shape.path != nil && !CGPathEqualToPath(shape.path, path)) {
    // The same animation with another thing to move, so its spring or curve is the same too.
    CABasicAnimation *along = [growing isKindOfClass:CABasicAnimation.class] ? [growing copy] : [CABasicAnimation animation];
    along.keyPath = @"path";
    along.additive = NO;
    along.delegate = nil;
    along.fromValue = (__bridge id)(((CAShapeLayer *)shape.presentationLayer).path ?: shape.path);
    along.byValue = nil;
    along.toValue = (__bridge id)path;
    [shape addAnimation:along forKey:@"path"];
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  shape.frame = box.bounds;
  shape.path = path;
  [CATransaction commit];
}

// Gives a layer a shape that its corner radius cannot, or takes it away again.
static void FLMShape(UIView<FLMShaped> *view, BOOL shaped)
{
  CALayer *layer = view.layer;
  const BOOL plain = FLMIsPlainBox(view);
  FLMFillLayer *fill = FLMLayerNamed(kFLMFillLayer, layer);
  if (plain && shaped && fill == nil && layer.backgroundColor != nil) {
    fill = [FLMFillLayer layer];
    fill.name = kFLMFillLayer;
    fill.color = (__bridge id)layer.backgroundColor;
    // Under the border of one side, which is at -1, and all that is inside the box.
    fill.zPosition = -1024;
    [layer insertSublayer:fill atIndex:0];
    layer.backgroundColor = nil;
  } else if (!shaped && fill != nil) {
    layer.backgroundColor = (__bridge CGColorRef)fill.color;
    [fill removeFromSuperlayer];
    fill = nil;
  }
  if (fill.color == nil) {
    [fill removeFromSuperlayer];
  } else {
    [fill fit:view.radii to:layer];
  }
  if (!shaped || (plain && !view.clipsToBounds)) {
    layer.mask = nil;
    return;
  }
  FLMFillLayer *mask = [layer.mask isKindOfClass:FLMFillLayer.class] ? (FLMFillLayer *)layer.mask : [FLMFillLayer layer];
  mask.color = (__bridge id)UIColor.blackColor.CGColor;
  [mask fit:view.radii to:layer];
  layer.mask = mask;
}

void FLMLayoutShape(UIView<FLMShaped> *view)
{
  const std::array<float, 4> radii = view.radii;
  CGFloat radius = 0;
  if (!FLMUniformRadii(radii, &radius)) {
    FLMShape(view, YES);
    CAShapeLayer *border = FLMLayerNamed(kFLMBorderLayer, view.layer);
    if (border != nil) {
      // The stroke's center line runs half its width inside the edge, on radii that much smaller.
      const CGFloat inset = border.lineWidth / 2;
      std::array<float, 4> inner = radii;
      for (float &r : inner) {
        r = std::max<float>(0, r - static_cast<float>(inset));
      }
      FLMSetPath(border, FLMRoundedPath(CGRectInset(view.bounds, inset, inset), inner).CGPath, view.layer);
    }
  } else if (radius > 0 && std::find(radii.begin(), radii.end(), 0.f) != radii.end()) {
    // A layer pinches its box when only some corners are round and rounder than half of it, so a mask rounds that one. A mask
    // would cut a shadow and a border of the layer, and those keep a smaller radius.
    const CGFloat half = std::min(view.bounds.size.width, view.bounds.size.height) / 2;
    const BOOL masked = radius > half && view.layer.shadowOpacity == 0 && view.layer.borderWidth == 0;
    FLMShape(view, masked);
    view.layer.cornerRadius = masked ? 0 : std::min(radius, half);
  }
  [[FLMSideBorders of:view.layer] placeIn:view.bounds];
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
  return texts.count > 0 ? [texts componentsJoinedByString:@", "] : nil;
}

- (void)collectTexts:(UIView *)view into:(NSMutableArray<NSString *> *)texts
{
  for (UIView *child in view.subviews) {
    UIView *said = [child isKindOfClass:FLMPartBox.class] ? ((FLMPartBox *)child).view : child;
    NSString *text = said.accessibilityLabel;
    if (text.length > 0) {
      [texts addObject:text];
    } else if (said == child) {
      [self collectTexts:child into:texts];
    }
  }
}

@end
