#include "bindings/Engine.h"

#include <chrono>
#include <cstdio>

#include "bindings/JsiConverter.h"
#include "core/SeparatorRule.h"
#include "core/TreeParser.h"

#ifdef __ANDROID__
#include <android/log.h>
#endif

namespace flume {

namespace jsi = facebook::jsi;

namespace {

int64_t nowNs() {
  return std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

}  // namespace

// Never destroyed: a runtime torn down during static destruction at exit still ends its session on a live engine.
Engine& Engine::instance() {
  static Engine* const engine = new Engine();
  return *engine;
}

int Engine::beginSession(std::shared_ptr<facebook::react::CallInvoker> invoker) {
  logged_.clear();  // a new runtime starts with an empty LogBox
  std::lock_guard<std::mutex> lock(mutex_);
  int session = nextSession_++;
  sessions_[session].invoker = std::move(invoker);
  return session;
}

// Moves the session and its stores out under the lock, so they die after it, each store's values before its runtime.
void Engine::endSession(int session) {
  std::vector<std::shared_ptr<Store>> stores;
  Session ended;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = sessions_.find(session);
    if (it == sessions_.end()) return;
    ended = std::move(it->second);
    sessions_.erase(it);
    for (auto* map : {&stores_, &releasing_}) {
      for (auto entry = map->begin(); entry != map->end();) {
        if (entry->second->session != session) {
          ++entry;
          continue;
        }
        stores.push_back(std::move(entry->second));
        entry = map->erase(entry);
      }
    }
  }
}

void Engine::setScheduler(int session, std::shared_ptr<worklets::UIScheduler> scheduler) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  if (it != sessions_.end()) it->second.scheduler = std::move(scheduler);
}

void Engine::setRowMeasurers(RowMeasurers measurers) {
  std::lock_guard<std::mutex> lock(mutex_);
  rowMeasurers_ = std::move(measurers);
}

std::unique_ptr<RowMeasurer> Engine::rowMeasurer(float fontScale) {
  RowMeasurers measurers;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    measurers = rowMeasurers_;
  }
  return measurers ? measurers(fontScale) : nullptr;
}

int Engine::createStore(int session) {
  std::lock_guard<std::mutex> lock(mutex_);
  int id = nextStoreId_++;
  auto store = std::make_shared<Store>(id, session);
  if (auto it = sessions_.find(session); it != sessions_.end()) store->images = it->second.images;
  stores_[id] = std::move(store);
  return id;
}

void Engine::addImage(int session, int number, AppImage image) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  if (it != sessions_.end()) it->second.images->add(number, std::move(image));
}

std::shared_ptr<const AppImages> Engine::imagesOf(int session) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  return it == sessions_.end() ? nullptr : it->second.images;
}

std::shared_ptr<Store> Engine::find(int storeId) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = stores_.find(storeId);
  return it == stores_.end() ? nullptr : it->second;
}

std::shared_ptr<worklets::UIScheduler> Engine::schedulerOf(int session) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  return it == sessions_.end() ? nullptr : it->second.scheduler;
}

std::shared_ptr<const FlumeRuntime> Engine::flumeOf(int session) {
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  return it == sessions_.end() ? nullptr : it->second.flume;
}

std::vector<uint64_t> Engine::setData(int storeId, std::vector<std::string> keys, std::vector<std::string> types,
                                      std::vector<int> changedIndices, std::vector<Value> changedItems, bool stableKeys,
                     bool deferred, std::vector<int> sticky, std::vector<int> breaks, std::vector<int> wide,
                     std::vector<float> lengths) {
  auto store = find(storeId);
  if (store == nullptr) return {};
  store->list.setPending(std::move(keys), std::move(types), std::move(changedIndices), std::move(changedItems),
                         stableKeys, std::move(sticky), std::move(breaks), std::move(wide), std::move(lengths));
  return sentData(store, deferred);
}

