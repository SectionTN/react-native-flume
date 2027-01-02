#include "FlumeModelJni.h"

#include <fbjni/fbjni.h>

#include <algorithm>
#include <cmath>
#include <optional>
#include <vector>

#include "bindings/Engine.h"
#include "core/EndFollow.h"
#include "core/LockedLayout.h"
#include "core/ListOpsArrays.h"
#include "core/ListRows.h"
#include "core/SnapTarget.h"

namespace flume::android {

namespace jni = facebook::jni;

namespace {

// One view's model in px: the layout, its geometry, the rows and full-span positions it was last given, and the end follow.
struct ViewModel {
  SharedLayout layout;
  ListLayoutConfig config;
  ListRows rows;
  std::vector<int> fullSpan;
  std::vector<int> wide;  // the store's, each index followed by its lanes
  EndFollow follow;

  LaneSpans spans() const {
    LaneSpans spans(fullSpan);
    for (const auto& [index, span] : widePairs(wide, rows.dataCount)) spans.wide.emplace_back(rows.position(index), span);
    return spans;
  }
};

ViewModel& modelOf(jlong handle) { return *reinterpret_cast<ViewModel*>(handle); }

std::vector<int> intsOf(jni::alias_ref<jni::JArrayInt> array) {
  if (!array) return {};
  const auto size = array->size();
  auto region = array->getRegion(0, size);
  return std::vector<int>(region.get(), region.get() + size);
}

std::vector<float> floatsOf(jni::alias_ref<jni::JArrayFloat> array) {
  if (!array) return {};
  const auto size = array->size();
  auto region = array->getRegion(0, size);
  return std::vector<float>(region.get(), region.get() + size);
}

std::vector<double> doublesOf(jni::alias_ref<jni::JArrayDouble> array) {
  if (!array) return {};
  const auto size = array->size();
  auto region = array->getRegion(0, size);
  return std::vector<double>(region.get(), region.get() + size);
}

// Asks the view for the length of a row it has not laid out.
struct JRowMeasure : jni::JavaClass<JRowMeasure> {
  static constexpr auto kJavaDescriptor = "Lme/sectiontn/flume/RowMeasure;";

  float lengthPx(int position) const {
    static const auto method = javaClassStatic()->getMethod<jfloat(jint)>("lengthPx");
    return method(self(), position);
  }
};

// The header, footer and empty row positions follow the rows, which change with the data.
void setRows(ViewModel& model, const ListRows& rows) {
  model.rows = rows;
  model.config.dataStart = rows.headerCount();
  model.config.afterData = rows.footer ? 1 : 0;
  model.config.emptyIndex = rows.hasEmptyRow() ? rows.headerCount() : -1;
}

// The same ids as FlumeAdapter.getItemViewType: the store's type for a data row, the list component's own for the rest.
ListLayout::TypeOf typeOf(int storeId, const ListRows& rows) {
  return [storeId, rows](int position) {
    switch (rows.kind(position)) {
      case RowKind::Header:
        return kHeaderViewType;
      case RowKind::Data:
        return Engine::instance().viewType(storeId, rows.dataIndex(position));
      case RowKind::Empty:
        return kEmptyViewType;
      case RowKind::Footer:
        return kFooterViewType;
    }
    return kFooterViewType;
  };
}

struct JFlumeModel : jni::JavaClass<JFlumeModel> {
  static constexpr auto kJavaDescriptor = "Lme/sectiontn/flume/FlumeJni;";

  static jlong modelCreate(jni::alias_ref<jclass>) { return reinterpret_cast<jlong>(new ViewModel()); }

  static void modelDrop(jni::alias_ref<jclass>, jlong handle) { delete reinterpret_cast<ViewModel*>(handle); }

