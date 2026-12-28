#import "FLMRowCell.h"

#import "FLMLayoutAttributes.h"

@implementation FLMRowCell {
  UIView *_separator;  // on the cell itself: the row owns contentView's subviews
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    _separator = [UIView new];
    _separator.userInteractionEnabled = NO;
    _separator.hidden = YES;
    [self insertSubview:_separator aboveSubview:self.contentView];
  }
  return self;
}

- (void)prepareForReuse
{
  [super prepareForReuse];
  self.hidden = NO;
}

- (void)setMirrored:(BOOL)mirrored
{
  if (_mirrored == mirrored) {
    return;
  }
  _mirrored = mirrored;
  self.contentView.transform = mirrored ? CGAffineTransformMakeScale(-1, 1) : CGAffineTransformIdentity;
}

- (void)applyLayoutAttributes:(UICollectionViewLayoutAttributes *)layoutAttributes
{
  [super applyLayoutAttributes:layoutAttributes];
  FLMLayoutAttributes *attributes =
      [layoutAttributes isKindOfClass:FLMLayoutAttributes.class] ? (FLMLayoutAttributes *)layoutAttributes : nil;
  const CGRect frame = attributes != nil ? attributes.separatorFrame : CGRectZero;
  const BOOL shown = !CGRectIsEmpty(frame) && attributes.separatorColor != nil;
  void (^place)(void) = ^{
    self->_separator.frame = frame;
    self->_separator.backgroundColor = attributes.separatorColor;
  };
  // A batch update applies these inside its animation, where a new line would grow from the corner.
  if (shown && !_separator.hidden) {
    place();
  } else {
    [UIView performWithoutAnimation:place];
  }
  _separator.hidden = !shown;
}

@end
