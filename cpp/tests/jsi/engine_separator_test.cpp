#include <algorithm>
#include <array>
#include <cmath>
#include <memory>
#include <string>

#include "batch.h"
#include "bindings/Engine.h"
#include "bindings/FlumeHost.h"
#include "doctest.h"
#include "fake_measurer.h"
#include "fake_worklets.h"
#include "hermes_rig.h"

namespace {

// A React runtime with __flume and a flume runtime installed, so rows bind.
struct ReactSide {
  HermesRig rig;
  std::shared_ptr<QueueInvoker> invoker = std::make_shared<QueueInvoker>();
  ReactSide() {
    flume::FlumeHost::install(rig.rt(), invoker);
    installFlumeRuntime(rig.rt());
  }
};

struct NullListener : flume::StoreListener {
  void onListChanged(const flume::ListOps&, int) override {}
};

// Rows 10 pt tall, typed by typeIds, and a separator 1 pt tall whose text names its leading and trailing items.
int separatedStore(ReactSide& side, flume::StoreListener& listener, int count, const std::string& typeIds,
                   const std::string& reactTypes = "[]") {
  std::string keys, items;
  for (int i = 0; i < count; i++) {
    keys += (i ? ", '" : "'") + std::to_string(i) + "'";
    items += (i ? ", {n: " : "{n: ") + std::to_string(i) + "}";
  }
  std::string indices;
  for (int i = 0; i < count; i++) indices += (i ? ", " : "") + std::to_string(i);
  int id = static_cast<int>(
      side.rig
          .eval("__flume.setScheduler({});"
                "var id = __flume.createStore();"
                "__flume.setCellKinds(id, false, " +
                reactTypes +
                ");"
                "__flume.setData(id, [" +
                keys + "], ['row', 'react'], new Int32Array([" + typeIds + "]), [" + indices + "], [" + items +
                "], true, false);"
                "__flume.setCell(id, function (item, index) {"
                "  'show source';"
                "  return {type: 'view', style: {height: 10}};"
                "});"
                "__flume.setSeparatorCell(id, function (info) {"
                "  'show source';"
                "  var trailing = info.trailingItem === undefined ? 'none' : String(info.trailingItem.n);"
                "  return {type: 'text', text: info.leadingItem.n + '-' + trailing, style: {height: 1}};"
                "});"
                "id")
          .asNumber());
  REQUIRE(flume::Engine::instance().attach(id, &listener, std::make_unique<FakeMeasurer>(), 1) == count);
  return id;
}

flume::OpBatch bound(int id, int index) {
  flume::OpBatch out;
  REQUIRE(flume::Engine::instance().bind(id, index, index, 300, NAN, out));
  return out;
}

bool says(const flume::OpBatch& batch, const std::string& text) {
  return std::find(batch.strings.begin(), batch.strings.end(), text) != batch.strings.end();
}

}  // namespace

TEST_CASE("a separator worklet draws under every row but the last, with the next item") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  auto first = bound(id, 0);
  CHECK(says(first, "0-1"));
  CHECK(first.rootHeight == 11);
  auto last = bound(id, 2);
  CHECK_FALSE(says(last, "2-none"));
  CHECK(last.rootHeight == 10);
  // The last row keeps the composed root, so it never switches shape.
  CHECK(frameOf(last, 1).has_value());
}

TEST_CASE("a separator before a React row has no trailing item") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 1", "['react']");
  CHECK(says(bound(id, 1), "1-none"));
}

TEST_CASE("an inverted row shape puts the separator before the row") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  flume::Engine::instance().setRowShape(id, {false, true, 1});
  auto out = bound(id, 0);
  // The separator is created first: its box 1 at the top with the text 2 in it, the row view 3 under it.
  auto divider = frameOf(out, 1);
  auto row = frameOf(out, 3);
  REQUIRE(divider);
  REQUIRE(row);
  CHECK((*divider)[1] == 0);
  CHECK((*row)[1] == 1);
}

TEST_CASE("a row and its separator turn in a list that reads right to left") {
  ReactSide side;
  NullListener listener;
  const int id = separatedStore(side, listener, 2, "0, 0");
  side.rig.eval("__flume.setCell(" + std::to_string(id) + ", function () {"
                "  'show source';"
                "  return {type: 'view', style: {height: 10, paddingLeft: 30}, children: [{type: 'view', style: {width: 20}}]};"
                "});"
                "__flume.setSeparatorCell(" + std::to_string(id) + ", function () {"
                "  'show source';"
                "  return {type: 'view', style: {height: 1, marginLeft: 40}};"
                "});");
  flume::Engine::instance().setRowShape(id, {.direction = {.rightToLeft = true, .swapsSides = true}});
  const flume::OpBatch turned = bound(id, 0);
  CHECK(frameOf(turned, 2) == std::array<float, 4>{250, 0, 20, 0});
  CHECK(frameOf(turned, 3) == std::array<float, 4>{0, 10, 260, 1});
}