  // The order of OffsetModelConfig.floats and ints.
  static void modelConfigure(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayFloat> floats,
                             jni::alias_ref<jni::JArrayInt> ints, jni::alias_ref<jni::JArrayInt> fullSpan) {
    ViewModel& model = modelOf(handle);
    const std::vector<float> f = floatsOf(floats);
    const std::vector<int> i = intsOf(ints);
    if (f.size() < 12 || i.size() < 6) return;
    ListLayoutConfig& config = model.config;
    config.paddingStart = f[0];
    config.paddingEnd = f[1];
    config.paddingCrossStart = f[2];
    config.paddingCrossEnd = f[3];
    config.estimatedItemLength = f[4];
    config.estimateFloor = f[5];
    config.separator = f[6];
    config.mainGap = f[7];
    config.gridRowGap = f[8];
    config.crossGap = f[9];
    config.laneInsetStart = f[10];
    config.laneInsetEnd = f[11];
    config.keyboardRoom = f.size() > 12 ? f[12] : 0;
    config.horizontal = i[0] != 0;
    config.inverted = i[1] != 0;
    config.lanes = i[2];
    config.stackFromEnd = i[3] != 0;
    config.justify = static_cast<ListLayoutConfig::Justify>(std::clamp(i[4], 0, 2));
    config.growFooter = i[5] != 0;
    config.contentGrows = i.size() > 6 && i[6] != 0;
    config.masonry = i.size() > 7 && i[7] != 0;
    config.masonryInTurn = i.size() > 8 && i[8] != 0;
    config.rightToLeft = i.size() > 9 && i[9] != 0;
    model.fullSpan = intsOf(fullSpan);
    model.layout->configure(config, model.spans());
  }

  // JS asks this model where the store's rows are from here on.
  static void modelShare(jni::alias_ref<jclass>, jlong handle, jint storeId) {
    Engine::instance().shareLayout(storeId, modelOf(handle).layout);
  }

  // The store's data changed and no row moved.
  static void modelKeepRows(jni::alias_ref<jclass>, jlong handle, jint storeId) {
    modelOf(handle).layout.access().keeps(Engine::instance().dataVersion(storeId));
  }

  static jint modelShowWindow(jni::alias_ref<jclass>, jlong handle, jdouble exactPx, jint offsetPx, jint leftPx, jint lengthPx,
                              jint crossPx, jfloat density, jint first, jint last) {
    const ViewModel& model = modelOf(handle);
    const auto layout = model.layout.access();
    LayoutWindow window;
    window.length = static_cast<float>(lengthPx);
    window.cross = static_cast<float>(crossPx);
    window.scale = density;
    window.start = model.config.inverted ? layout->contentLength(window.length) - window.length - exactPx : exactPx;
    window.ahead = offsetPx - exactPx;
    window.left = leftPx;
    window.rows = {first, last};
    layout.show(window);
    return layout.shown() ? layout.shown()->reading.first : -1;
  }

  // The lengths the app gave the store's rows, from dp to px.
  static void modelSetKnown(jni::alias_ref<jclass>, jlong handle, jint storeId, jfloat density) {
    std::vector<float> lengths = Engine::instance().rowLengths(storeId);
    for (float& length : lengths) length *= density;
    modelOf(handle).layout->setKnown(std::move(lengths));
  }

  // When only the lengths changed. Whether a row has another one.
  static jboolean modelTakeKnown(jni::alias_ref<jclass>, jlong handle) {
    return modelOf(handle).layout->takeKnown() ? JNI_TRUE : JNI_FALSE;
  }

  static void modelSetBreaks(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayInt> breaks) {
    modelOf(handle).layout->setBreaks(intsOf(breaks));
  }

  static void modelSetWideRows(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayInt> wide) {
    modelOf(handle).wide = intsOf(wide);
  }

  static void modelReset(jni::alias_ref<jclass>, jlong handle, jint storeId, jboolean header, jint dataCount,
                         jboolean emptyComponent, jboolean footer) {
    ViewModel& model = modelOf(handle);
    setRows(model, ListRows{header != 0, dataCount, emptyComponent != 0, footer != 0});
    // In one step, so no other thread sees the new header over the old rows.
    const auto layout = model.layout.access();
    layout->configure(model.config, model.spans());
    layout->reset(model.rows.itemCount(), typeOf(storeId, model.rows));
    layout.holds(Engine::instance().dataVersion(storeId));
  }

