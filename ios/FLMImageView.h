#import <UIKit/UIKit.h>

#import "FLMBoxView.h"

#include "adapter/CellTree.h"

typedef NS_ENUM(NSInteger, FLMImageStage) {
  FLMImageStageStarted,
  FLMImageStageLoaded,
  FLMImageStageFailed,
};

// A cell image: loads its URI, shows only the image it asked for last, inside its padding and border.
@interface FLMImageView : UIView <FLMShaped>

@property (nonatomic) std::array<float, 4> radii;
@property (nonatomic) BOOL opaqueShadow;
@property (nonatomic, readonly) UIImage *picture;  // nil until it is there

// What becomes of an image with an id, which somebody listens to.
@property (nonatomic, copy) void (^onStage)(NSString *imageId, FLMImageStage stage, CGSize size, NSString *error);
- (void)setSpec:(const flume::ImageSpec &)spec;
- (void)setInsets:(UIEdgeInsets)insets;

@end

// Gives the pictures of a cell to the React row that takes its place. The images of React Native and Expo start empty and load again.
void FLMHandOverPictures(UIView *cell, UIView *row);
