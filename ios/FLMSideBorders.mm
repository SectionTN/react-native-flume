#import "FLMSideBorders.h"

#import "FLMBoxView.h"
#import "FLMColor.h"

#include <algorithm>
#include <vector>

// How far a curve's handles reach to follow a quarter of an ellipse.
static const CGFloat kArc = 0.5522847498;

// Corners start at the top left, each with its own reach along both axes.
static void FLMAddRound(CGMutablePathRef path, CGRect r, const std::array<CGSize, 4> &c)
{
  const CGFloat l = CGRectGetMinX(r), t = CGRectGetMinY(r), e = CGRectGetMaxX(r), b = CGRectGetMaxY(r);
  const CGFloat k = 1 - kArc;
  CGPathMoveToPoint(path, nil, l + c[0].width, t);
  CGPathAddLineToPoint(path, nil, e - c[1].width, t);
  CGPathAddCurveToPoint(path, nil, e - c[1].width * k, t, e, t + c[1].height * k, e, t + c[1].height);
  CGPathAddLineToPoint(path, nil, e, b - c[2].height);
  CGPathAddCurveToPoint(path, nil, e, b - c[2].height * k, e - c[2].width * k, b, e - c[2].width, b);
  CGPathAddLineToPoint(path, nil, l + c[3].width, b);
  CGPathAddCurveToPoint(path, nil, l + c[3].width * k, b, l, b - c[3].height * k, l, b - c[3].height);
  CGPathAddLineToPoint(path, nil, l, t + c[0].height);
  CGPathAddCurveToPoint(path, nil, l, t + c[0].height * k, l + c[0].width * k, t, l + c[0].width, t);
  CGPathCloseSubpath(path);
}

// Two sides meet along the line from the outer corner through the inner one, which goes on into the curve of a round corner.
static std::array<CGPoint, 4> FLMShareOf(size_t side, const std::array<float, 4> &w, CGSize box)
{
  const bool flat = side % 2 == 0;
  const CGFloat across = flat ? box.height : box.width;
  const CGFloat along = flat ? box.width : box.height;
  const CGFloat besides = w[(side + 1) % 4] + w[(side + 3) % 4];
  // How deep it goes, as a part of the side's width: to the share across from it, or to where the lines at its ends meet.
  // A box of nothing but borders is how a triangle is drawn.
  const CGFloat deep = std::min<CGFloat>(across / (w[side] + w[(side + 2) % 4]), besides > 0 ? along / besides : CGFLOAT_MAX);
  const std::array<CGPoint, 4> corners{CGPointZero, CGPointMake(box.width, 0), CGPointMake(box.width, box.height), CGPointMake(0, box.height)};
  const std::array<CGPoint, 4> inward{CGPointMake(w[3], w[0]), CGPointMake(-w[1], w[0]), CGPointMake(-w[1], -w[2]), CGPointMake(w[3], -w[2])};
  const auto into = [&](size_t corner) {
    return CGPointMake(corners[corner].x + inward[corner].x * deep, corners[corner].y + inward[corner].y * deep);
  };
  const size_t next = (side + 1) % 4;
  return {corners[side], corners[next], into(next), into(side)};
}

@implementation FLMSideBorders {
  NSMutableArray<CAShapeLayer *> *_shapes;  // one for each color
}

+ (FLMSideBorders *)of:(CALayer *)box
{
  for (CALayer *layer in box.sublayers) {
    if ([layer isKindOfClass:FLMSideBorders.class]) {
      return (FLMSideBorders *)layer;
    }
  }
  return nil;
}

// Each color has a layer with the ring of the border, cut to the share of its side.
- (void)placeIn:(CGRect)bounds
{
  const auto &w = _sides.widths;
  const auto &color = _sides.colors;
  const CGRect inner = CGRectMake(w[3], w[0], std::max<CGFloat>(0, bounds.size.width - w[3] - w[1]),
                                  std::max<CGFloat>(0, bounds.size.height - w[0] - w[2]));
  const std::array<float, 4> radii = FLMFittingRadii(_sides.radii, bounds.size);
  std::array<CGSize, 4> outside, inside;
  for (size_t i = 0; i < 4; i++) {
    const CGFloat r = radii[i];
    // Inside, a corner is rounder along the thinner of its two sides, as in CSS.
    const CGFloat beside = i == 0 || i == 3 ? w[3] : w[1];
    const CGFloat across = i < 2 ? w[0] : w[2];
    outside[i] = CGSizeMake(r, r);
    inside[i] = CGSizeMake(std::max<CGFloat>(0, r - beside), std::max<CGFloat>(0, r - across));
  }
  CGMutablePathRef ring = CGPathCreateMutable();
  FLMAddRound(ring, bounds, outside);
  if (inner.size.width > 0 && inner.size.height > 0) {
    FLMAddRound(ring, inner, inside);
  }
  std::vector<size_t> drawn;
  for (size_t i = 0; i < 4; i++) {
    if (w[i] > 0) {
      drawn.push_back(i);
    }
  }
  const bool oneColor = std::all_of(drawn.begin(), drawn.end(), [&](size_t i) { return color[i] == color[drawn[0]]; });
  if (_shapes == nil) {
    _shapes = [NSMutableArray array];
    for (size_t k = 0; k < (oneColor ? std::min<size_t>(1, drawn.size()) : drawn.size()); k++) {
      CAShapeLayer *shape = [CAShapeLayer layer];
      shape.fillRule = kCAFillRuleEvenOdd;
      shape.fillColor = FLMColor(color[drawn[k]]).CGColor;
      shape.mask = oneColor ? nil : [CAShapeLayer layer];
      [self addSublayer:shape];
      [_shapes addObject:shape];
    }
  }
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.frame = bounds;
  for (size_t k = 0; k < _shapes.count; k++) {
    [self give:_shapes[k] path:ring in:bounds];
    if (!oneColor) {
      const std::array<CGPoint, 4> share = FLMShareOf(drawn[k], w, bounds.size);
      CGMutablePathRef cut = CGPathCreateMutable();
      CGPathAddLines(cut, nil, share.data(), 4);
      CGPathCloseSubpath(cut);
      [self give:(CAShapeLayer *)_shapes[k].mask path:cut in:bounds];
      CGPathRelease(cut);
    }
  }
  [CATransaction commit];
  CGPathRelease(ring);
}

// A box that grows with an animation takes its border along, in the same time and on the same curve.
- (void)give:(CAShapeLayer *)shape path:(CGPathRef)path in:(CGRect)bounds
{
  CAAnimation *growing = [self.superlayer animationForKey:@"bounds.size"] ?: [self.superlayer animationForKey:@"bounds"];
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
  shape.frame = bounds;
  shape.path = path;
}

@end