  static void modelApply(jni::alias_ref<jclass>, jlong handle, jint storeId, jboolean header, jint dataCount,
                         jboolean emptyComponent, jboolean footer, jboolean reset, jni::alias_ref<jni::JArrayInt> removed,
                         jni::alias_ref<jni::JArrayInt> inserted, jni::alias_ref<jni::JArrayInt> moved,
                         jni::alias_ref<jni::JArrayInt> changed, jni::alias_ref<jni::JArrayInt> fullSpan) {
    ViewModel& model = modelOf(handle);
    setRows(model, ListRows{header != 0, dataCount, emptyComponent != 0, footer != 0});
    model.fullSpan = intsOf(fullSpan);
    const ListOps dataOps = listOpsFromArrays(reset != 0, intsOf(removed), intsOf(inserted), intsOf(moved), intsOf(changed));
    const auto layout = model.layout.access();
    layout->configure(model.config, model.spans());
    layout->apply(model.rows.positions(dataOps), model.rows.itemCount(), typeOf(storeId, model.rows), model.spans());
    const uint64_t data = Engine::instance().dataVersion(storeId);
    if (dataOps.reset || !dataOps.removed.empty() || !dataOps.inserted.empty() || !dataOps.moved.empty()) layout.holds(data);
    else layout.keeps(data);
  }

  // A header, footer or empty component toggle moves one row, so the data rows keep their measured lengths.
  static void modelComponents(jni::alias_ref<jclass>, jlong handle, jint storeId, jboolean header, jint dataCount,
                              jboolean emptyComponent, jboolean footer, jni::alias_ref<jni::JArrayInt> fullSpan) {
    ViewModel& model = modelOf(handle);
    const ListRows before = model.rows;
    setRows(model, ListRows{header != 0, dataCount, emptyComponent != 0, footer != 0});
    model.fullSpan = intsOf(fullSpan);
    const auto layout = model.layout.access();
    layout->configure(model.config, model.spans());
    layout->apply(before.componentOps(model.rows), model.rows.itemCount(), typeOf(storeId, model.rows), model.spans());
  }

  static jint modelPush(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayInt> positions,
                        jni::alias_ref<jni::JArrayFloat> lengths, jni::alias_ref<jni::JArrayInt> views, jint count,
                        jint laidOut) {
    const std::vector<int> at = intsOf(positions);
    const std::vector<float> values = floatsOf(lengths);
    const std::vector<int> whole = intsOf(views);
    const size_t size = std::min({static_cast<size_t>(std::max(0, count)), at.size(), values.size(), whole.size()});
    return modelOf(handle).layout->setLengths(at.data(), values.data(), static_cast<int>(size), laidOut, whole.data());
  }

  static void modelInvalidate(jni::alias_ref<jclass>, jlong handle, jboolean resized) {
    modelOf(handle).layout->invalidateLengths(resized == JNI_TRUE);
  }

  static void modelScroll(jni::alias_ref<jclass>, jlong handle, jboolean began) {
    const auto layout = modelOf(handle).layout.access();
    if (began == JNI_TRUE) {
      layout->scrollBegan();
    } else {
      layout->scrollEnded();
    }
  }

  static void modelTakeMeans(jni::alias_ref<jclass>, jlong handle) { modelOf(handle).layout->takeMeans(); }

  static jboolean modelCatchUp(jni::alias_ref<jclass>, jlong handle, jint firstShown, jint lastShown) {
    return modelOf(handle).layout->catchUp(firstShown, lastShown) ? JNI_TRUE : JNI_FALSE;
  }

