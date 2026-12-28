#include <ReactCommon/BindingsInstallerHolder.h>
#include <ReactCommon/CallInvoker.h>
#include <fbjni/fbjni.h>
#include <jsi/jsi.h>
#include <react/jni/ReadableNativeMap.h>

#include <memory>
#include <unordered_map>

#include "AndroidStoreListener.h"
#include "AndroidTextMeasurer.h"
#include "FlumeModelJni.h"
#include "bindings/Engine.h"
#include "bindings/FlumeHost.h"
#include "core/OpBatch.h"
#include "core/Press.h"
#include "core/RowMeasurer.h"
#include "fabric/DynamicProps.h"

namespace facebook::react {

namespace jni = facebook::jni;

struct JFlumeBatch : jni::JavaClass<JFlumeBatch> {
  static constexpr auto kJavaDescriptor = "Lme/sectiontn/flume/FlumeBatch;";

  static jni::local_ref<JFlumeBatch> create(const flume::OpBatch& batch) {
    auto ints = jni::JArrayInt::newArray(batch.ints.size());
    if (!batch.ints.empty()) ints->setRegion(0, batch.ints.size(), batch.ints.data());
    auto floats = jni::JArrayFloat::newArray(batch.floats.size());
    if (!batch.floats.empty()) floats->setRegion(0, batch.floats.size(), batch.floats.data());
    auto strings = jni::JArrayClass<jni::JString::javaobject>::newArray(batch.strings.size());
    for (size_t i = 0; i < batch.strings.size(); i++) strings->setElement(i, jni::make_jstring(batch.strings[i]).get());
    jni::local_ref<jni::JArrayClass<ReadableMap::javaobject>> values;
    if (!batch.values.empty()) {
      values = jni::JArrayClass<ReadableMap::javaobject>::newArray(batch.values.size());
      for (size_t i = 0; i < batch.values.size(); i++) {
        auto map = ReadableNativeMap::createWithContents(flume::toDynamic(batch.values[i]));
        values->setElement(i, reinterpret_cast<ReadableMap::javaobject>(map.get()));
      }
    }
    jni::local_ref<jni::JArrayLong> stats;
    if (batch.timed) {
      stats = jni::JArrayLong::newArray(batch.stats.size());
      stats->setRegion(0, batch.stats.size(), batch.stats.data());
    }
    return newInstance(ints, floats, strings, values, batch.rootWidth, batch.rootHeight, batch.rawWidth, batch.rawHeight,
                       jboolean(batch.first), stats);
  }
};

// Static natives of me.sectiontn.flume.FlumeJni; the listeners live as long as their store is attached.
struct JFlumeJni : jni::JavaClass<JFlumeJni> {
  static constexpr auto kJavaDescriptor = "Lme/sectiontn/flume/FlumeJni;";

  static jni::local_ref<BindingsInstallerHolder::javaobject> createBindingsInstaller(
      jni::alias_ref<jclass>, jni::alias_ref<flume::android::JFlumeMeasurers> measurers) {
    flume::Engine::instance().setRowMeasurers([held = jni::make_global(measurers)](float) {
      return std::make_unique<flume::RowMeasurer>(
          std::make_unique<flume::android::AndroidTextMeasurer>(jni::make_global(held->create())), held->density());
    });
    return BindingsInstallerHolder::newObjectCxxArgs(
        [](jsi::Runtime& runtime, const std::shared_ptr<CallInvoker>& invoker) {
          flume::FlumeHost::install(runtime, invoker);
        });
  }

  static jint attach(jni::alias_ref<jclass>, jint storeId, jni::alias_ref<flume::android::JFlumeStoreListener> listener,
                     jni::alias_ref<flume::android::JFlumeTextMeasurer> measurer, jfloat pointScale) {
    auto& listeners = listenersByStore();
    listeners[storeId] = std::make_unique<flume::android::AndroidStoreListener>(jni::make_global(listener));
    return flume::Engine::instance().attach(
        storeId, listeners[storeId].get(),
        std::make_unique<flume::android::AndroidTextMeasurer>(jni::make_global(measurer)), pointScale);
  }

  static void detach(jni::alias_ref<jclass>, jint storeId) {
    flume::Engine::instance().detach(storeId);
    listenersByStore().erase(storeId);
  }