std::vector<uint64_t> Engine::changeItems(int storeId, std::vector<int> indices, std::vector<std::string> keys,
                                          std::vector<Value> items, bool deferred, std::vector<int> sticky,
                                          std::vector<int> breaks, std::vector<int> wide, std::vector<float> lengths) {
  auto store = find(storeId);
  if (store == nullptr) return {};
  store->list.changeItems(std::move(indices), std::move(keys), std::move(items), std::move(sticky), std::move(breaks),
                          std::move(wide), std::move(lengths));
  return sentData(store, deferred);
}

std::vector<uint64_t> Engine::sentData(const std::shared_ptr<Store>& store, bool deferred) {
  std::vector<uint64_t> versions{store->list.sentVersion(), store->list.dataVersion()};
  if (const auto places = store->places()) {
    for (const uint64_t version : places->versions()) versions.push_back(version);
  }
  if (!deferred) scheduleRefresh(store, false);
  return versions;
}

void Engine::setStickyHeaderIndices(int storeId, std::vector<int> sticky, std::vector<int> breaks,
                                    std::vector<int> wide, bool deferred, std::vector<float> lengths) {
  auto store = find(storeId);
  if (store == nullptr) return;
  const bool alone = store->list.setSticky(std::move(sticky), std::move(breaks), std::move(wide), std::move(lengths));
  if (alone && !deferred) scheduleRefresh(store, false);
}

void Engine::refresh(int storeId) {
  auto store = find(storeId);
  if (store != nullptr) scheduleRefresh(store, false);
}

void Engine::setCell(int storeId, std::shared_ptr<worklets::Serializable> renderCell) {
  auto store = find(storeId);
  if (store == nullptr) return;
  store->setRenderCell(std::move(renderCell));
  scheduleRefresh(store, true);
}

void Engine::setSeparatorCell(int storeId, std::shared_ptr<worklets::Serializable> separatorCell) {
  auto store = find(storeId);
  if (store == nullptr) return;
  store->list.setSeparators(separatorCell != nullptr);
  store->setSeparatorCell(std::move(separatorCell));
  scheduleRefresh(store, true);
}

void Engine::setCellKinds(int storeId, bool reactByDefault, std::vector<std::string> reactTypes,
                          std::string nativePrefix) {
  auto store = find(storeId);
  if (store == nullptr) return;
  store->list.setKinds(reactByDefault, std::move(reactTypes), std::move(nativePrefix));
  scheduleRefresh(store, true);
}

// A wake makes the kernel run the UI thread in place of the waker, so a detached store, whose attach applies what is
// pending, never wakes it.
void Engine::scheduleRefresh(const std::shared_ptr<Store>& store, bool always) {
  if (!store->list.attached()) return;
  std::shared_ptr<worklets::UIScheduler> scheduler = schedulerOf(store->session);
  if (scheduler == nullptr) return;
  std::weak_ptr<Store> weak = store;
  worklets::scheduleOnUI(scheduler, [weak, always] {
    if (auto s = weak.lock()) applyPending(*s, always);
  });
}

bool Engine::applyPending(Store& store, bool always) {
  if (store.listener != nullptr && (always || store.list.hasPending())) store.listener->onListWillChange();
  const uint64_t kinds = store.list.kindsGeneration();
  std::optional<ListOps> ops = store.list.applyPending();
  if (store.listener == nullptr || (!ops && !always)) return ops.has_value();
  ListOps reset;
  reset.reset = true;
  reset.sameRows = !ops && store.list.kindsGeneration() == kinds;
  reset.sticky = store.list.sticky();
  reset.breaks = store.list.breaks();
  reset.wide = store.list.wide();
  store.listener->onListChanged(always ? reset : *ops, store.list.count());
  return ops.has_value();
}

bool Engine::applyNow(int storeId) {
  auto store = find(storeId);
  return store != nullptr && store->list.attached() && applyPending(*store, false);
}