  // Five numbers for each item between two offsets: its position, x, y, width and height. A single item with no offsets.
  static jni::local_ref<jni::JArrayDouble> modelTiles(jni::alias_ref<jclass>, jlong handle, jint position, jdouble startPx,
                                                      jdouble endPx, jint widthPx, jint viewportPx) {
    const auto layout = modelOf(handle).layout.access();
    const auto viewport = static_cast<float>(viewportPx);
    const std::vector<int> items = position >= 0 ? std::vector<int>{position} : layout->itemsIn(startPx, endPx, viewport);
    std::vector<jdouble> values;
    values.reserve(items.size() * 5);
    for (int item : items) {
      const ItemRect rect = layout->rectOf(item, static_cast<float>(widthPx), viewport);
      values.insert(values.end(), {static_cast<jdouble>(item), rect.x, rect.y, rect.width, rect.height});
    }
    auto out = jni::JArrayDouble::newArray(values.size());
    out->setRegion(0, static_cast<jsize>(values.size()), values.data());
    return out;
  }

  static void modelShow(jni::alias_ref<jclass>, jlong handle, jint first, jint last) { modelOf(handle).layout->show(first, last); }

  static void modelSee(jni::alias_ref<jclass>, jlong handle, jint startPx, jint endPx, jint viewportPx) {
    modelOf(handle).layout->see(startPx, endPx, static_cast<float>(viewportPx));
  }

  static jboolean modelStays(jni::alias_ref<jclass>, jlong handle, jint position) { return modelOf(handle).layout->stays(position); }

  static jni::local_ref<jni::JArrayInt> modelAhead(jni::alias_ref<jclass>, jlong handle, jint position, jint most) {
    const std::vector<int> items = modelOf(handle).layout->ahead(position, most);
    auto out = jni::JArrayInt::newArray(items.size());
    out->setRegion(0, static_cast<jsize>(items.size()), items.data());
    return out;
  }

  static jni::local_ref<jni::JArrayInt> modelUnmeasuredBefore(jni::alias_ref<jclass>, jlong handle, jint position) {
    const std::vector<int> items = modelOf(handle).layout->unmeasuredBefore(position);
    auto out = jni::JArrayInt::newArray(items.size());
    out->setRegion(0, static_cast<jsize>(items.size()), items.data());
    return out;
  }

  static jdouble modelStart(jni::alias_ref<jclass>, jlong handle, jint position, jint viewportPx) {
    ViewModel& model = modelOf(handle);
    const ItemRect rect = model.layout->rectOf(position, 0, static_cast<float>(viewportPx));
    return model.config.horizontal ? rect.x : rect.y;
  }

  static jint modelItemLength(jni::alias_ref<jclass>, jlong handle, jint position) {
    const auto layout = modelOf(handle).layout.access();
    if (position < 0 || position >= layout->count()) return 0;
    return static_cast<jint>(std::lround(layout->itemLength(position)));
  }

  static jdouble modelContentLength(jni::alias_ref<jclass>, jlong handle, jint viewportPx) {
    return modelOf(handle).layout->contentLength(static_cast<float>(viewportPx));
  }

  static jdouble modelContentBox(jni::alias_ref<jclass>, jlong handle, jint viewportPx) {
    return modelOf(handle).layout->contentBox(static_cast<float>(viewportPx));
  }

  static jboolean modelMeasuredWithin(jni::alias_ref<jclass>, jlong handle, jint lengthPx) {
    return modelOf(handle).layout->measuredWithin(static_cast<float>(lengthPx)) ? JNI_TRUE : JNI_FALSE;
  }

  static jni::local_ref<jni::JArrayDouble> modelLanding(jni::alias_ref<jclass>, jlong handle, jdouble contentOffsetPx,
                                                        jint viewportPx) {
    const OffsetLanding landing = modelOf(handle).layout->landingAt(contentOffsetPx, static_cast<float>(viewportPx));
    auto out = jni::JArrayDouble::newArray(2);
    const jdouble values[] = {static_cast<jdouble>(landing.index), landing.remainder};
    out->setRegion(0, 2, values);
    return out;
  }

  static_assert(static_cast<int>(SnapAlign::Start) == 0 && static_cast<int>(SnapAlign::Center) == 1 &&
                    static_cast<int>(SnapAlign::End) == 2,
                "Kotlin sends SnapAlign.ordinal");

