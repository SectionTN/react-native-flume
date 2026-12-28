#import "FLMImageView.h"
#import "FLMPressTouch.h"
#import "FLMRowCell.h"

#include <string>
#include <vector>

@class FLMNativeSource;
@class FLMRowParts;

// A worklet cell: binds through the engine into its own view tree and sizes itself from the bound root.
@interface FLMCell : FLMRowCell <FLMTouched, FLMPressing>

@property (nonatomic) int holderId;
// The list's, which makes the native views of its rows.
@property (nonatomic, strong) FLMNativeSource *nativeSource;
// The list's, which shows the React parts of its rows.
@property (nonatomic, strong) FLMRowParts *rowParts;
// A grid cell: a root shorter than the cell is laid out again at the cell's length, as a FlatList row stretches it.
@property (nonatomic) BOOL stretches;
// The bound row's own length along the scroll axis.
@property (nonatomic, readonly) CGFloat length;
@property (nonatomic, copy) void (^onPress)(FLMCell *cell, NSString *pressId, FLMPressKind kind, FLMPressPlace place, BOOL pressNext);
@property (nonatomic, copy) BOOL (^takesPress)(FLMCell *cell);  // whether the row itself is pressed by a finger on it now
- (void)press;  // the row itself, by a key
// An image of the row that somebody listens to. The row is told by its key, as an image can be there while the row binds.
@property (nonatomic, copy) void (^onImage)(const std::string &key, NSString *imageId, FLMImageStage stage, CGSize size, NSString *error);
// The frame of a view of the row that somebody listens to, in its parent.
@property (nonatomic, copy) void (^onLayout)(const std::string &key, NSString *layoutId, CGRect frame);
// The lines of a text somebody listens to, the 10 numbers of TextLine for each.
@property (nonatomic, copy) void (^onTextLines)(const std::string &key, NSString *linesId, const std::vector<float> &lines);
@property (nonatomic, copy) void (^onPlace)(FLMCell *cell, NSInteger position);  // UIKit gave it a place, in a batch inside its animation

- (BOOL)bindStore:(int)storeId index:(NSInteger)index width:(CGFloat)width height:(CGFloat)height horizontal:(BOOL)horizontal;
@property (nonatomic, readonly) BOOL hasParts;
// Of a cell.pressable that is the row itself, nil for another row.
@property (nonatomic, readonly, copy) NSString *rowPressId;
@property (nonatomic, copy) BOOL (^takesLongPress)(void);  // whether the list listens to one
// The row it shows, for the end of a press whose cell is out of the list by then.
@property (nonatomic, readonly) int boundIndex;
- (const std::string &)key;
- (void)showPartsWithKey:(const std::string &)key index:(int)index;  // of the row it shows, after a bind
- (void)releaseParts;  // out of the list, so React can let go of them

@end