// The JS thread only unregisters. The UI job releases runtime handles under the runtime lock, ~Store the native parts.
void Engine::releaseStore(int storeId) {
  std::shared_ptr<worklets::UIScheduler> scheduler;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = stores_.find(storeId);
    if (it == stores_.end()) return;
    std::shared_ptr<Store> store = std::move(it->second);
    stores_.erase(it);
    auto session = sessions_.find(store->session);
    if (session != sessions_.end()) scheduler = session->second.scheduler;
    releasing_[storeId] = std::move(store);
  }
  if (scheduler == nullptr) return;
  worklets::scheduleOnUI(scheduler, [this, storeId] {
    std::shared_ptr<Store> s;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      auto it = releasing_.find(storeId);
      if (it == releasing_.end()) return;
      s = it->second;
    }
    s->listener = nullptr;
    // Binds write the slot on this thread too, so it is read here without the runtime lock.
    if (auto flume = s->slot.flume) worklets::runSyncOnRuntime(flume->runtime, flume->release, jsi::Value(storeId));
    std::lock_guard<std::mutex> lock(mutex_);
    releasing_.erase(storeId);
  });
}

void Engine::onInstall(int session, jsi::Runtime& rt) {
  auto flume = std::make_shared<const FlumeRuntime>(
      worklets::getWeakRuntimeFromJSIRuntime(rt).lock(),
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, "__flumeBind"), 1,
          [this](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
            bindOnRuntime(rt, count > 0 && args[0].isNumber() ? static_cast<int>(args[0].asNumber()) : -1);
            return jsi::Value::undefined();
          }),
      jsi::Function::createFromHostFunction(
          rt, jsi::PropNameID::forAscii(rt, "__flumeRelease"), 1,
          [this](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
            if (count > 0 && args[0].isNumber()) releaseOnRuntime(static_cast<int>(args[0].asNumber()));
            return jsi::Value::undefined();
          }));
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  if (it != sessions_.end()) std::swap(it->second.flume, flume);
}

void Engine::releaseOnRuntime(int storeId) {
  std::shared_ptr<Store> store;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = releasing_.find(storeId);
    if (it == releasing_.end()) return;
    store = it->second;
  }
  store->slot.renderCellFn.reset();
  store->slot.separatorCellFn.reset();
  store->slot.items.clear();
}

int Engine::attach(int storeId, StoreListener* listener, std::unique_ptr<TextMeasurer> measurer, float pointScale) {
  auto store = find(storeId);
  if (store == nullptr) return 0;
  // The holders outlive a detach: the platform's recycled views keep their trees until the store is released.
  if (store->layout == nullptr) {
    store->measurer = std::move(measurer);
    store->layout = std::make_unique<Layout>(*store->measurer, pointScale);
    store->reconciler = std::make_unique<Reconciler>(*store->layout);
  }
  store->listener = listener;
  store->list.setAttached(true);
  store->list.applyPending();
  return store->list.count();
}

void Engine::detach(int storeId) {
  auto store = find(storeId);
  if (store == nullptr) return;
  store->listener = nullptr;
  store->list.setAttached(false);
}

void Engine::setRowShape(int storeId, RowShape shape) {
  auto store = find(storeId);
  if (store == nullptr) return;
  store->shape = shape;
  store->list.setLanes(shape.horizontal ? 1 : shape.lanes);
}

int Engine::count(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? 0 : store->list.count();
}

std::optional<TouchedAt> Engine::touchedAt(int storeId, int holderId, const std::string& pressId, float x, float y, int from) {
  auto store = find(storeId);
  if (store == nullptr) return std::nullopt;
  auto it = store->holders.find(holderId);
  if (it == store->holders.end() || it->second == nullptr || it->second->root == nullptr) return std::nullopt;
  return flume::touchedAt(*it->second->root, pressId, x, y, from);
}

void Engine::releaseHolder(int storeId, int holderId) {
  auto store = find(storeId);
  if (store == nullptr) return;
  auto it = store->holders.find(holderId);
  if (it == store->holders.end()) return;
  if (store->reconciler != nullptr) store->reconciler->release(*it->second);
  store->holders.erase(it);
}