  static jint count(jni::alias_ref<jclass>, jint storeId) { return flume::Engine::instance().count(storeId); }

  static jint viewType(jni::alias_ref<jclass>, jint storeId, jint position) {
    return flume::Engine::instance().viewType(storeId, position);
  }

  static jlong itemId(jni::alias_ref<jclass>, jint storeId, jint position) {
    return flume::Engine::instance().itemId(storeId, position);
  }

  static jni::local_ref<jni::JString> keyAt(jni::alias_ref<jclass>, jint storeId, jint position) {
    return jni::make_jstring(flume::Engine::instance().keyAt(storeId, position));
  }

  static jni::local_ref<jni::JArrayInt> stickyIndices(jni::alias_ref<jclass>, jint storeId) {
    return flume::android::intArray(flume::Engine::instance().stickyIndices(storeId));
  }

  static jni::local_ref<jni::JArrayInt> separatorBreaks(jni::alias_ref<jclass>, jint storeId) {
    return flume::android::intArray(flume::Engine::instance().separatorBreaks(storeId));
  }

  // Each index followed by its lanes.
  static jni::local_ref<jni::JArrayInt> wideRows(jni::alias_ref<jclass>, jint storeId) {
    std::vector<int> flat;
    for (const auto& [index, span] : flume::Engine::instance().wideRows(storeId)) flat.insert(flat.end(), {index, span});
    return flume::android::intArray(flat);
  }

  static jni::local_ref<JFlumeBatch> bind(jni::alias_ref<jclass>, jint storeId, jint holderId, jint index,
                                          jfloat widthDp, jfloat heightDp) {
    flume::OpBatch batch;
    if (!flume::Engine::instance().bind(storeId, holderId, index, widthDp, heightDp, batch)) return nullptr;
    return JFlumeBatch::create(batch);
  }

  static jni::local_ref<JFlumeBatch> relayout(jni::alias_ref<jclass>, jint storeId, jint holderId, jfloat mainDp) {
    flume::OpBatch batch;
    if (!flume::Engine::instance().relayout(storeId, holderId, mainDp, batch)) return nullptr;
    return JFlumeBatch::create(batch);
  }

  static jni::local_ref<jni::JArrayFloat> touchedAt(jni::alias_ref<jclass>, jint storeId, jint holderId, jni::alias_ref<jstring> pressId,
                                                    jfloat x, jfloat y) {
    const auto found = flume::Engine::instance().touchedAt(storeId, holderId, pressId->toStdString(), x, y);
    if (!found) return nullptr;
    const float point[] = {found->x, found->y};
    auto result = jni::JArrayFloat::newArray(2);
    result->setRegion(0, 2, point);
    return result;
  }

  // The steps in 3 bits each, the first one lowest, and above the four of them when the next one comes, -1 for never.
  static jlong packed(const flume::PressSteps& told, const flume::Press& press) {
    jlong steps = 0;
    for (int i = told.count - 1; i >= 0; i--) steps = steps << 3 | static_cast<jlong>(told.steps[i]);
    return press.wakeAt() * (1 << 12) | steps;
  }

  template <typename Step>
  static jlong stepOf(jni::alias_ref<jni::JArrayByte> state, Step step) {
    flume::Press press;
    state->getRegion(0, sizeof(press), reinterpret_cast<jbyte*>(&press));
    const flume::PressSteps told = step(press);
    state->setRegion(0, sizeof(press), reinterpret_cast<const jbyte*>(&press));
    return packed(told, press);
  }

  static jni::local_ref<jni::JArrayByte> newPress(jni::alias_ref<jclass>) {
    const flume::Press press;
    auto state = jni::JArrayByte::newArray(sizeof(press));
    state->setRegion(0, sizeof(press), reinterpret_cast<const jbyte*>(&press));
    return state;
  }

  static jlong pressDown(jni::alias_ref<jclass>, jni::alias_ref<jni::JArrayByte> state, jni::alias_ref<jni::JArrayInt> delays, jint longAfter,
                         jfloat x, jfloat y, jlong now) {
    jint given[4];
    delays->getRegion(0, 4, given);
    const flume::PressRules rules{.delayIn = given[0], .delayOut = given[1], .delayLong = given[2], .least = given[3]};
    return stepOf(state, [&](flume::Press& press) { return press.down(rules, longAfter, x, y, now); });
  }