  // The order of SnapConfig.flags.
  static SnapConfig snapConfigOf(jdouble intervalPx, jni::alias_ref<jni::JArrayDouble> offsetsPx,
                                 jni::alias_ref<jni::JArrayInt> positions, jni::alias_ref<jni::JArrayInt> flags) {
    const std::vector<int> f = intsOf(flags);
    SnapConfig config;
    if (f.size() < 5) return config;
    config.interval = intervalPx;
    config.offsets = doublesOf(offsetsPx);
    config.indices = intsOf(positions);
    config.paging = f[0] != 0;
    if (f[1] >= 0) config.align = static_cast<SnapAlign>(f[1]);
    config.toStart = f[2] != 0;
    config.toEnd = f[3] != 0;
    config.disableIntervalMomentum = f[4] != 0;
    return config;
  }

  // Null leaves the release to its momentum, else the offset, its position and alignment.
  static jni::local_ref<jni::JArrayDouble> modelSnap(jni::alias_ref<jclass>, jlong handle, jdouble intervalPx,
                                                     jni::alias_ref<jni::JArrayDouble> offsetsPx,
                                                     jni::alias_ref<jni::JArrayInt> positions,
                                                     jni::alias_ref<jni::JArrayInt> flags, jdouble offsetPx,
                                                     jdouble landingPx, jdouble velocity, jint viewportPx,
                                                     jni::alias_ref<JRowMeasure> measure) {
    const SnapConfig config = snapConfigOf(intervalPx, offsetsPx, positions, flags);
    if (!config.active()) return nullptr;
    // On a copy, as it binds the rows on the way.
    const ListLayout layout = *modelOf(handle).layout.access();
    const std::optional<SnapTarget> target = snapTarget(config, SnapRelease{offsetPx, landingPx, velocity}, layout,
                                                        static_cast<float>(viewportPx),
                                                        [&](int position) { return measure->lengthPx(position); });
    if (!target) return nullptr;
    auto out = jni::JArrayDouble::newArray(3);
    const jdouble values[] = {target->offset, static_cast<jdouble>(target->index), static_cast<jdouble>(target->align)};
    out->setRegion(0, 3, values);
    return out;
  }

  static jdouble modelContentStart(jni::alias_ref<jclass>, jlong handle, jint position, jint viewportPx) {
    return modelOf(handle).layout->contentStartOf(position, static_cast<float>(viewportPx));
  }

  static jint modelScreenPx(jni::alias_ref<jclass>, jlong handle, jint from, jint to) {
    return modelOf(handle).layout->wholeBetween(from, to);
  }

  static jdouble modelViewError(jni::alias_ref<jclass>, jlong handle, jint position) {
    return modelOf(handle).layout->viewError(position);
  }

  static jdouble modelSnapDistance(jni::alias_ref<jclass>, jlong handle, jint position, jint align, jdouble offsetPx,
                                   jint viewportPx) {
    return snapDistance(position, static_cast<SnapAlign>(align), offsetPx, *modelOf(handle).layout.access(),
                        static_cast<float>(viewportPx));
  }

  // The order of SnapPoint.values: the position, the alignment, the padding, how far past, and whether it is on no point.
  static jni::local_ref<jni::JArrayDouble> modelSnapPoint(jni::alias_ref<jclass>, jlong handle, jdouble intervalPx,
                                                          jni::alias_ref<jni::JArrayDouble> offsetsPx,
                                                          jni::alias_ref<jni::JArrayInt> positions,
                                                          jni::alias_ref<jni::JArrayInt> flags, jdouble offsetPx,
                                                          jint viewportPx) {
    const std::optional<SnapPoint> point = snapPointAt(snapConfigOf(intervalPx, offsetsPx, positions, flags), offsetPx,
                                                       *modelOf(handle).layout.access(), static_cast<float>(viewportPx));
    if (!point) return nullptr;
    auto out = jni::JArrayDouble::newArray(5);
    const jdouble values[] = {static_cast<jdouble>(point->index), static_cast<jdouble>(point->align),
                              point->padded ? 1.0 : 0.0, point->past, point->free ? 1.0 : 0.0};
    out->setRegion(0, 5, values);
    return out;
  }