TEST_CASE("a row and a separator narrower than the list sit on the right in a list that reads right to left") {
  ReactSide side;
  NullListener listener;
  const int id = separatedStore(side, listener, 2, "0, 0");
  const std::string store = std::to_string(id);
  side.rig.eval("__flume.setCell(" + store + ", function () { 'show source'; return {type: 'view', style: {height: 10, width: 200}}; });"
                "__flume.setSeparatorCell(" + store + ", function () { 'show source'; return {type: 'view', style: {height: 1, width: 100}}; });");
  flume::Engine::instance().setRowShape(id, {.direction = {.rightToLeft = true}});
  const flume::OpBatch both = bound(id, 0);
  CHECK(frameOf(both, 1) == std::array<float, 4>{100, 0, 200, 10});
  CHECK(frameOf(both, 2) == std::array<float, 4>{200, 10, 100, 1});
  side.rig.eval("__flume.setSeparatorCell(" + store + ", null);");
  flume::OpBatch alone;
  REQUIRE(flume::Engine::instance().bind(id, 7, 0, 300, NAN, alone));
  CHECK(alone.rootWidth == 300);
  CHECK(frameOf(alone, 1) == std::array<float, 4>{100, 0, 200, 10});
}

TEST_CASE("three lanes leave the last grid row without a separator") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 10, "0, 0, 0, 0, 0, 0, 0, 0, 0, 0");
  flume::Engine::instance().setRowShape(id, {false, false, 3});
  CHECK(says(bound(id, 8), "8-9"));
  CHECK(bound(id, 9).rootHeight == 10);
}

TEST_CASE("clearing the separator worklet binds plain rows again") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  side.rig.eval("__flume.setSeparatorCell(id, null)");
  auto out = bound(id, 0);
  CHECK(out.rootHeight == 10);
  CHECK_FALSE(frameOf(out, 1).has_value());
}

namespace {

struct RecordingListener : flume::StoreListener {
  std::vector<flume::ListOps> calls;
  void onListChanged(const flume::ListOps& ops, int) override { calls.push_back(ops); }
};

}  // namespace

TEST_CASE("with a separator worklet an append lists the old last row as a neighbor") {
  ReactSide side;
  RecordingListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  listener.calls.clear();
  side.rig.eval(
      "__flume.setData(id, ['0', '1', '2', '3'], ['row', 'react'], new Int32Array([0, 0, 0, 0]), [3], [{n: 3}],"
      " true, false);");
  REQUIRE(listener.calls.size() == 1);
  CHECK(listener.calls.back().inserted == std::vector<flume::ListOps::Range>{{3, 1}});
  CHECK(listener.calls.back().neighbors == std::vector<int>{2});
}

TEST_CASE("relayout lays a bound row out again at a grid row's length without calling the worklet") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  bound(id, 0);
  side.rig.eval("__flume.setCell(id, function () { 'show source'; return {type: 'text', text: 'again'}; });");
  flume::OpBatch out;
  REQUIRE(flume::Engine::instance().relayout(id, 0, 30, out));
  CHECK_FALSE(says(out, "again"));
  CHECK(out.rootHeight == 30);
  CHECK(flume::Engine::instance().relayout(id, 0, NAN, out));
  CHECK(out.rootHeight == 11);
  CHECK_FALSE(flume::Engine::instance().relayout(id, 99, 30, out));
}

TEST_CASE("a break row binds without a separator") {
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  side.rig.eval("__flume.setStickyHeaderIndices(id, [], [1])");
  flume::Engine::instance().refresh(id);
  CHECK(says(bound(id, 0), "0-1"));
  CHECK_FALSE(says(bound(id, 1), "1-2"));
  CHECK(flume::Engine::instance().separatorBreaks(id) == std::vector<int>{1});
}

TEST_CASE("deferred spans wait for the platform, and join data that comes first") {
  using Wide = std::vector<std::pair<int, int>>;
  ReactSide side;
  NullListener listener;
  int id = separatedStore(side, listener, 3, "0, 0, 0");
  flume::Engine& engine = flume::Engine::instance();
  side.rig.eval("__flume.setStickyHeaderIndices(id, [], [], [0, 2], true)");
  CHECK(engine.wideRows(id).empty());
  CHECK(engine.applyNow(id));
  CHECK(engine.wideRows(id) == Wide{{0, 2}});
}
