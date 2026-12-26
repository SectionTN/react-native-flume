#import "FLMRowCell.h"

@class FLMNativeSource;

// A worklet cell: binds through the engine into its own view tree and sizes itself from the bound root.
@interface FLMCell : FLMRowCell

@property (nonatomic) int holderId;
// The list's, which makes the native views of its rows.
@property (nonatomic, strong) FLMNativeSource *nativeSource;
// A grid cell: a root shorter than the cell is laid out again at the cell's length, as a FlatList row stretches it.
@property (nonatomic) BOOL stretches;
// The bound row's own length along the scroll axis.
@property (nonatomic, readonly) CGFloat length;
@property (nonatomic, copy) void (^onPress)(FLMCell *cell, NSString *pressId, BOOL longPress);

- (BOOL)bindStore:(int)storeId index:(NSInteger)index width:(CGFloat)width height:(CGFloat)height horizontal:(BOOL)horizontal;

@end
