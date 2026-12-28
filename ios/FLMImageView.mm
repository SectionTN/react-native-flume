#import "FLMImageView.h"

#import <React/RCTConvert.h>
#import <React/RCTViewComponentView.h>

#import "FLMColor.h"
#import "FLMImages.h"

static UIViewContentMode FLMContentMode(int resizeMode)
{
  switch (resizeMode) {
    case 1:
      return UIViewContentModeScaleAspectFit;
    case 2:
      return UIViewContentModeScaleToFill;
    case 3:
      return UIViewContentModeCenter;
    default:
      return UIViewContentModeScaleAspectFill;
  }
}

// The bitmap, rounded at its own radii.
@interface FLMImageContentView : UIImageView <FLMShaped>
@property (nonatomic) std::array<float, 4> radii;
@property (nonatomic) BOOL opaqueShadow;
@end

@implementation FLMImageContentView

- (void)layoutSubviews
{
  [super layoutSubviews];
  FLMLayoutShape(self);
}

@end

// As React Native tells it, not in points.
static CGSize pixelsOf(UIImage *image)
{
  return CGSizeMake(image.size.width * image.scale, image.size.height * image.scale);
}

@implementation FLMImageView {
  FLMImageContentView *_content;
  UIEdgeInsets _insets;
  NSString *_uri;
  NSString *_imageId;
  BOOL _uncut;  // onLoad tells the size of the picture, so it is not cut to the box
  BOOL _whole;
  NSString *_failure;  // why the image is not there
  // What was told of the image, as it loads again for another size of the view.
  BOOL _toldStart;
  BOOL _toldEnd;
  CGSize _size;
  int _resizeMode;
  dispatch_block_t _cancel;
  uint64_t _request;
  BOOL _tinted;
}

// The bitmap sits in the content box, as in React Native's Image: the border draws beside it, not over it.
- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    self.clipsToBounds = YES;
    self.userInteractionEnabled = NO;
    self.accessibilityTraits = UIAccessibilityTraitImage;
    _content = [[FLMImageContentView alloc] initWithFrame:self.bounds];
    _content.clipsToBounds = YES;
    _content.contentMode = UIViewContentModeScaleAspectFill;
    _content.layer.anchorPoint = CGPointZero;
    [self addSubview:_content];
  }
  return self;
}

- (void)setInsets:(UIEdgeInsets)insets
{
  _insets = insets;
  [self setNeedsLayout];
}