  // NaN once the item is gone.
  static jdouble modelSnapPointOffset(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayDouble> point,
                                      jdouble intervalPx, jni::alias_ref<jni::JArrayDouble> offsetsPx,
                                      jni::alias_ref<jni::JArrayInt> positions, jni::alias_ref<jni::JArrayInt> flags,
                                      jdouble offsetPx, jint viewportPx) {
    const std::vector<double> p = doublesOf(point);
    if (p.size() < 5) return NAN;
    const SnapPoint at{static_cast<int>(p[0]), static_cast<SnapAlign>(static_cast<int>(p[1])), p[2] != 0, p[3], p[4] != 0};
    return snapPointOffset(at, snapConfigOf(intervalPx, offsetsPx, positions, flags), offsetPx, *modelOf(handle).layout.access(),
                           static_cast<float>(viewportPx))
        .value_or(NAN);
  }

  // The order of FollowConfig.thresholds and flags.
  static void modelFollowConfigure(jni::alias_ref<jclass>, jlong handle, jni::alias_ref<jni::JArrayDouble> thresholds,
                                   jni::alias_ref<jni::JArrayInt> flags) {
    const std::vector<double> t = doublesOf(thresholds);
    const std::vector<int> f = intsOf(flags);
    if (t.size() < 2 || f.size() < 7) return;
    FollowConfig config;
    config.thresholdViewports = t[0];
    config.thresholdPoints = t[1];
    config.enabled = f[0] != 0;
    config.animateAppend = f[1] != 0;
    config.onData = f[2] != 0;
    config.appendOnly = f[3] != 0;
    config.onItemLayout = f[4] != 0;
    config.onComponentLayout = f[5] != 0;
    config.onViewport = f[6] != 0;
    modelOf(handle).follow.configure(config);
  }

  static void modelFollowRested(jni::alias_ref<jclass>, jlong handle, jdouble distancePx, jint viewportPx) {
    modelOf(handle).follow.rested(distancePx, viewportPx);
  }

  static void modelFollowDragBegan(jni::alias_ref<jclass>, jlong handle) { modelOf(handle).follow.dragBegan(); }

  static void modelFollowDragEnded(jni::alias_ref<jclass>, jlong handle, jdouble distancePx, jint viewportPx) {
    modelOf(handle).follow.dragEnded(distancePx, viewportPx);
  }

  static void modelFollowCommandStarted(jni::alias_ref<jclass>, jlong handle, jboolean toEnd, jboolean underFinger) {
    modelOf(handle).follow.commandStarted(toEnd != JNI_FALSE, underFinger != JNI_FALSE);
  }

  static void modelFollowCommandEnded(jni::alias_ref<jclass>, jlong handle, jdouble distancePx, jint viewportPx) {
    modelOf(handle).follow.commandEnded(distancePx, viewportPx);
  }

  static jboolean modelFollowing(jni::alias_ref<jclass>, jlong handle) {
    return modelOf(handle).follow.following() ? JNI_TRUE : JNI_FALSE;
  }

  static_assert(static_cast<int>(FollowTrigger::Data) == 0 && static_cast<int>(FollowTrigger::Append) == 1 &&
                    static_cast<int>(FollowTrigger::ItemLayout) == 2 &&
                    static_cast<int>(FollowTrigger::ComponentLayout) == 3 && static_cast<int>(FollowTrigger::Viewport) == 4,
                "Kotlin sends FollowTrigger.ordinal");

  static jboolean modelFollows(jni::alias_ref<jclass>, jlong handle, jint trigger) {
    if (trigger < 0 || trigger > static_cast<jint>(FollowTrigger::Viewport)) return JNI_FALSE;
    return modelOf(handle).follow.follows(static_cast<FollowTrigger>(trigger)) ? JNI_TRUE : JNI_FALSE;
  }

