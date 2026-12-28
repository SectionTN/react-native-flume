#include "doctest.h"

#include <random>
#include <sstream>

#include "core/ListStore.h"
#include "values.h"

using Range = flume::ListOps::Range;

TEST_CASE("a first snapshot inserts everything") {
  flume::ListStore store;
  store.setPending({"a", "b", "c"}, {"t", "t", "u"}, {0, 1, 2}, {V(1), V(2), V(3)}, true);
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->inserted == std::vector<Range>{{0, 3}});
  CHECK(store.count() == 3);
  CHECK(store.typeIdAt(0) == 0);
  CHECK(store.typeIdAt(2) == 1);
  CHECK(store.itemAt(1).asNumber() == 2);
  CHECK(store.keyAt(2) == "c");
}

TEST_CASE("data is counted from 1, and the applied one is the newest that was sent") {
  flume::ListStore store;
  CHECK(store.dataVersion() == 0);
  store.setPending({"a"}, {"t"}, {0}, {V(1)}, true);
  CHECK(store.sentVersion() == 1);
  CHECK(store.dataVersion() == 0);
  store.applyPending();
  CHECK(store.dataVersion() == 1);
  // The second one replaces the first before its turn. Sticky rows alone are no new data.
  store.setPending({"a", "b"}, {"t", "t"}, {1}, {V(2)}, true);
  store.setPending({"a", "b", "c"}, {"t", "t", "t"}, {2}, {V(3)}, true);
  store.applyPending();
  CHECK(store.dataVersion() == 3);
  store.setSticky({0});
  store.applyPending();
  CHECK(store.dataVersion() == 3);
}

TEST_CASE("sticky indices apply sorted, so the last full span is found by a search") {
  flume::ListStore store;
  store.setPending({"a", "b", "c", "d"}, {"t", "t", "t", "t"}, {0, 1, 2, 3}, {V(1), V(2), V(3), V(4)}, true, {3, 0, 2});
  store.applyPending();
  CHECK(store.sticky() == std::vector<int>{0, 2, 3});
}

TEST_CASE("a reset carries the sticky indices of its own data") {
  flume::ListStore store;
  store.setPending({"a", "b", "c"}, {"t", "t", "t"}, {0, 1, 2}, {V(1), V(2), V(3)}, true, {0});
  store.applyPending();
  store.setPending({"c", "a", "b"}, {"t", "t", "t"}, {}, {}, false, {0, 2});
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->reset);
  CHECK(ops->sticky == std::vector<int>{0, 2});
  CHECK(store.sticky() == std::vector<int>{0, 2});
}

TEST_CASE("the newest sticky indices win across coalesced snapshots") {
  flume::ListStore store;
  const std::vector<std::string> keys{"a", "b", "c", "d"};
  const std::vector<std::string> types{"t", "t", "t", "t"};
  store.setPending(keys, types, {}, {}, true, {1});
  store.setPending(keys, types, {}, {}, true, {2});
  CHECK(store.applyPending()->sticky == std::vector<int>{2});
  store.setSticky({1});
  store.setPending(keys, types, {}, {}, true, {3});
  CHECK(store.applyPending()->sticky == std::vector<int>{3});
}

TEST_CASE("a sticky-only change applies as empty ops") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {}, {}, true, {0});
  store.applyPending();
  CHECK(store.setSticky({1}));
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK_FALSE(ops->reset);
  CHECK(ops->removed.empty());
  CHECK(ops->inserted.empty());
  CHECK(ops->moved.empty());
  CHECK(ops->changed.empty());
  CHECK(ops->sticky == std::vector<int>{1});
  CHECK(store.sticky() == std::vector<int>{1});
}

TEST_CASE("a sticky-only change joins pending data") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {}, {}, true, {});
  CHECK_FALSE(store.setSticky({0}));
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->sticky == std::vector<int>{0});
}

TEST_CASE("sticky indices outside the data are dropped") {
  flume::ListStore store;
  store.setPending({"a", "b", "c"}, {"t", "t", "t"}, {}, {}, true, {0, 3, 7});
  CHECK(store.applyPending()->sticky == std::vector<int>{0});
}

TEST_CASE("coalesced snapshots diff against the applied order") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {0, 1}, {V(1), V(2)}, true);
  store.applyPending();
  store.setPending({"a", "b", "c"}, {"t", "t", "t"}, {2}, {V(3)}, true);
  store.setPending({"c", "a"}, {"t", "t"}, {}, {}, true);
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->removed == std::vector<Range>{{1, 1}});
  CHECK(ops->inserted == std::vector<Range>{{0, 1}});
  CHECK(ops->moved.empty());
  CHECK(store.itemAt(0).asNumber() == 3);
  CHECK(store.itemAt(1).asNumber() == 1);
  CHECK_FALSE(store.applyPending().has_value());
}

