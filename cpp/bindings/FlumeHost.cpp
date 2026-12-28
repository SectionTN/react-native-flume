#include "bindings/FlumeHost.h"

#include <worklets/Compat/StableApi.h>

#include <cmath>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "bindings/Engine.h"
#include "core/LockedLayout.h"
#include "core/ReadingDirection.h"
#include "bindings/JsiConverter.h"
#include "core/SeparatorRule.h"
#include "core/TreeParser.h"

namespace flume {

namespace jsi = facebook::jsi;

namespace {

const char* const kNames[] = {"install", "setScheduler", "createStore", "releaseStore", "setData", "changeItems",
                              "setCell", "setSeparatorCell", "setCellKinds", "setStickyHeaderIndices",
                              "setReporter", "measureRows", "layoutRows", "readLayout", "readRow", "addImages"};

std::vector<std::string> stringsOf(jsi::Runtime& rt, const jsi::Value& value) {
  std::vector<std::string> out;
  jsi::Array array = value.asObject(rt).asArray(rt);
  size_t size = array.size(rt);
  out.reserve(size);
  for (size_t i = 0; i < size; i++) out.push_back(array.getValueAtIndex(rt, i).asString(rt).utf8(rt));
  return out;
}

std::vector<int> intsOf(jsi::Runtime& rt, const jsi::Value& value) {
  std::vector<int> out;
  jsi::Array array = value.asObject(rt).asArray(rt);
  size_t size = array.size(rt);
  out.reserve(size);
  for (size_t i = 0; i < size; i++) out.push_back(static_cast<int>(array.getValueAtIndex(rt, i).asNumber()));
  return out;
}

std::vector<float> floatsOf(jsi::Runtime& rt, const jsi::Value& value) {
  std::vector<float> out;
  jsi::Array array = value.asObject(rt).asArray(rt);
  size_t size = array.size(rt);
  out.reserve(size);
  for (size_t i = 0; i < size; i++) out.push_back(static_cast<float>(array.getValueAtIndex(rt, i).asNumber()));
  return out;
}

jsi::Value numbers(jsi::Runtime& rt, const std::vector<double>& values) {
  jsi::Array array(rt, values.size());
  size_t i = 0;
  for (double value : values) array.setValueAtIndex(rt, i++, value);
  return jsi::Value(std::move(array));
}

std::vector<Value> valuesOf(jsi::Runtime& rt, const jsi::Value& value, Engine& engine) {
  std::vector<Value> out;
  jsi::Array array = value.asObject(rt).asArray(rt);
  size_t size = array.size(rt);
  out.reserve(size);
  bool truncated = false;
  for (size_t i = 0; i < size; i++) out.push_back(toValue(rt, array.getValueAtIndex(rt, i), &truncated));
  if (truncated) engine.warn("an item nests deeper than 64 levels and was cut there, is there a cycle?");
  return out;
}

std::unique_ptr<Node> treeOf(jsi::Runtime& rt, const jsi::Value& value, const AppImages* images) {
  if (value.isNull() || value.isUndefined()) return nullptr;
  return parseTree(toValue(rt, value), nullptr, images).root;
}

// The width and height of each row, NaN for one that does not parse. With separators every row lays out composed.
jsi::Value measureRows(jsi::Runtime& rt, RowMeasurer& measurer, const AppImages* images, const jsi::Value* args) {
  jsi::Array rows = args[0].asObject(rt).asArray(rt);
  std::optional<jsi::Array> separators;
  if (args[1].isObject()) separators = args[1].getObject(rt).asArray(rt);
  const bool horizontal = args[2].getBool();
  const bool inverted = args[3].getBool();
  const float width = static_cast<float>(args[4].asNumber());
  const float height = static_cast<float>(args[5].asNumber());
  const bool rightToLeft = args[7].getBool();
  const size_t size = rows.size(rt);
  jsi::Array out(rt, size * 2);
  for (size_t i = 0; i < size; i++) {
    RowMeasurer::Size measured{NAN, NAN};
    std::unique_ptr<Node> row = treeOf(rt, rows.getValueAtIndex(rt, i), images);
    if (row != nullptr) {
      if (separators) {
        row = composeRow(std::move(row), treeOf(rt, separators->getValueAtIndex(rt, i), images), horizontal, inverted);
      } else if (rightToLeft && !horizontal) {
        row = placeOnRight(std::move(row));
      }
      measured = measurer.measure(std::move(row), width, height);
    }
    out.setValueAtIndex(rt, i * 2, jsi::Value(static_cast<double>(measured.width)));
    out.setValueAtIndex(rt, i * 2 + 1, jsi::Value(static_cast<double>(measured.height)));
  }
  return jsi::Value(rt, out);
}

// For each row, the id, x, y, width and height of its nodes with a layoutId, one after the other, then the id and the numbers of
// each text with a linesId.
jsi::Value layoutRows(jsi::Runtime& rt, RowMeasurer& measurer, const jsi::Value* args) {
  jsi::Array rows = args[0].asObject(rt).asArray(rt);
  jsi::Array sizes = args[1].asObject(rt).asArray(rt);
  const ReadingDirection direction{.rightToLeft = args[3].getBool(), .swapsSides = args[4].getBool()};
  const size_t size = rows.size(rt);
  jsi::Array out(rt, size);
  for (size_t i = 0; i < size; i++) {
    const float width = static_cast<float>(sizes.getValueAtIndex(rt, i * 2).asNumber());
    const float height = static_cast<float>(sizes.getValueAtIndex(rt, i * 2 + 1).asNumber());
    RowMeasurer::Heard heard;
    if (std::unique_ptr<Node> row = treeOf(rt, rows.getValueAtIndex(rt, i), nullptr)) {
      applyDirection(*row, direction);
      // A width of its own is a row of a horizontal list.
      if (direction.rightToLeft && !std::isnan(width)) row = placeOnRight(std::move(row));
      heard = measurer.hear(std::move(row), width, height);
    }
    jsi::Array layouts(rt, heard.layouts.size() * 5);
    size_t at = 0;
    for (const auto& [id, frame] : heard.layouts) {
      layouts.setValueAtIndex(rt, at++, jsi::String::createFromUtf8(rt, id));
      for (float side : frame) layouts.setValueAtIndex(rt, at++, jsi::Value(static_cast<double>(side)));
    }
    jsi::Array texts(rt, heard.lines.size() * 2);
    at = 0;
    for (const auto& [id, lines] : heard.lines) {
      std::vector<double> all;
      for (const TextLine& l : lines) {
        all.insert(all.end(), {l.start, l.end, l.x, l.y, l.width, l.height, l.descender, l.capHeight, l.ascender, l.xHeight});
      }
      texts.setValueAtIndex(rt, at++, jsi::String::createFromUtf8(rt, id));
      texts.setValueAtIndex(rt, at++, numbers(rt, all));
    }
    jsi::Array row(rt, 2);
    row.setValueAtIndex(rt, 0, std::move(layouts));
    row.setValueAtIndex(rt, 1, std::move(texts));
    out.setValueAtIndex(rt, i, std::move(row));
  }
  return jsi::Value(rt, out);
}

jsi::Function hostFunction(jsi::Runtime& rt, const char* name, unsigned argc, jsi::HostFunctionType body) {
  return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), argc, std::move(body));
}