void Engine::invalidateMeasures(int storeId) {
  auto store = find(storeId);
  if (store == nullptr || store->layout == nullptr) return;
  store->layout->cache().clear();
  for (auto& entry : store->holders) {
    if (entry.second != nullptr && entry.second->root != nullptr) store->layout->invalidateText(*entry.second->root);
  }
}

bool Engine::bind(int storeId, int holderId, int index, float widthDp, float heightDp, OpBatch& out) {
  auto store = find(storeId);
  if (store == nullptr || store->layout == nullptr) return false;
  if (index >= 0 && index < store->list.count() && store->list.isReactAt(index)) return false;
  std::shared_ptr<const FlumeRuntime> flume = flumeOf(store->session);
  if (flume == nullptr) return false;
  auto& slot = store->holders[holderId];
  if (slot == nullptr) {
    slot = std::make_unique<Holder>();
    slot->id = holderId;
  }
  Holder& holder = *slot;
  bool first = holder.root == nullptr;
  out.clear();
  store->layout->measureCalls = 0;
  store->layout->measureHits = 0;

  bool timed = statsEnabled_.load(std::memory_order_relaxed);
  int64_t t0 = timed ? nowNs() : 0;
  current_ = Current{store, flume, nullptr, ""};
  try {
    if (store->itemsAreTrees() && store->separatorCell().first == nullptr) {
      bindTree(*store, index);
    } else {
      worklets::runSyncOnRuntime(flume->runtime, flume->bind, jsi::Value(index));
    }
  } catch (const std::exception& e) {
    current_.error = e.what();
  }
  int64_t t1 = timed ? nowNs() : 0;
  if (current_.fresh != nullptr) {
    store->reconciler->reconcile(holder, std::move(current_.fresh), out);
  } else {
    report(2, current_.error.empty() ? "renderCell produced nothing" : current_.error);
  }
  int64_t t2 = timed ? nowNs() : 0;
  if (holder.root != nullptr) {
    store->layout->layout(*holder.root, widthDp, heightDp);
    store->layout->readFrames(*holder.root, out);
    store->reconciler->emitAfterLayout(holder, out);
  }
  out.first = first;
  if (timed) {
    int64_t t3 = nowNs();
    out.timed = true;
    out.stats = {t1 - t0, t2 - t1, t3 - t2, store->layout->measureCalls, store->layout->measureHits, first ? 1 : 0};
  }
  current_ = Current{};
  return true;
}

bool Engine::relayout(int storeId, int holderId, float mainDp, OpBatch& out) {
  auto store = find(storeId);
  if (store == nullptr || store->layout == nullptr) return false;
  auto it = store->holders.find(holderId);
  if (it == store->holders.end() || it->second == nullptr || it->second->root == nullptr) return false;
  Holder& holder = *it->second;
  out.clear();
  store->layout->relayout(*holder.root, store->shape.horizontal, mainDp);
  store->layout->readFrames(*holder.root, out);
  store->reconciler->emitAfterLayout(holder, out);
  return true;
}

// The item is the row's tree already, so no runtime has a part in it.
void Engine::bindTree(Store& store, int index) {
  if (index < 0 || index >= store.list.count()) {
    current_.error = "index out of range: " + std::to_string(index);
    return;
  }
  std::vector<std::string> unknownKeys;
  ParseResult parsed = parseTree(store.list.itemAt(index), &unknownKeys);
  for (const std::string& key : unknownKeys) report(1, "unknown style key: " + key);
  if (parsed.root == nullptr) {
    current_.error = "a row has an invalid tree: " + parsed.error;
    return;
  }
  applyDirection(*parsed.root, store.shape.direction);
  const bool onRight = store.shape.direction.rightToLeft && !store.shape.horizontal;
  current_.fresh = onRight ? placeOnRight(std::move(parsed.root)) : std::move(parsed.root);
}