  static jlong pressStep(jni::alias_ref<jclass>, jni::alias_ref<jni::JArrayByte> state, jint step, jboolean inside, jboolean takesLong,
                         jfloat x, jfloat y, jlong now) {
    return stepOf(state, [&](flume::Press& press) {
      switch (step) {
        case 0: return press.move(inside != 0, x, y, now);
        case 1: return press.up(now, takesLong != 0);
        case 2: return press.cancel(now);
        case 3: return press.wake(now);
        default: return press.drop();
      }
    });
  }

  static void releaseHolder(jni::alias_ref<jclass>, jint storeId, jint holderId) {
    flume::Engine::instance().releaseHolder(storeId, holderId);
  }

  static void invalidateMeasures(jni::alias_ref<jclass>, jint storeId) {
    flume::Engine::instance().invalidateMeasures(storeId);
  }

  static void refresh(jni::alias_ref<jclass>, jint storeId) { flume::Engine::instance().refresh(storeId); }

  static jboolean applyNow(jni::alias_ref<jclass>, jint storeId) {
    return flume::Engine::instance().applyNow(storeId) ? JNI_TRUE : JNI_FALSE;
  }

  static void setRowShape(jni::alias_ref<jclass>, jint storeId, jboolean horizontal, jboolean inverted, jint lanes,
                          jboolean rightToLeft, jboolean swapsSides) {
    const flume::ReadingDirection direction{rightToLeft == JNI_TRUE, swapsSides == JNI_TRUE, true, true};
    flume::Engine::instance().setRowShape(storeId, {horizontal == JNI_TRUE, inverted == JNI_TRUE, lanes, direction});
  }

  static void setStatsEnabled(jni::alias_ref<jclass>, jboolean enabled) {
    flume::Engine::instance().setStatsEnabled(enabled);
  }

  static std::unordered_map<int, std::unique_ptr<flume::android::AndroidStoreListener>>& listenersByStore() {
    static std::unordered_map<int, std::unique_ptr<flume::android::AndroidStoreListener>> listeners;
    return listeners;
  }

  static void registerNatives() {
    javaClassStatic()->registerNatives({
        makeNativeMethod("createBindingsInstaller", JFlumeJni::createBindingsInstaller),
        makeNativeMethod("attach", JFlumeJni::attach),
        makeNativeMethod("detach", JFlumeJni::detach),
        makeNativeMethod("count", JFlumeJni::count),
        makeNativeMethod("viewType", JFlumeJni::viewType),
        makeNativeMethod("itemId", JFlumeJni::itemId),
        makeNativeMethod("keyAt", JFlumeJni::keyAt),
        makeNativeMethod("stickyIndices", JFlumeJni::stickyIndices),
        makeNativeMethod("separatorBreaks", JFlumeJni::separatorBreaks),
        makeNativeMethod("wideRows", JFlumeJni::wideRows),
        makeNativeMethod("bind", JFlumeJni::bind),
        makeNativeMethod("relayout", JFlumeJni::relayout),
        makeNativeMethod("touchedAt", JFlumeJni::touchedAt),
        makeNativeMethod("newPress", JFlumeJni::newPress),
        makeNativeMethod("pressDown", JFlumeJni::pressDown),
        makeNativeMethod("pressStep", JFlumeJni::pressStep),
        makeNativeMethod("releaseHolder", JFlumeJni::releaseHolder),
        makeNativeMethod("invalidateMeasures", JFlumeJni::invalidateMeasures),
        makeNativeMethod("refresh", JFlumeJni::refresh),
        makeNativeMethod("applyNow", JFlumeJni::applyNow),
        makeNativeMethod("setRowShape", JFlumeJni::setRowShape),
        makeNativeMethod("setStatsEnabled", JFlumeJni::setStatsEnabled),
    });
  }
};

}  // namespace facebook::react

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return facebook::jni::initialize(vm, [] {
    facebook::react::JFlumeJni::registerNatives();
    flume::android::registerModelNatives();
  });
}
