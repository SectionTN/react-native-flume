#import <UIKit/UIKit.h>

// A data row's cell, worklet or React: draws the separator line its layout attributes place after it.
@interface FLMRowCell : UICollectionViewCell

// The list around it is mirrored, so the row is mirrored back.
@property (nonatomic) BOOL mirrored;

@end