// The box's own radii come with its view style, the bitmap's with the image.
- (void)setSpec:(const flume::ImageSpec &)spec
{
  _content.contentMode = FLMContentMode(spec.resizeMode);
  _tinted = spec.tint.has_value();
  _content.tintColor = _tinted ? FLMColor(*spec.tint) : nil;
  FLMSetRadii(_content, spec.radii);
  NSString *uri = @(spec.uri.c_str());
  const CGSize size = CGSizeMake(spec.width, spec.height);
  NSString *imageId = spec.id.empty() ? nil : @(spec.id.c_str());
  const BOOL another = imageId != nil && ![imageId isEqualToString:_imageId];
  _imageId = imageId;
  if (another || ![uri isEqualToString:_uri]) {
    _toldStart = _toldEnd = NO;
  }
  const BOOL uncut = imageId != nil;
  if ([uri isEqualToString:_uri] && CGSizeEqualToSize(size, _size) && spec.resizeMode == _resizeMode && uncut == _uncut) {
    if (_content.image != nil) {
      _content.image = [_content.image imageWithRenderingMode:_tinted ? UIImageRenderingModeAlwaysTemplate
                                                                      : UIImageRenderingModeAutomatic];
    }
    // The next row shows the same picture, which is there already.
    if (another) {
      [self tell:FLMImageStageStarted size:CGSizeZero error:nil];
      if (_whole) {
        [self tell:FLMImageStageLoaded size:pixelsOf(_content.image) error:nil];
      } else if (_failure != nil) {
        [self tell:FLMImageStageFailed size:CGSizeZero error:_failure];
      }
    }
    return;
  }
  if (_cancel != nil) {
    _cancel();
    _cancel = nil;
  }
  // The same picture at another size stays until the new one is there.
  if (![uri isEqualToString:_uri]) {
    _content.image = nil;
  }
  _uri = uri;
  _size = size;
  _uncut = uncut;
  _resizeMode = spec.resizeMode;
  _whole = NO;
  _failure = nil;
  // As React Native reads it: iOS 15 and 16 take no space or accent in a plain NSURL, and a path of the app can have both.
  NSURL *url = uri.length > 0 ? [RCTConvert NSURL:uri] : nil;
  [self tell:FLMImageStageStarted size:CGSizeZero error:nil];
  if (url == nil) {
    [self fail:@"The image has no address"];
    return;
  }
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  for (const auto &[name, value] : spec.headers) {
    [request setValue:@(value.c_str()) forHTTPHeaderField:@(name.c_str())];
  }
  const uint64_t token = ++_request;
  __weak FLMImageView *weakSelf = self;
  _cancel = [FLMImages.shared load:request
                              size:size
                        resizeMode:static_cast<RCTResizeMode>(FLMContentMode(spec.resizeMode))
                             uncut:uncut
                        completion:^(UIImage *image, BOOL whole, NSError *error) {
                          FLMImageView *view = weakSelf;
                          if (view == nil || view->_request != token) {
                            return;
                          }
                          if (image == nil) {
                            if (whole) {
                              [view fail:error.localizedDescription];
                            }
                            return;
                          }
                          view->_content.image = view->_tinted ? [image imageWithRenderingMode:UIImageRenderingModeAlwaysTemplate]
                                                               : image;
                          view->_whole = whole;
                          if (whole) {
                            [view tell:FLMImageStageLoaded size:pixelsOf(image) error:nil];
                          }
                        }];
}

- (void)fail:(NSString *)error
{
  _failure = error ?: @"";
  [self tell:FLMImageStageFailed size:CGSizeZero error:_failure];
}

- (void)tell:(FLMImageStage)stage size:(CGSize)size error:(NSString *)error
{
  BOOL &told = stage == FLMImageStageStarted ? _toldStart : _toldEnd;
  if (told || _imageId == nil || _onStage == nil) {
    return;
  }
  told = YES;
  _onStage(_imageId, stage, size, error ?: @"");
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  [UIView performWithoutAnimation:^{
    self->_content.frame = UIEdgeInsetsInsetRect(self.bounds, self->_insets);
  }];
  FLMFollowSize(_content.layer, self.layer);
  FLMLayoutShape(self);
}

- (UIImage *)picture
{
  return _content.image;
}

@end

static void FLMEachImageView(UIView *view, void (^run)(UIImageView *))
{
  if ([view isKindOfClass:UIImageView.class]) {
    run((UIImageView *)view);
  }
  for (UIView *child in view.subviews) {
    FLMEachImageView(child, run);
  }
}

void FLMHandOverPictures(UIView *cell, UIView *row)
{
  NSMutableArray<UIImageView *> *shown = [NSMutableArray new];
  FLMEachImageView(cell, ^(UIImageView *view) {
    if (view.image != nil) {
      [shown addObject:view];
    }
  });
  if (shown.count == 0) {
    return;
  }
  FLMEachImageView(row, ^(UIImageView *view) {
    if (view.image != nil) {
      return;
    }
    const CGRect place = [view convertRect:view.bounds toView:row];
    for (UIImageView *was in shown) {
      const CGRect there = [was convertRect:was.bounds toView:cell];
      if (fabs(there.origin.x - place.origin.x) < 1 && fabs(there.origin.y - place.origin.y) < 1 &&
          fabs(there.size.width - place.size.width) < 1 && fabs(there.size.height - place.size.height) < 1) {
        view.image = was.image;
        return;
      }
    }
  });
}