  static void registerNatives() {
    javaClassStatic()->registerNatives({
        makeNativeMethod("modelCreate", JFlumeModel::modelCreate),
        makeNativeMethod("modelDrop", JFlumeModel::modelDrop),
        makeNativeMethod("modelConfigure", JFlumeModel::modelConfigure),
        makeNativeMethod("modelSetBreaks", JFlumeModel::modelSetBreaks),
        makeNativeMethod("modelShare", JFlumeModel::modelShare),
        makeNativeMethod("modelKeepRows", JFlumeModel::modelKeepRows),
        makeNativeMethod("modelShowWindow", JFlumeModel::modelShowWindow),
        makeNativeMethod("modelSetKnown", JFlumeModel::modelSetKnown),
        makeNativeMethod("modelTakeKnown", JFlumeModel::modelTakeKnown),
        makeNativeMethod("modelSetWideRows", JFlumeModel::modelSetWideRows),
        makeNativeMethod("modelReset", JFlumeModel::modelReset),
        makeNativeMethod("modelApply", JFlumeModel::modelApply),
        makeNativeMethod("modelComponents", JFlumeModel::modelComponents),
        makeNativeMethod("modelPush", JFlumeModel::modelPush),
        makeNativeMethod("modelInvalidate", JFlumeModel::modelInvalidate),
        makeNativeMethod("modelTakeMeans", JFlumeModel::modelTakeMeans),
        makeNativeMethod("modelCatchUp", JFlumeModel::modelCatchUp),
        makeNativeMethod("modelScroll", JFlumeModel::modelScroll),
        makeNativeMethod("modelTiles", JFlumeModel::modelTiles),
        makeNativeMethod("modelShow", JFlumeModel::modelShow),
        makeNativeMethod("modelSee", JFlumeModel::modelSee),
        makeNativeMethod("modelStays", JFlumeModel::modelStays),
        makeNativeMethod("modelAhead", JFlumeModel::modelAhead),
        makeNativeMethod("modelUnmeasuredBefore", JFlumeModel::modelUnmeasuredBefore),
        makeNativeMethod("modelStart", JFlumeModel::modelStart),
        makeNativeMethod("modelItemLength", JFlumeModel::modelItemLength),
        makeNativeMethod("modelContentLength", JFlumeModel::modelContentLength),
        makeNativeMethod("modelContentBox", JFlumeModel::modelContentBox),
        makeNativeMethod("modelMeasuredWithin", JFlumeModel::modelMeasuredWithin),
        makeNativeMethod("modelLanding", JFlumeModel::modelLanding),
        makeNativeMethod("modelSnap", JFlumeModel::modelSnap),
        makeNativeMethod("modelContentStart", JFlumeModel::modelContentStart),
        makeNativeMethod("modelScreenPx", JFlumeModel::modelScreenPx),
        makeNativeMethod("modelViewError", JFlumeModel::modelViewError),
        makeNativeMethod("modelSnapDistance", JFlumeModel::modelSnapDistance),
        makeNativeMethod("modelSnapPoint", JFlumeModel::modelSnapPoint),
        makeNativeMethod("modelSnapPointOffset", JFlumeModel::modelSnapPointOffset),
        makeNativeMethod("modelFollowConfigure", JFlumeModel::modelFollowConfigure),
        makeNativeMethod("modelFollowRested", JFlumeModel::modelFollowRested),
        makeNativeMethod("modelFollowDragBegan", JFlumeModel::modelFollowDragBegan),
        makeNativeMethod("modelFollowDragEnded", JFlumeModel::modelFollowDragEnded),
        makeNativeMethod("modelFollowCommandStarted", JFlumeModel::modelFollowCommandStarted),
        makeNativeMethod("modelFollowCommandEnded", JFlumeModel::modelFollowCommandEnded),
        makeNativeMethod("modelFollowing", JFlumeModel::modelFollowing),
        makeNativeMethod("modelFollows", JFlumeModel::modelFollows),
    });
  }
};

}  // namespace

void registerModelNatives() { JFlumeModel::registerNatives(); }

}  // namespace flume::android
