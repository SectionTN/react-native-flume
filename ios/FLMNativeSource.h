#import <React/RCTComponentViewProtocol.h>
#import <UIKit/UIKit.h>
#import <react/renderer/core/ComponentDescriptor.h>
#import <react/renderer/core/LayoutPrimitives.h>
#import <react/utils/ContextContainer.h>

#include <memory>
#include <string>

// A library's component view and the descriptor that parses its props.
struct FLMNativeKind {
  Class<RCTComponentViewProtocol> viewClass = nil;  // nil for a view only React Native's factory can make
  std::shared_ptr<const facebook::react::ContextContainer> container;
  std::shared_ptr<const facebook::react::ComponentDescriptor> descriptor;

  // Nil when the factory has no such view, or one that UIKit cannot show.
  UIView<RCTComponentViewProtocol> *makeView() const;
};

// The native views one list can make. It belongs to the list, so another React Native instance or a reload changes nothing.
@interface FLMNativeSource : NSObject

- (instancetype)initWithContainer:(std::weak_ptr<const facebook::react::ContextContainer>)container
                          expoApp:(std::string)expoApp;

@property (nonatomic) facebook::react::LayoutDirection layoutDirection;

// Null when no library registered a view under the name.
- (std::shared_ptr<const FLMNativeKind>)kindNamed:(const std::string &)name;

@end