TEST_CASE("item ids are stable across reorders") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {0, 1}, {V(1), V(2)}, true);
  store.applyPending();
  int64_t b = store.itemIdAt(1);
  CHECK(b != store.itemIdAt(0));
  store.setPending({"b", "a"}, {"t", "t"}, {}, {}, true);
  store.applyPending();
  CHECK(store.itemIdAt(0) == b);
  CHECK(store.keysGeneration() == 1);
  store.setPending({"b"}, {"t"}, {}, {}, true);
  store.applyPending();
  CHECK(store.keysGeneration() == 2);
}

TEST_CASE("cell kinds follow the type names, including types seen later") {
  flume::ListStore store;
  store.setKinds(false, {"voice", "card"});
  store.setPending({"a", "b"}, {"message", "voice"}, {0}, {V(1)}, true);
  store.applyPending();
  CHECK_FALSE(store.isReactAt(0));
  CHECK(store.isReactAt(1));
  CHECK(store.viewTypeAt(0) == 0);
  CHECK(store.viewTypeAt(1) == 3);
  store.setPending({"a", "b", "c"}, {"message", "voice", "card"}, {}, {}, true);
  store.applyPending();
  CHECK(store.isReactAt(2));
  store.setKinds(true, {});
  CHECK_FALSE(store.applyPending().has_value());
  CHECK(store.isReactAt(0));
  CHECK(store.viewTypeAt(0) == 1);
}

TEST_CASE("a store has React kinds once applied kinds name any") {
  flume::ListStore store;
  CHECK_FALSE(store.hasReactKinds());
  store.setKinds(false, {"card"});
  CHECK_FALSE(store.hasReactKinds());
  store.applyPending();
  CHECK(store.hasReactKinds());
  store.setKinds(true, {});
  store.applyPending();
  CHECK(store.hasReactKinds());
  store.setKinds(false, {});
  store.applyPending();
  CHECK_FALSE(store.hasReactKinds());
}

TEST_CASE("a key whose type changes is reported changed") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {0, 1}, {V(1), V(2)}, true);
  store.applyPending();
  store.setPending({"a", "b"}, {"t", "u"}, {}, {}, true);
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->changed == std::vector<int>{1});
  CHECK(ops->inserted.empty());
}

TEST_CASE("a store is detached until attached and again after detach") {
  flume::ListStore store;
  CHECK_FALSE(store.attached());
  store.setAttached(true);
  CHECK(store.attached());
  store.setAttached(false);
  CHECK_FALSE(store.attached());
}

TEST_CASE("data set while detached waits for the attach to apply it") {
  flume::ListStore store;
  store.setPending({"a", "b"}, {"t", "t"}, {0, 1}, {V(1), V(2)}, true);
  CHECK_FALSE(store.attached());
  store.setAttached(true);
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->inserted == std::vector<Range>{{0, 2}});
  CHECK(store.count() == 2);
}

namespace {

std::vector<std::string> keysUpTo(int count) {
  std::vector<std::string> keys;
  for (int i = 0; i < count; i++) keys.push_back("k" + std::to_string(i));
  return keys;
}

// Applies keys of one worklet type, with the items at changed given new values.
std::optional<flume::ListOps> applyKeys(flume::ListStore& store, std::vector<std::string> keys,
                                        std::vector<int> changed = {}, std::vector<std::string> types = {}) {
  if (types.empty()) types.assign(keys.size(), "t");
  std::vector<flume::Value> items;
  for (int index : changed) items.push_back(V(index));
  store.setPending(std::move(keys), std::move(types), std::move(changed), std::move(items), true);
  return store.applyPending();
}

// A store holding k0..k(count-1) with worklet separators on.
void separated(flume::ListStore& store, int count, int lanes = 1) {
  store.setSeparators(true);
  store.setLanes(lanes);
  std::vector<int> all;
  for (int i = 0; i < count; i++) all.push_back(i);
  applyKeys(store, keysUpTo(count), all);
}

}  // namespace

TEST_CASE("an append rebinds the old last row for its separator") {
  flume::ListStore store;
  separated(store, 5);
  auto ops = applyKeys(store, keysUpTo(6), {5});
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{4});
}

TEST_CASE("deleting the last row rebinds the new last row") {
  flume::ListStore store;
  separated(store, 5);
  auto ops = applyKeys(store, keysUpTo(4));
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{3});
}

TEST_CASE("an insert rebinds the row before it, whose next item changed") {
  flume::ListStore store;
  separated(store, 5);
  auto ops = applyKeys(store, {"k0", "k1", "new", "k2", "k3", "k4"}, {2});
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{1});
}

TEST_CASE("a move rebinds the rows before both ends and the moved row") {
  flume::ListStore store;
  separated(store, 5);
  auto ops = applyKeys(store, {"k0", "k2", "k3", "k1", "k4"});
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{0, 2, 3});
}