// Runs on the flume runtime with its lock held: materializes renderCell and the item, calls, parses.
void Engine::bindOnRuntime(jsi::Runtime& rt, int index) {
  std::shared_ptr<Store> store = current_.store;
  if (store == nullptr) return;
  Store::RuntimeSlot& slot = store->slot;
  if (slot.flume != current_.flume) {
    Store::RuntimeSlot stale;  // dies whole at the end of this block, its values before the runtime it holds
    std::swap(stale, slot);
    slot.flume = current_.flume;
  }
  try {
    if (!slot.renderCellFn || slot.renderCellVersion != store->renderCellVersion()) {
      auto serializable = store->renderCell();
      if (serializable == nullptr) {
        current_.error = "renderCell is not set";
        return;
      }
      slot.renderCellFn = serializable->toJSValue(rt).asObject(rt).asFunction(rt);
      slot.renderCellVersion = store->renderCellVersion();
    }
    if (index < 0 || index >= store->list.count()) {
      current_.error = "index out of range: " + std::to_string(index);
      return;
    }
    if (slot.retainedGeneration != store->list.keysGeneration()) {
      slot.items.retain(store->list.keys());
      slot.retainedGeneration = store->list.keysGeneration();
    }
    const jsi::Value& item =
        slot.items.materialize(rt, store->list.keyAt(index), store->list.itemVersion(index), store->list.itemAt(index));
    jsi::Value result = slot.renderCellFn->call(rt, {jsi::Value(rt, item), jsi::Value(index)});
    std::vector<std::string> unknownKeys;
    ParseResult parsed = parseTree(toValue(rt, result), &unknownKeys, store->images.get());
    for (const std::string& key : unknownKeys) report(1, "unknown style key: " + key);
    for (const std::string& warning : parsed.warnings) report(1, warning);
    if (parsed.root == nullptr) {
      current_.error = "renderCell returned an invalid tree: " + parsed.error;
      return;
    }
    applyDirection(*parsed.root, store->shape.direction);
    current_.fresh = std::move(parsed.root);
  } catch (const jsi::JSError& e) {
    current_.error = "renderCell threw: " + e.getMessage();
  } catch (const std::exception& e) {
    current_.error = std::string("renderCell failed: ") + e.what();
  }
  if (current_.fresh != nullptr) composeOnRuntime(rt, *store, index);
}

// With a separator worklet every row binds composed, and rows before the last grid row get its tree.
void Engine::composeOnRuntime(jsi::Runtime& rt, Store& store, int index) {
  Store::RuntimeSlot& slot = store.slot;
  auto [separatorCell, version] = store.separatorCell();
  const RowShape& shape = store.shape;
  const bool turned = shape.direction.rightToLeft && (!shape.horizontal || shape.direction.mirrorsHorizontal);
  if (separatorCell == nullptr) {
    slot.separatorCellFn.reset();
    if (turned && !shape.horizontal) current_.fresh = placeOnRight(std::move(current_.fresh));
    return;
  }
  std::unique_ptr<Node> separator;
  try {
    if (!slot.separatorCellFn || slot.separatorCellVersion != version) {
      slot.separatorCellFn = separatorCell->toJSValue(rt).asObject(rt).asFunction(rt);
      slot.separatorCellVersion = version;
    }
    int count = store.list.count();
    if (store.list.separatorAfter(index, shape.horizontal ? 1 : shape.lanes)) {
      const ListStore& list = store.list;
      jsi::Object info(rt);
      info.setProperty(rt, "leadingItem",
                       jsi::Value(rt, slot.items.materialize(rt, list.keyAt(index), list.itemVersion(index),
                                                             list.itemAt(index))));
      int next = index + 1;
      // A React row's item lives in JS only, so its separator gets no trailing item.
      if (next < count && !list.isReactAt(next)) {
        info.setProperty(rt, "trailingItem",
                         jsi::Value(rt, slot.items.materialize(rt, list.keyAt(next), list.itemVersion(next),
                                                               list.itemAt(next))));
      }
      jsi::Value result = slot.separatorCellFn->call(rt, {jsi::Value(rt, info)});
      if (!result.isNull() && !result.isUndefined()) {
        std::vector<std::string> unknownKeys;
        ParseResult parsed = parseTree(toValue(rt, result), &unknownKeys, store.images.get());
        for (const std::string& key : unknownKeys) report(1, "unknown style key: " + key);
        for (const std::string& warning : parsed.warnings) report(1, warning);
        if (parsed.root == nullptr) report(2, "renderSeparatorCell returned an invalid tree: " + parsed.error);
        if (parsed.root != nullptr) applyDirection(*parsed.root, shape.direction);
        separator = std::move(parsed.root);
      }
    }
  } catch (const jsi::JSError& e) {
    report(2, "renderSeparatorCell threw: " + e.getMessage());
  } catch (const std::exception& e) {
    report(2, std::string("renderSeparatorCell failed: ") + e.what());
  }
  current_.fresh = composeRow(std::move(current_.fresh), std::move(separator), shape.horizontal, shape.inverted);
  if (turned) current_.fresh->style.direction = YGDirectionRTL;
}

