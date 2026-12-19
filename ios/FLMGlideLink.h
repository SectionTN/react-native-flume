#import <QuartzCore/QuartzCore.h>

NS_ASSUME_NONNULL_BEGIN

// A display link for Flume's own glide: up to 120 Hz in common run loop modes, paused while stopped, retaining no owner.
@interface FLMGlideLink : NSObject

// The tick gets the time the frame it draws will show at.
- (instancetype)initWithTick:(void (^)(CFTimeInterval at))tick;

- (void)start;
- (void)stop;
- (void)invalidate;

@property (nonatomic, readonly) BOOL running;

@end

NS_ASSUME_NONNULL_END