// Held by the React runtime only (FlumeHost is shared with the flume runtime), so it dies in that runtime's teardown.
class SessionEnd : public jsi::HostObject {
 public:
  explicit SessionEnd(int session) : session_(session) {}
  ~SessionEnd() override { Engine::instance().endSession(session_); }
  int session() const { return session_; }

 private:
  const int session_;
};

// Read-only, hidden and permanent, as jsi.cpp defines its own runtime data global, so JS cannot end the session.
void defineSessionGlobal(jsi::Runtime& rt, int session) {
  jsi::Object global = rt.global();
  jsi::Object descriptor(rt);
  descriptor.setProperty(rt, "value", jsi::Object::createFromHostObject(rt, std::make_shared<SessionEnd>(session)));
  descriptor.setProperty(rt, "writable", false);
  descriptor.setProperty(rt, "enumerable", false);
  descriptor.setProperty(rt, "configurable", false);
  global.getPropertyAsObject(rt, "Object")
      .getPropertyAsFunction(rt, "defineProperty")
      .call(rt, global, jsi::String::createFromAscii(rt, "__flumeSession"), descriptor);
}

}  // namespace

// A second install on the same runtime keeps its session: the global cannot be redefined.
void FlumeHost::install(jsi::Runtime& rt, std::shared_ptr<facebook::react::CallInvoker> invoker) {
  const jsi::Value existing = rt.global().getProperty(rt, "__flumeSession");
  int session;
  if (existing.isObject() && existing.getObject(rt).isHostObject<SessionEnd>(rt)) {
    session = existing.getObject(rt).getHostObject<SessionEnd>(rt)->session();
  } else {
    session = Engine::instance().beginSession(std::move(invoker));
    defineSessionGlobal(rt, session);
  }
  rt.global().setProperty(rt, "__flume", jsi::Object::createFromHostObject(rt, std::make_shared<FlumeHost>(session)));
}

std::vector<jsi::PropNameID> FlumeHost::getPropertyNames(jsi::Runtime& rt) {
  std::vector<jsi::PropNameID> names;
  for (const char* name : kNames) names.push_back(jsi::PropNameID::forAscii(rt, name));
  return names;
}

