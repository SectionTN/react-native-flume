#import "FLMRowParts.h"

// No row has this view type, so rows and parts never trade slots.
static constexpr flume::SlotGroup kFLMPartGroup{-2};

@implementation FLMRowParts {
  FLMSlots *_slots;
  int (^_nextOwner)(void);
  void (^_onChange)(void);
}

- (instancetype)initWithSlots:(FLMSlots *)slots
                    nextOwner:(int (^)(void))nextOwner
                     onChange:(void (^)(void))onChange
{
  if (self = [super init]) {
    _slots = slots;
    _nextOwner = [nextOwner copy];
    _onChange = [onChange copy];
  }
  return self;
}

- (FLMPartBox *)newBox
{
  FLMPartBox *box = [FLMPartBox new];
  box.owner = _nextOwner();
  return box;
}

- (void)show:(FLMPartBox *)box key:(const std::string &)key index:(int)index
{
  const int kind = flume::kSlotPart + box.part;
  // UIKit still holds a row's old cell while a new one binds, after a change of type for one, and the new one takes the part.
  UICollectionViewCell *cell = box.cell;
  for (int slot : [_slots pool].slotsFor(kind, key)) {
    FLMPartBox *holder = [_slots boxForSlot:slot];
    if (holder != nil && holder != box && holder.cell != cell) {
      [_slots releaseCell:holder];
    }
  }
  [_slots bindCell:box group:kFLMPartGroup kind:kind key:@(key.c_str()) index:index];
  [self placeChanged:box];
  _onChange();
}

- (void)placeChanged:(FLMPartBox *)box
{
  if (box.slot == 0) {
    return;
  }
  const CGSize place = box.bounds.size;
  [_slots pool].setPlace(box.slot, static_cast<float>(place.width), static_cast<float>(place.height));
  _onChange();
}

- (void)drop:(FLMPartBox *)box
{
  if (box.slot != 0) {
    [_slots dropCell:box];
    _onChange();
  }
}

- (void)release:(FLMPartBox *)box
{
  if (box.slot != 0) {
    [_slots releaseCell:box];
    _onChange();
  }
}

@end
