#include <cmath>
#include <memory>

#include <jsi/instrumentation.h>

#include "bindings/Engine.h"
#include "bindings/FlumeHost.h"
#include "doctest.h"
#include "fake_measurer.h"
#include "fake_worklets.h"
#include "hermes_rig.h"

namespace {

// A React runtime with __flume installed, as the bindings installer leaves it.
struct ReactSide {
  HermesRig rig;
  std::shared_ptr<QueueInvoker> invoker = std::make_shared<QueueInvoker>();
  ReactSide() { flume::FlumeHost::install(rig.rt(), invoker); }
};

struct NullListener : flume::StoreListener {
  void onListChanged(const flume::ListOps&, int) override {}
};

}  // namespace

TEST_CASE("a reload drops the reporter of the runtime it destroys") {
  auto before = std::make_unique<ReactSide>();
  before->rig.eval("__flume.setReporter(function () {})");
  before.reset();
  ReactSide after;
  after.rig.eval("globalThis.reported = ''; __flume.setReporter(function (level, message) { reported = message; })");
  flume::Engine::instance().warn("reported after a reload");
  after.invoker->drain(after.rig.rt());
  CHECK(after.rig.eval("reported").asString(after.rig.rt()).utf8(after.rig.rt()) == "reported after a reload");
}

TEST_CASE("a reload releases the flume runtime of the runtime it destroys") {
  auto before = std::make_unique<ReactSide>();
  auto flume = installFlumeRuntime(before->rig.rt());
  REQUIRE_FALSE(flume.expired());
  before.reset();
  CHECK(flume.expired());
  ReactSide after;
  CHECK_FALSE(installFlumeRuntime(after.rig.rt()).expired());
}

TEST_CASE("a reload sweeps the stores its runtime never released") {
  auto before = std::make_unique<ReactSide>();
  auto flume = installFlumeRuntime(before->rig.rt());
  int id = static_cast<int>(
      before->rig
          .eval("__flume.setScheduler({});"
                "var id = __flume.createStore();"
                "__flume.setData(id, ['a', 'b'], ['row'], new Int32Array([0, 0]), [0, 1], [{n: 1}, {n: 2}], true, false);"
                "__flume.setCell(id, function (item, index) {"
                "  'show source';"
                "  return {type: 'view', style: {height: 10}};"
                "});"
                "id")
          .asNumber());
  NullListener listener;
  auto& engine = flume::Engine::instance();
  REQUIRE(engine.attach(id, &listener, std::make_unique<FakeMeasurer>(), 1) == 2);
  flume::OpBatch out;
  REQUIRE(engine.bind(id, 1, 0, 300, NAN, out));
  REQUIRE_FALSE(out.ints.empty());
  before.reset();
  CHECK(engine.count(id) == 0);
  CHECK(flume.expired());
}

TEST_CASE("a warning reported before a reload is reported again after it") {
  auto before = std::make_unique<ReactSide>();
  before->rig.eval("__flume.setReporter(function () {})");
  flume::Engine::instance().warn("reported once per runtime");
  before->invoker->drain(before->rig.rt());
  before.reset();
  ReactSide after;
  after.rig.eval("globalThis.reported = ''; __flume.setReporter(function (level, message) { reported = message; })");
  flume::Engine::instance().warn("reported once per runtime");
  after.invoker->drain(after.rig.rt());
  CHECK(after.rig.eval("reported").asString(after.rig.rt()).utf8(after.rig.rt()) == "reported once per runtime");
}

namespace {

// A store with two rows, attached and bound once, as a mounted list leaves it.
int mountedStore(ReactSide& side, flume::StoreListener& listener) {
  int id = static_cast<int>(
      side.rig
          .eval("__flume.setScheduler({});"
                "var id = __flume.createStore();"
                "__flume.setData(id, ['a', 'b'], ['row'], new Int32Array([0, 0]), [0, 1], [{n: 1}, {n: 2}], true, false);"
                "__flume.setCell(id, function (item, index) {"
                "  'show source';"
                "  return {type: 'view', style: {height: 10}};"
                "});"
                "id")
          .asNumber());
  auto& engine = flume::Engine::instance();
  REQUIRE(engine.attach(id, &listener, std::make_unique<FakeMeasurer>(), 1) == 2);
  flume::OpBatch out;
  REQUIRE(engine.bind(id, 1, 0, 300, NAN, out));
  return id;
}

}  // namespace

TEST_CASE("deleting or overwriting the session global keeps the session") {
  ReactSide side;
  auto flume = installFlumeRuntime(side.rig.rt());
  NullListener listener;
  int id = mountedStore(side, listener);
  side.rig.eval("delete globalThis.__flumeSession; globalThis.__flumeSession = 0;");
  side.rig.rt().instrumentation().collectGarbage("test");
  CHECK(flume::Engine::instance().count(id) == 2);
  CHECK_FALSE(flume.expired());
}

TEST_CASE("the session global is read-only and hidden from enumeration") {
  ReactSide side;
  CHECK(side.rig
            .eval("var d = Object.getOwnPropertyDescriptor(globalThis, '__flumeSession');"
                  "!d.writable && !d.enumerable && !d.configurable && Object.keys(globalThis).indexOf('__flumeSession') < 0")
            .getBool());
}

TEST_CASE("a second install on the same runtime keeps its one session") {
  ReactSide side;
  auto flume = installFlumeRuntime(side.rig.rt());
  NullListener listener;
  int id = mountedStore(side, listener);
  CHECK_NOTHROW(flume::FlumeHost::install(side.rig.rt(), side.invoker));
  side.rig.rt().instrumentation().collectGarbage("test");
  CHECK(flume::Engine::instance().count(id) == 2);
  CHECK_FALSE(flume.expired());
}

