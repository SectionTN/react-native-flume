#import <UIKit/UIKit.h>

#import "FLMBoxView.h"
#import "FLMSlotCell.h"

NS_ASSUME_NONNULL_BEGIN

// The place of a React part in a worklet row. The children the row gives it stand in until React has rendered the part.
@interface FLMPartBox : FLMBoxView <FLMSlotHolder>

@property (nonatomic) int part;  // the number cellPart gave the component
@property (nonatomic, readonly, nullable) UICollectionViewCell *cell;

@end

// Whether a touch lands on what React drew in a part, which handles it itself.
BOOL FLMTouchesPart(UITouch *touch);
BOOL FLMInPart(UIView *_Nullable hit);

NS_ASSUME_NONNULL_END