int Engine::viewType(int storeId, int position) {
  auto store = find(storeId);
  if (store == nullptr || position < 0 || position >= store->list.count()) return 0;
  return store->list.viewTypeAt(position);
}

bool Engine::hasReactKinds(int storeId) {
  auto store = find(storeId);
  return store != nullptr && store->list.hasReactKinds();
}

int64_t Engine::itemId(int storeId, int position) {
  auto store = find(storeId);
  if (store == nullptr || position < 0 || position >= store->list.count()) return -1;
  return store->list.itemIdAt(position);
}

std::string Engine::keyAt(int storeId, int position) {
  auto store = find(storeId);
  if (store == nullptr || position < 0 || position >= store->list.count()) return "";
  return store->list.keyAt(position);
}

std::vector<int> Engine::stickyIndices(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? std::vector<int>{} : store->list.sticky();
}

std::vector<int> Engine::separatorBreaks(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? std::vector<int>{} : store->list.breaks();
}

std::vector<std::pair<int, int>> Engine::wideRows(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? std::vector<std::pair<int, int>>{} : store->list.wide();
}

std::vector<float> Engine::rowLengths(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? std::vector<float>{} : store->list.lengths();
}

uint64_t Engine::dataVersion(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? 0 : store->list.dataVersion();
}

void Engine::shareLayout(int storeId, SharedLayout places) {
  if (auto store = find(storeId)) store->setPlaces(std::move(places));
}

std::optional<SharedLayout> Engine::sharedLayout(int storeId) {
  auto store = find(storeId);
  return store == nullptr ? std::nullopt : store->places();
}

void Engine::setReporter(int session, jsi::Function reporter) {
  auto next = std::make_shared<jsi::Function>(std::move(reporter));
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(session);
  if (it != sessions_.end()) std::swap(it->second.reporter, next);
}

// The newest session's reporter and invoker, with only a weak reference leaving the lock (the session owns the function).
void Engine::report(int level, const std::string& message) {
  if (!logged_.first(message)) return;
  std::weak_ptr<jsi::Function> reporter;
  std::shared_ptr<facebook::react::CallInvoker> invoker;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!sessions_.empty()) {
      const Session& newest = sessions_.rbegin()->second;
      reporter = newest.reporter;
      invoker = newest.invoker;
    }
  }
  if (reporter.expired() || invoker == nullptr) {
    logLine(message);
    return;
  }
  invoker->invokeAsync([reporter, level, message](jsi::Runtime& rt) {
    if (auto fn = reporter.lock()) fn->call(rt, jsi::Value(level), jsi::String::createFromUtf8(rt, message));
  });
}

void Engine::logLine(const std::string& message) {
#ifdef __ANDROID__
  __android_log_print(ANDROID_LOG_WARN, "Flume", "%s", message.c_str());
#else
  std::fprintf(stderr, "Flume: %s\n", message.c_str());
#endif
}

}  // namespace flume
