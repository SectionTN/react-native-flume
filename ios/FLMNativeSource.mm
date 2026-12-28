#import "FLMNativeSource.h"

#import <React/RCTComponentViewFactory.h>
#import <React/RCTFabricComponentsPlugins.h>
#import <React/RCTUnimplementedViewComponentView.h>
#import <react/renderer/componentregistry/ComponentDescriptorProvider.h>
#import <react/renderer/componentregistry/componentNameByReactViewName.h>

#include <unordered_map>

using namespace facebook::react;

// Asks the libraries' own tables. React Native's shared factory adds a name it does not know without a lock, and
// JavaScript can be in it at the same time.
static Class<RCTComponentViewProtocol> FLMViewClassNamed(NSString *name)
{
  // The table goes away with the React Native instance made last, so a class stays known once it is found.
  static NSMutableDictionary<NSString *, Class> *found = [NSMutableDictionary dictionary];
  // React Native calls its own views RCTName in JS and Name in this table.
  const std::string own = componentNameByReactViewName(name.UTF8String);
  Class viewClass = found[name] ?: (Class)RCTFabricComponentsProvider(own.c_str());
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

// Expo Modules registers its views with React Native's factory only. After a reload the name without the new app's number
// is still there, and making that view ends the process.
static std::string FLMExpoName(const std::string &name, const std::string &app)
{
  static const std::string prefix = "ViewManagerAdapter_";
  const std::string full = name.starts_with(prefix) ? name : prefix + name;
  return app.empty() ? full : full + "_" + app;
}

// Every descriptor of the app, null without Expo Modules. The lists share it: it takes about 2.5 ms to make, and React
// Native keeps an entry for each one.
static ComponentDescriptorRegistry::Shared FLMFactoryRegistry(const std::shared_ptr<const ContextContainer> &container)
{
  static std::weak_ptr<const ComponentDescriptorRegistry> shared;
  static std::weak_ptr<const ContextContainer> owner;
  if (NSClassFromString(@"ExpoFabricView") == nil) {
    return nullptr;
  }
  auto registry = owner.lock() == container ? shared.lock() : nullptr;
  if (registry == nullptr) {
    registry = [RCTComponentViewFactory.currentComponentViewFactory
        createComponentDescriptorRegistryWithParameters:{.eventDispatcher = {}, .contextContainer = container, .flavor = {}}];
    shared = registry;
    owner = container;
  }
  return registry;
}

// With `new`, as React Native does. Expo Modules replaces it to make the module's own view. A SwiftUI view of Expo is not
// a UIView in a release build, and hidden in a development one.
UIView<RCTComponentViewProtocol> *FLMNativeKind::makeView() const
{
  if (viewClass != nil) {
    return [(Class)viewClass new];
  }
  UIView<RCTComponentViewProtocol> *view =
      [RCTComponentViewFactory.currentComponentViewFactory
          createComponentViewWithComponentHandle:descriptor->getComponentHandle()]
          .view;
  const BOOL draws = [view isKindOfClass:UIView.class] && ![view isKindOfClass:RCTUnimplementedViewComponentView.class] &&
      ![view isKindOfClass:NSClassFromString(@"SwiftUIVirtualViewObjCDev")];
  return draws ? view : nil;
}

@implementation FLMNativeSource {
  std::weak_ptr<const ContextContainer> _container;
  std::string _expoApp;
  ComponentDescriptorRegistry::Shared _registry;
  std::unordered_map<std::string, std::shared_ptr<const FLMNativeKind>> _kinds;
}

- (instancetype)initWithContainer:(std::weak_ptr<const ContextContainer>)container expoApp:(std::string)expoApp
{
  if (self = [super init]) {
    _container = std::move(container);
    _expoApp = std::move(expoApp);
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
  auto container = _container.lock();
  if (container == nullptr) {
    return nullptr;
  }
  auto kind = std::make_shared<FLMNativeKind>();
  kind->container = container;
  kind->viewClass = FLMViewClassNamed(@(name.c_str()));
  if (kind->viewClass != nil) {
    const ComponentDescriptorProvider provider = [kind->viewClass componentDescriptorProvider];
    kind->descriptor = provider.constructor(ComponentDescriptorParameters{
        .eventDispatcher = {}, .contextContainer = container, .flavor = provider.flavor});
  } else {
    _registry = _registry ?: FLMFactoryRegistry(container);
    if (_registry == nullptr) {
      return nullptr;
    }
    kind->descriptor = {_registry, &_registry->at(FLMExpoName(name, _expoApp))};
  }
  _kinds.emplace(name, kind);
  return kind;
}

@end
