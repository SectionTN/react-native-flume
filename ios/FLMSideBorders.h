#import <QuartzCore/QuartzCore.h>

#include "adapter/CellTree.h"

// A border that differs by side, over the box it belongs to. CALayer only has a border around the whole box.
@interface FLMSideBorders : CALayer

@property (nonatomic) flume::SidesSpec sides;

+ (FLMSideBorders *)of:(CALayer *)box;  // the one in the box, nil without
- (void)placeIn:(CGRect)bounds;

@end