jsi::Value FlumeHost::get(jsi::Runtime& rt, const jsi::PropNameID& nameId) {
  std::string name = nameId.utf8(rt);
  Engine& engine = Engine::instance();
  if (name == "install") {
    return hostFunction(rt, "install", 0,
                        [&engine, session = session_](jsi::Runtime& rt, const jsi::Value&, const jsi::Value*, size_t) {
      engine.onInstall(session, rt);
      return jsi::Value::undefined();
    });
  }
  if (name == "setScheduler") {
    return hostFunction(rt, "setScheduler", 1,
                        [&engine, session = session_](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                                                      size_t count) {
                          if (count < 1) throw jsi::JSError(rt, "setScheduler needs the scheduler holder");
                          engine.setScheduler(session, worklets::getUISchedulerFromHolder(rt, args[0].asObject(rt)));
                          return jsi::Value::undefined();
                        });
  }
  if (name == "createStore") {
    return hostFunction(rt, "createStore", 0,
                        [&engine, session = session_](jsi::Runtime&, const jsi::Value&, const jsi::Value*, size_t) {
      return jsi::Value(engine.createStore(session));
    });
  }
  if (name == "releaseStore") {
    return hostFunction(rt, "releaseStore", 1,
                        [&engine](jsi::Runtime&, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count >= 1) engine.releaseStore(static_cast<int>(args[0].asNumber()));
                          return jsi::Value::undefined();
                        });
  }
  if (name == "setData") {
    return hostFunction(rt, "setData", 12,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 7) throw jsi::JSError(rt, "setData needs seven arguments");
                          const std::vector<uint64_t> versions = engine.setData(static_cast<int>(args[0].asNumber()), stringsOf(rt, args[1]),
                                         typesOf(rt, args[2], args[3]), intsOf(rt, args[4]),
                                         valuesOf(rt, args[5], engine), args[6].getBool(),
                                         count > 7 && args[7].getBool(),
                                         count > 8 ? intsOf(rt, args[8]) : std::vector<int>{},
                                         count > 9 ? intsOf(rt, args[9]) : std::vector<int>{},
                                         count > 10 ? intsOf(rt, args[10]) : std::vector<int>{},
                                         count > 11 ? floatsOf(rt, args[11]) : std::vector<float>{});
                          return numbers(rt, std::vector<double>(versions.begin(), versions.end()));
                        });
  }
  if (name == "changeItems") {
    return hostFunction(rt, "changeItems", 9,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 5) throw jsi::JSError(rt, "changeItems needs five arguments");
                          const std::vector<uint64_t> versions = engine.changeItems(
                              static_cast<int>(args[0].asNumber()), intsOf(rt, args[1]), stringsOf(rt, args[2]),
                              valuesOf(rt, args[3], engine), args[4].getBool(),
                              count > 5 ? intsOf(rt, args[5]) : std::vector<int>{},
                              count > 6 ? intsOf(rt, args[6]) : std::vector<int>{},
                              count > 7 ? intsOf(rt, args[7]) : std::vector<int>{},
                              count > 8 ? floatsOf(rt, args[8]) : std::vector<float>{});
                          return numbers(rt, std::vector<double>(versions.begin(), versions.end()));
                        });
  }
  if (name == "setStickyHeaderIndices") {
    return hostFunction(rt, "setStickyHeaderIndices", 6,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 2) throw jsi::JSError(rt, "setStickyHeaderIndices needs a store id and indices");
                          engine.setStickyHeaderIndices(static_cast<int>(args[0].asNumber()), intsOf(rt, args[1]),
                                                        count > 2 ? intsOf(rt, args[2]) : std::vector<int>{},
                                                        count > 3 ? intsOf(rt, args[3]) : std::vector<int>{},
                                                        count > 4 && args[4].getBool(),
                                                        count > 5 ? floatsOf(rt, args[5]) : std::vector<float>{});
                          return jsi::Value::undefined();
                        });
  }
  if (name == "setCell") {
    return hostFunction(rt, "setCell", 2,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 2) throw jsi::JSError(rt, "setCell needs a store id and a worklet");
                          std::shared_ptr<worklets::Serializable> worklet;
                          if (!args[1].isNull()) {
                            worklet = worklets::extractSerializable(rt, args[1], "react-native-flume: renderCell must be a worklet");
                          }
                          engine.setCell(static_cast<int>(args[0].asNumber()), std::move(worklet));
                          return jsi::Value::undefined();
                        });
  }
  if (name == "setSeparatorCell") {
    return hostFunction(rt, "setSeparatorCell", 2,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 1) throw jsi::JSError(rt, "setSeparatorCell needs a store id");
                          std::shared_ptr<worklets::Serializable> worklet;
                          if (count > 1 && !args[1].isNull() && !args[1].isUndefined()) {
                            worklet = worklets::extractSerializable(
                                rt, args[1], "react-native-flume: renderSeparatorCell must be a worklet");
                          }
                          engine.setSeparatorCell(static_cast<int>(args[0].asNumber()), std::move(worklet));
                          return jsi::Value::undefined();
                        });
  }
  if (name == "setCellKinds") {
    return hostFunction(rt, "setCellKinds", 4,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 3) throw jsi::JSError(rt, "setCellKinds needs a store id, a default and types");
                          engine.setCellKinds(static_cast<int>(args[0].asNumber()), args[1].getBool(),
                                              stringsOf(rt, args[2]),
                                              count > 3 ? args[3].asString(rt).utf8(rt) : "");
                          return jsi::Value::undefined();
                        });
  }
  if (name == "measureRows") {
    return hostFunction(rt, "measureRows", 8,
                        [&engine, session = session_](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                                                      size_t count) {
                          if (count < 8) throw jsi::JSError(rt, "measureRows needs eight arguments");
                          auto measurer = engine.rowMeasurer(static_cast<float>(args[6].asNumber()));
                          return measurer == nullptr ? jsi::Value::null()
                                                     : measureRows(rt, *measurer, engine.imagesOf(session).get(), args);
                        });
  }
  if (name == "layoutRows") {
    return hostFunction(rt, "layoutRows", 5,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 5) throw jsi::JSError(rt, "layoutRows needs five arguments");
                          auto measurer = engine.rowMeasurer(static_cast<float>(args[2].asNumber()));
                          return measurer == nullptr ? jsi::Value::null() : layoutRows(rt, *measurer, args);
                        });
  }
  // Both answer at once, null before the list's first layout, and end or start with the version of the data they are about.
  if (name == "readLayout") {
    return hostFunction(rt, "readLayout", 1,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 1) return jsi::Value::null();
                          const auto places = engine.sharedLayout(static_cast<int>(args[0].asNumber()));
                          const auto shown = places ? places->access().shown() : std::nullopt;
                          if (!shown) return jsi::Value::null();
                          const LayoutReading& r = shown->reading;
                          return numbers(rt, {r.offset, r.length, r.cross, r.content, r.fromStart, r.fromEnd, r.firstItem,
                                              r.items, r.itemsCross, static_cast<double>(r.first),
                                              static_cast<double>(r.last), static_cast<double>(shown->data)});
                        });
  }
  if (name == "readRow") {
    return hostFunction(rt, "readRow", 2,
                        [&engine](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args, size_t count) {
                          if (count < 2) return jsi::Value::null();
                          const auto places = engine.sharedLayout(static_cast<int>(args[0].asNumber()));
                          const auto row = places ? places->access().row(static_cast<int>(args[1].asNumber())) : std::nullopt;
                          if (!row) return jsi::Value::null();
                          const double data = static_cast<double>(row->data);
                          if (!row->rect) return numbers(rt, {data});
                          return numbers(rt, {data, row->rect->x, row->rect->y, row->rect->width, row->rect->height});
                        });
  }
  if (name == "addImages") {
    return hostFunction(rt, "addImages", 1,
                        [&engine, session = session_](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                                                      size_t count) {
                          if (count < 1) throw jsi::JSError(rt, "addImages needs the images");
                          jsi::Array images = args[0].asObject(rt).asArray(rt);
                          for (size_t i = 0; i < images.size(rt); i++) {
                            jsi::Array image = images.getValueAtIndex(rt, i).asObject(rt).asArray(rt);
                            engine.addImage(session, static_cast<int>(image.getValueAtIndex(rt, 0).asNumber()),
                                            {image.getValueAtIndex(rt, 1).asString(rt).utf8(rt),
                                             static_cast<float>(image.getValueAtIndex(rt, 2).asNumber()),
                                             static_cast<float>(image.getValueAtIndex(rt, 3).asNumber())});
                          }
                          return jsi::Value::undefined();
                        });
  }
  if (name == "setReporter") {
    return hostFunction(rt, "setReporter", 1,
                        [&engine, session = session_](jsi::Runtime& rt, const jsi::Value&, const jsi::Value* args,
                                                      size_t count) {
                          if (count < 1 || !args[0].isObject()) throw jsi::JSError(rt, "setReporter needs a function");
                          engine.setReporter(session, args[0].asObject(rt).asFunction(rt));
                          return jsi::Value::undefined();
                        });
  }
  return jsi::Value::undefined();
}

}  // namespace flume