TEST_CASE("a changed item rebinds the row before it, and neighbors leave out changed rows") {
  flume::ListStore store;
  separated(store, 5);
  auto one = applyKeys(store, keysUpTo(5), {3});
  REQUIRE(one);
  CHECK(one->neighbors == std::vector<int>{2});
  auto two = applyKeys(store, keysUpTo(5), {3, 4});
  REQUIRE(two);
  CHECK(two->neighbors == std::vector<int>{2});
}

TEST_CASE("an append to a full last grid row rebinds that whole row") {
  flume::ListStore store;
  separated(store, 9, 3);
  auto ops = applyKeys(store, keysUpTo(10), {9});
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{6, 7, 8});
}

TEST_CASE("a row rebinds when a break takes or gives its separator") {
  flume::ListStore store;
  separated(store, 5);
  CHECK(store.setSticky({}, {1, 3, 9}));
  auto some = store.applyPending();
  REQUIRE(some);
  CHECK(some->breaks == std::vector<int>{1, 3});
  CHECK(some->neighbors == std::vector<int>{1, 3});
  CHECK(store.breaks() == std::vector<int>{1, 3});
  CHECK(store.setSticky({}, {3}));
  CHECK(store.applyPending()->neighbors == std::vector<int>{1});
}

TEST_CASE("a break moves with the rows of the new data") {
  flume::ListStore store;
  separated(store, 5);
  store.setSticky({}, {2});
  store.applyPending();
  // A new row takes the end of the section, so the old last row gets a separator and the new one has none.
  std::vector<std::string> keys{"k0", "k1", "k2", "new", "k3", "k4"};
  store.setPending(keys, std::vector<std::string>(6, "t"), {3}, {flume::Value(1.0)}, true, {}, {3});
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK(ops->neighbors == std::vector<int>{2});
  CHECK(ops->breaks == std::vector<int>{3});
}

TEST_CASE("a row whose span changed binds again, in the data's snapshot and alone") {
  using Wide = std::vector<std::pair<int, int>>;
  flume::ListStore store;
  store.setLanes(3);
  const std::vector<std::string> types(4, "t");
  store.setPending({"a", "b", "c", "d"}, types, {}, {}, true, {}, {}, {0, 2});
  auto first = store.applyPending();
  REQUIRE(first);
  CHECK(first->wide == Wide{{0, 2}});
  CHECK(store.wide() == Wide{{0, 2}});

  // b came before a, which keeps its span at its new place, and c got one.
  store.setPending({"b", "a", "c", "d"}, types, {}, {}, true, {}, {}, {1, 2, 2, 3});
  auto moved = store.applyPending();
  REQUIRE(moved);
  CHECK(moved->changed == std::vector<int>{2});
  CHECK(moved->wide == Wide{{1, 2}, {2, 3}});

  CHECK(store.setSticky({}, {}, {1, 2, 3, 2}));
  auto alone = store.applyPending();
  REQUIRE(alone);
  CHECK(alone->changed == std::vector<int>{2, 3});
  CHECK(alone->neighbors.empty());
}

TEST_CASE("the separators of a grid follow its last row as spans make it") {
  flume::ListStore store;
  store.setLanes(3);
  store.setSeparators(true);
  store.setPending({"a", "b", "c", "d"}, std::vector<std::string>(4, "t"), {}, {}, true);
  store.applyPending();
  CHECK(store.separatorAfter(2, 3));
  CHECK_FALSE(store.separatorAfter(3, 3));
  store.setSticky({}, {}, {2, 2});
  auto ops = store.applyPending();
  REQUIRE(ops);
  CHECK_FALSE(store.separatorAfter(2, 3));
  CHECK(store.separatorAfter(1, 3));
  CHECK(store.separatorAfter(2, 1));
}

TEST_CASE("a type is native by its prefix, also one that comes later") {
  flume::ListStore store;
  store.setKinds(true, {}, "native:");
  applyKeys(store, {"a", "b"}, {0, 1}, {"native:item", "item"});
  CHECK_FALSE(store.isReactAt(0));
  CHECK(store.isReactAt(1));
  CHECK(store.hasReactKinds());
  applyKeys(store, {"a", "c"}, {1}, {"native:item", "native:big"});
  CHECK_FALSE(store.isReactAt(1));
}

TEST_CASE("a store whose types are all native by their prefix has no React kinds") {
  flume::ListStore store;
  store.setKinds(true, {}, "native:");
  applyKeys(store, {"a"}, {0}, {"native:item"});
  CHECK_FALSE(store.hasReactKinds());
}

TEST_CASE("without separators no neighbor rebinds") {
  flume::ListStore store;
  separated(store, 5);
  store.setSeparators(false);
  auto ops = applyKeys(store, keysUpTo(6), {5});
  REQUIRE(ops);
  CHECK(ops->neighbors.empty());
}

