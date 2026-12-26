#import "FLMNativeSource.h"

#import <React/RCTComponentViewFactory.h>
#import <React/RCTFabricComponentsPlugins.h>
#import <react/renderer/componentregistry/ComponentDescriptorProvider.h>

#include <unordered_map>

using namespace facebook::react;

// Asks the libraries' own tables. React Native's shared factory looks a name up without a lock, and JavaScript can be in
// it at the same time.
static Class<RCTComponentViewProtocol> FLMViewClassNamed(NSString *name)
{
  // The table goes away with the React Native instance made last, so a class stays known once it is found.
  static NSMutableDictionary<NSString *, Class> *found = [NSMutableDictionary dictionary];
  Class viewClass = found[name] ?: (Class)RCTFabricComponentsProvider(name.UTF8String);
  if (viewClass == nil) {
    id<RCTComponentViewFactoryComponentProvider> libraries =
        RCTComponentViewFactory.currentComponentViewFactory.thirdPartyFabricComponentsProvider;
    viewClass = (Class)libraries.thirdPartyFabricComponents[name];
  }
  if (viewClass != nil) {
    found[name] = viewClass;
  }
  return viewClass;
}

@implementation FLMNativeSource {
  std::weak_ptr<const ContextContainer> _container;
  std::unordered_map<std::string, std::shared_ptr<const FLMNativeKind>> _kinds;
}

- (instancetype)initWithContainer:(std::weak_ptr<const ContextContainer>)container
{
  if (self = [super init]) {
    _container = std::move(container);
    _layoutDirection = LayoutDirection::LeftToRight;
  }
  return self;
}

- (std::shared_ptr<const FLMNativeKind>)kindNamed:(const std::string &)name
{
  auto known = _kinds.find(name);
  if (known != _kinds.end()) {
    return known->second;
  }
  Class<RCTComponentViewProtocol> viewClass = FLMViewClassNamed(@(name.c_str()));
  auto container = _container.lock();
  if (viewClass == nil || container == nullptr) {
    return nullptr;
  }
  const ComponentDescriptorProvider provider = [viewClass componentDescriptorProvider];
  auto kind = std::make_shared<FLMNativeKind>();
  kind->viewClass = viewClass;
  kind->container = container;
  kind->descriptor = provider.constructor(ComponentDescriptorParameters{
      .eventDispatcher = {}, .contextContainer = container, .flavor = provider.flavor});
  _kinds.emplace(name, kind);
  return kind;
}

@end
