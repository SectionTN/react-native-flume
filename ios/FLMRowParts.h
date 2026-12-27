#import <UIKit/UIKit.h>

#import "FLMPartBox.h"
#import "FLMSlots.h"

#include <string>

NS_ASSUME_NONNULL_BEGIN

// The React parts of one list's worklet rows. Each has a slot of the pool, as a React row does.
@interface FLMRowParts : NSObject

// nextOwner gives a holder id, onChange runs when the slot table may have changed.
- (instancetype)initWithSlots:(FLMSlots *)slots
                    nextOwner:(int (^)(void))nextOwner
                     onChange:(void (^)(void))onChange;

- (FLMPartBox *)newBox;
- (void)show:(FLMPartBox *)box key:(const std::string &)key index:(int)index;  // for the place the box has now
- (void)placeChanged:(FLMPartBox *)box;
- (void)release:(FLMPartBox *)box;
- (void)drop:(FLMPartBox *)box;  // the row it is in no longer has the part

@end

NS_ASSUME_NONNULL_END