TEST_CASE("a key that turns into a React row rebinds the worklet row before it") {
  flume::ListStore store;
  store.setKinds(false, {"react"});
  separated(store, 4);
  auto ops = applyKeys(store, keysUpTo(4), {}, {"t", "t", "react", "t"});
  REQUIRE(ops);
  CHECK(ops->changed == std::vector<int>{2});
  CHECK(ops->neighbors == std::vector<int>{1});
}

TEST_CASE("the rows to rebind in place are the changed rows and the neighbors, ascending") {
  flume::ListOps ops;
  ops.changed = {5, 2};
  ops.neighbors = {1, 4};
  CHECK(flume::rebound(ops) == std::vector<int>{1, 2, 4, 5});
}

TEST_CASE("a neighbor position is found among the neighbors only") {
  flume::ListOps ops;
  ops.neighbors = {1, 4};
  CHECK(flume::isNeighbor(ops, 4));
  CHECK_FALSE(flume::isNeighbor(ops, 2));
}

namespace {

// What the platform reads after an apply.
std::string told(flume::ListStore& store, const std::optional<flume::ListOps>& ops) {
  std::ostringstream out;
  const auto list = [&](const char* name, const std::vector<int>& values) {
    out << name;
    for (int value : values) out << ' ' << value;
    out << '\n';
  };
  if (!ops) return "nothing";
  out << ops->reset << ops->inserted.size() << ops->removed.size() << ops->moved.size() << '\n';
  list("changed", ops->changed);
  list("neighbors", ops->neighbors);
  list("sticky", ops->sticky);
  list("breaks", ops->breaks);
  for (int i = 0; i < store.count(); i++) {
    out << store.keyAt(i) << ' ' << store.itemAt(i).asNumber() << ' ' << store.itemIdAt(i) << ' ' << store.typeIdAt(i) << ' '
        << store.separatorAfter(i, 1) << '\n';
  }
  for (const auto& [index, lanes] : store.wide()) out << index << ':' << lanes << ' ';
  for (float length : store.lengths()) out << length << ' ';
  out << store.sentVersion() << ' ' << store.dataVersion() << ' ' << store.keysGeneration();
  return out.str();
}

}  // namespace

TEST_CASE("new items for the same rows tell the platform what the whole data would") {
  std::mt19937 random(7);
  const auto upTo = [&](int max) { return static_cast<int>(random() % max); };
  for (int round = 0; round < 200; round++) {
    flume::ListStore whole;
    flume::ListStore items;
    const bool separators = round % 2 == 0;
    whole.setSeparators(separators);
    items.setSeparators(separators);
    whole.setLanes(round % 3 + 1);
    items.setLanes(round % 3 + 1);
    std::vector<std::string> keys;
    std::vector<std::string> types;
    int next = 0;
    for (int step = 0; step < 12; step++) {
      std::vector<int> sticky, breaks, wide;
      std::vector<float> lengths;
      if (!keys.empty()) {
        for (int k = upTo(3); k > 0; k--) sticky.push_back(upTo(static_cast<int>(keys.size())));
        for (int k = upTo(3); k > 0; k--) breaks.push_back(upTo(static_cast<int>(keys.size())));
        if (upTo(2) == 0) wide = {upTo(static_cast<int>(keys.size())), 2};
        if (upTo(3) == 0) lengths.assign(keys.size(), static_cast<float>(upTo(50)));
      }
      std::vector<int> indices;
      std::vector<flume::Value> values;
      if (keys.empty() || upTo(4) == 0) {
        // Other rows, which both get as a whole.
        keys.clear();
        types.clear();
        for (int k = 5 + upTo(6); k > 0; k--) {
          keys.push_back("k" + std::to_string(upTo(1000) * 10 + k));
          types.push_back(upTo(2) == 0 ? "a" : "b");
          indices.push_back(static_cast<int>(keys.size()) - 1);
          values.push_back(V(++next));
        }
        whole.setPending(keys, types, indices, values, true);
        items.setPending(keys, types, indices, values, true);
      } else {
        std::vector<std::string> changedKeys;
        for (size_t i = 0; i < keys.size(); i++) {
          if (upTo(3) != 0) continue;
          indices.push_back(static_cast<int>(i));
          changedKeys.push_back(keys[i]);
          values.push_back(V(++next));
        }
        whole.setPending(keys, types, indices, values, true, sticky, breaks, wide, lengths);
        items.changeItems(indices, changedKeys, values, sticky, breaks, wide, lengths);
      }
      // Now and then a second change comes before the first is applied.
      if (upTo(3) == 0) continue;
      const auto wholeOps = whole.applyPending();
      const auto itemOps = items.applyPending();
      REQUIRE(told(items, itemOps) == told(whole, wholeOps));
    }
  }
}
