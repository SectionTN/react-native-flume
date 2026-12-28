#import <UIKit/UIKit.h>

// The list's collection view: reports each layout pass, scrolling included, and each new touch before UIKit acts on it.
@interface FLMCollectionView : UICollectionView

@property (nonatomic, copy, nullable) void (^didLayout)(void);
@property (nonatomic, copy, nullable) BOOL (^touchDown)(UIView *_Nullable hit);  // whether it stops the list
@property (nonatomic, readonly) BOOL stopping;  // the last touch stopped the list, so it presses nothing
@property (nonatomic, copy, nullable) BOOL (^keepsStill)(void);  // the list stays on its card, whatever animates around it
// Runs a move of the rows. In a rotation's animation the card would fade in, or slide in from where it was.
- (void)placeRows:(void (NS_NOESCAPE ^)(void))place;
@property (nonatomic, readonly) BOOL layingOut;  // in a layout pass or a resize, where the offset moves to keep rows in place

@end
