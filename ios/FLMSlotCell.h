#import "FLMRowCell.h"

@class FLMSlotView;

NS_ASSUME_NONNULL_BEGIN

// What shows a slot's view: the cell of a React row, or the place of a React part in a worklet row.
@protocol FLMSlotHolder <NSObject>

@property (nonatomic) int owner;  // holder id, from FLMView's counter
@property (nonatomic) int slot;   // 0 when it shows nothing
@property (nonatomic, readonly, nullable) FLMSlotView *view;
@property (nonatomic, readonly) UIView *slotParent;  // the view it puts the slot's view in

- (void)show:(nullable FLMSlotView *)view;

@end

// The cell a React row binds: shows its slot's view, or nothing and takes no touch until the slot has mounted.
@interface FLMSlotCell : FLMRowCell <FLMSlotHolder>

@property (nonatomic, copy, nullable) void (^onPrepareForReuse)(FLMSlotCell *cell);

@end

NS_ASSUME_NONNULL_END
