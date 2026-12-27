#import <UIKit/UIKit.h>

#include <array>

// A cell view with corner radii and a shadow that follow its bounds.
@protocol FLMShaped <NSObject>
@property (nonatomic) std::array<float, 4> radii;  // topLeft, topRight, bottomRight, bottomLeft
@property (nonatomic) BOOL opaqueShadow;
@end

// All corners shrink together until two of them fit on a side, as CSS has it.
std::array<float, 4> FLMFittingRadii(const std::array<float, 4> &radii, CGSize size);

// One radius goes through the layer's cornerRadius and maskedCorners, and differing ones through a shape in FLMLayoutShape.
void FLMSetRadii(UIView<FLMShaped> *view, const std::array<float, 4> &radii);

// Refits the shape, its border and the shadow path to the bounds, from layoutSubviews.
void FLMLayoutShape(UIView<FLMShaped> *view);
// Whether a layer is on its way to a new size.
BOOL FLMChangesSize(CALayer *layer);
// Gives a layer that changes its size as much as its box, and whose anchor is its first corner, every such animation of the box.
void FLMFollowSize(CALayer *layer, CALayer *box);
// A box that grows with an animation takes a shape of it along, in the same time and on the same curve.
void FLMSetPath(CAShapeLayer *shape, CGPathRef path, CALayer *box);

@interface FLMBoxView : UIView <FLMShaped>
@property (nonatomic) std::array<float, 4> radii;
@property (nonatomic) BOOL opaqueShadow;
@end
