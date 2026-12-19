#import "FLMGlideLink.h"

// The display link retains its target, so the tick lives on this object instead of on the owner.
@interface FLMGlideLinkTarget : NSObject
@property (nonatomic, copy) void (^tick)(CFTimeInterval at);
@end

@implementation FLMGlideLinkTarget

- (void)onFrame:(CADisplayLink *)link
{
  if (_tick) {
    _tick(link.targetTimestamp);
  }
}

@end

@implementation FLMGlideLink {
  CADisplayLink *_link;
  FLMGlideLinkTarget *_target;
}

- (instancetype)initWithTick:(void (^)(CFTimeInterval at))tick
{
  if (self = [super init]) {
    _target = [FLMGlideLinkTarget new];
    _target.tick = tick;
    _link = [CADisplayLink displayLinkWithTarget:_target selector:@selector(onFrame:)];
    _link.preferredFrameRateRange = CAFrameRateRangeMake(80, 120, 120);
    _link.paused = YES;
    [_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
  }
  return self;
}

- (void)start
{
  _link.paused = NO;
}

- (void)stop
{
  _link.paused = YES;
}

- (void)invalidate
{
  [_link invalidate];
  _link = nil;
  _target.tick = nil;
}

- (BOOL)running
{
  return _link != nil && !_link.paused;
}

- (void)dealloc
{
  [_link invalidate];
}

@end
