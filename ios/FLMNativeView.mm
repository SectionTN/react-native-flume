#import "FLMNativeView.h"

#import <React/RCTConversions.h>
#import <React/RCTLog.h>
#import <react/renderer/core/PropsParserContext.h>
#import <react/renderer/core/RawProps.h>

#import "FLMNativeSource.h"

#include "fabric/DynamicProps.h"

using namespace facebook::react;

static constexpr SurfaceId kFLMNoSurface = -1;
static constexpr Tag kFLMNoTag = -1;

@implementation FLMNativeView {
  FLMBoxView *_clip;  // rounds the view inside at the style's radii, where the box itself may have a shadow
  UIView<RCTComponentViewProtocol> *_view;
  FLMNativeSource *_source;
  std::shared_ptr<const FLMNativeKind> _kind;
  ShadowNodeFamily::Shared _family;  // keeps the event emitter's owner alive
  Props::Shared _props;
  LayoutMetrics _metrics;
  BOOL _made;    // made, and not yet told its size and that it is complete
  BOOL _closed;  // stays empty, since its view could not be made
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    // It sends no events, so a switch turned by a finger would keep that state in the next row. The row gets the touch.
    self.userInteractionEnabled = NO;
    _clip = [[FLMBoxView alloc] initWithFrame:self.bounds];
    _clip.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _clip.clipsToBounds = YES;
    _clip.accessibilityElementsHidden = YES;
    [self addSubview:_clip];
  }
  return self;
}

- (void)dealloc
{
  [_view invalidate];
}

- (void)setRadii:(std::array<float, 4>)radii
{
  [super setRadii:radii];
  FLMSetRadii(_clip, radii);
}

- (void)showName:(const std::string &)name props:(const flume::Value &)props source:(FLMNativeSource *)source
{
  if (_closed) {
    return;
  }
  try {
    if (_view != nil) {
      Props::Shared next = [self parse:props];
      [_view updateProps:next oldProps:_props];
      _props = next;
      [_view finalizeUpdates:RNComponentViewUpdateMaskProps];
    } else {
      [self make:name props:props source:source];
    }
  } catch (const std::exception &error) {
    _closed = YES;
    [_view removeFromSuperview];
    [_view invalidate];
    _view = nil;
    RCTLogWarn(@"cell.native could not show \"%s\": %s", name.c_str(), error.what());
  }
}

- (Props::Shared)parse:(const flume::Value &)props
{
  PropsParserContext context{kFLMNoSurface, *_kind->container};
  return _kind->descriptor->cloneProps(context, _props, RawProps(flume::toDynamic(props)));
}

// In the order React Native mounts a view. Its size and the end of the update follow in layoutSubviews.
- (void)make:(const std::string &)name props:(const flume::Value &)props source:(FLMNativeSource *)source
{
  _source = source;
  _kind = [source kindNamed:name];
  if (_kind == nullptr) {
    _closed = YES;
    [self reportMissing:@(name.c_str())];
    return;
  }
  _family = _kind->descriptor->createFamily({.tag = kFLMNoTag, .surfaceId = kFLMNoSurface, .instanceHandle = nullptr});
  _view = [[(Class)_kind->viewClass alloc] init];
  Props::Shared first = [self parse:props];
  [_view updateProps:first oldProps:nullptr];
  _props = first;
  [_view updateEventEmitter:_family->getEventEmitter()];
  if (State::Shared state = _kind->descriptor->createInitialState(first, _family)) {
    [_view updateState:state oldState:nullptr];
  }
  [_clip addSubview:_view];
  _made = YES;
  [self setNeedsLayout];
}

- (void)reportMissing:(NSString *)name
{
  static NSMutableSet<NSString *> *reported = [NSMutableSet set];
  if ([reported containsObject:name]) {
    return;
  }
  [reported addObject:name];
  RCTLogWarn(@"cell.native found no native view called \"%@\". Check the name, and that the library is installed and has a "
             @"view for the New Architecture. Views made with the Expo Modules API do not work here yet.",
             name);
}

- (void)takeOut
{
  [_view removeFromSuperview];
}

- (void)putBack
{
  if (_view != nil) {
    [_clip addSubview:_view];
  }
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  if (_view == nil) {
    return;
  }
  LayoutMetrics next;
  next.frame = RCTRectFromCGRect(_clip.bounds);
  next.pointScaleFactor = self.traitCollection.displayScale;
  next.layoutDirection = _source.layoutDirection;
  if (_made) {
    [_view updateLayoutMetrics:next oldLayoutMetrics:EmptyLayoutMetrics];
    [_view finalizeUpdates:RNComponentViewUpdateMaskAll];
    _made = NO;
  } else if (next != _metrics) {
    [_view updateLayoutMetrics:next oldLayoutMetrics:_metrics];
    [_view finalizeUpdates:RNComponentViewUpdateMaskLayoutMetrics];
  }
  _metrics = next;
}

@end