namespace {

struct RecordingListener : flume::StoreListener {
  std::vector<flume::ListOps> calls;
  void onListChanged(const flume::ListOps& ops, int) override { calls.push_back(ops); }
};

// An attached store of three rows whose data said row 1 is sticky.
int stickyStore(ReactSide& side, flume::StoreListener& listener) {
  int id = static_cast<int>(
      side.rig
          .eval("__flume.setScheduler({});"
                "var id = __flume.createStore();"
                "__flume.setData(id, ['a', 'b', 'c'], ['row'], new Int32Array([0, 0, 0]), [], [], true, false, [1]);"
                "id")
          .asNumber());
  REQUIRE(flume::Engine::instance().attach(id, &listener, std::make_unique<FakeMeasurer>(), 1) == 3);
  return id;
}

}  // namespace

TEST_CASE("the reset of a cell kinds change carries the applied sticky indices") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  CHECK(flume::Engine::instance().stickyIndices(id) == std::vector<int>{1});
  side.rig.eval("__flume.setCellKinds(id, true, [])");
  REQUIRE_FALSE(listener.calls.empty());
  CHECK(listener.calls.back().reset);
  CHECK(listener.calls.back().sticky == std::vector<int>{1});
}

TEST_CASE("a reset says when only what draws the rows changed") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  side.rig.eval("__flume.setSeparatorCell(id, null)");
  REQUIRE_FALSE(listener.calls.empty());
  CHECK(listener.calls.back().reset);
  CHECK(listener.calls.back().sameRows);
  // Rows that React draws from here on are other rows for the list.
  side.rig.eval("__flume.setCellKinds(id, true, [])");
  CHECK(listener.calls.back().reset);
  CHECK_FALSE(listener.calls.back().sameRows);
}

TEST_CASE("a sticky-only change reaches the listener as empty ops") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  side.rig.eval("__flume.setStickyHeaderIndices(id, [0, 2])");
  REQUIRE_FALSE(listener.calls.empty());
  CHECK_FALSE(listener.calls.back().reset);
  CHECK(listener.calls.back().sticky == std::vector<int>{0, 2});
  CHECK(flume::Engine::instance().stickyIndices(id) == std::vector<int>{0, 2});
}

TEST_CASE("deferred data waits for its cells and applyNow applies it at once") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  listener.calls.clear();
  side.rig.eval(
      "__flume.setData(id, ['a', 'b', 'c', 'd'], ['row'], new Int32Array([0, 0, 0, 0]), [], [], true, true, [1]);");
  CHECK(listener.calls.empty());
  CHECK(flume::Engine::instance().applyNow(id));
  REQUIRE(listener.calls.size() == 1);
  CHECK(listener.calls.back().inserted == std::vector<flume::ListOps::Range>{{3, 1}});
  CHECK_FALSE(flume::Engine::instance().applyNow(id));
  CHECK(listener.calls.size() == 1);
}

TEST_CASE("a view hears of new data while the store still holds the old one") {
  struct Watcher : RecordingListener {
    int id = 0;
    std::vector<std::string> firstKeys;
    void onListWillChange() override { firstKeys.push_back(flume::Engine::instance().keyAt(id, 0)); }
  };
  ReactSide side;
  Watcher listener;
  listener.id = stickyStore(side, listener);
  side.rig.eval("__flume.setData(id, ['x', 'a', 'b', 'c'], ['row'], new Int32Array([0, 0, 0, 0]), [], [], true, false, [1]);");
  CHECK(listener.firstKeys == std::vector<std::string>{"a"});
  CHECK(flume::Engine::instance().keyAt(listener.id, 0) == "x");
  // Nothing new, so no layout for nothing.
  CHECK_FALSE(flume::Engine::instance().applyNow(listener.id));
  CHECK(listener.firstKeys.size() == 1);
}

TEST_CASE("applyNow before the deferred data arrives reports nothing applied") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  listener.calls.clear();
  CHECK_FALSE(flume::Engine::instance().applyNow(id));
  side.rig.eval(
      "__flume.setData(id, ['a', 'b', 'c', 'd'], ['row'], new Int32Array([0, 0, 0, 0]), [], [], true, true, [1]);");
  CHECK(flume::Engine::instance().applyNow(id));
  CHECK(listener.calls.size() == 1);
}

TEST_CASE("JS reads the layout with the version of its data, and hears which versions can still answer") {
  ReactSide side;
  RecordingListener listener;
  int id = stickyStore(side, listener);
  const auto text = [&](const std::string& code) {
    return side.rig.eval("JSON.stringify(" + code + ")").asString(side.rig.rt()).utf8(side.rig.rt());
  };
  CHECK(text("__flume.readLayout(id)") == "null");
  CHECK(text("__flume.readRow(id, 0)") == "null");

  flume::SharedLayout places;
  places->configure({}, {});
  places->reset(3, [](int) { return 0; });
  for (int i = 0; i < 3; i++) places->setLength(i, 100, -1);
  places.access().holds(flume::Engine::instance().dataVersion(id));
  places.access().show({50, 120, 80, 1});
  flume::Engine::instance().shareLayout(id, places);
  CHECK(text("__flume.readLayout(id)") == "[50,120,80,300,50,130,0,300,80,0,1,1]");
  CHECK(text("__flume.readRow(id, 2)") == "[1,0,200,80,100]");
  CHECK(text("__flume.readRow(id, 3)") == "[1]");
  // The new data waits for its cells, so the list still shows the first one.
  CHECK(text("__flume.setData(id, ['b'], ['row'], new Int32Array([0]), [], [], true, true, [])") == "[2,1,1,1]");
  CHECK(text("__flume.readLayout(id + 100)") == "null");
}
