#include "doctest.h"

#include <algorithm>
#include <random>
#include <string>
#include <vector>

#include "adapter/BatchUpdates.h"
#include "core/KeyDiff.h"

using namespace flume;

namespace {

using Keys = std::vector<std::string>;

// Applies a batch the way UICollectionView does: moved-to and inserted items take their next indices, the rest fill in order.
Keys applyLikeUIKit(const Keys& previous, const Keys& next, const BatchUpdates& batch) {
  if (batch.reload) return next;
  const size_t size = previous.size() - batch.deletes.size() + batch.inserts.size();
  std::vector<std::string> out(size);
  std::vector<bool> placed(size, false);
  std::vector<bool> gone(previous.size(), false);
  for (int index : batch.deletes) gone[index] = true;
  for (int index : batch.inserts) {
    out[index] = next[index];
    placed[index] = true;
  }
  for (const auto& [from, to] : batch.moves) {
    out[to] = previous[from];
    placed[to] = true;
    gone[from] = true;
  }
  size_t slot = 0;
  for (size_t i = 0; i < previous.size(); i++) {
    if (gone[i]) continue;
    while (placed[slot]) slot++;
    out[slot++] = previous[i];
  }
  return out;
}

}  // namespace

TEST_CASE("removes and inserts become previous and next indices") {
  ListOps ops;
  ops.removed = {{1, 2}};
  ops.inserted = {{0, 1}};
  BatchUpdates batch = toBatchUpdates(ops, 5);
  CHECK_FALSE(batch.reload);
  CHECK(batch.deletes == std::vector<int>{1, 2});
  CHECK(batch.inserts == std::vector<int>{0});
  CHECK(batch.moves.empty());
}

TEST_CASE("a sequential move becomes one move from its previous to its next index") {
  ListOps ops = diffKeys({"a", "b", "c", "d"}, {"d", "a", "b", "c"}, {}, true);
  BatchUpdates batch = toBatchUpdates(ops, 4);
  CHECK(batch.moves == std::vector<std::pair<int, int>>{{3, 0}});
}

TEST_CASE("random orders replay to the next order") {
  std::mt19937 rng(7);
  auto randomOrder = [&]() {
    Keys pool;
    for (int i = 0; i < 40; i++) pool.push_back("k" + std::to_string(i));
    std::shuffle(pool.begin(), pool.end(), rng);
    pool.resize(rng() % 31);
    return pool;
  };
  for (int i = 0; i < 200; i++) {
    Keys previous = randomOrder();
    Keys next = randomOrder();
    ListOps ops = diffKeys(previous, next, {}, true);
    BatchUpdates batch = toBatchUpdates(ops, static_cast<int>(previous.size()));
    CHECK(applyLikeUIKit(previous, next, batch) == next);
  }
}

TEST_CASE("changed items are reconfigured at their next indices") {
  ListOps ops = diffKeys({"a", "b", "c"}, {"c", "a", "b"}, {0, 2}, true);
  BatchUpdates batch = toBatchUpdates(ops, 3);
  CHECK(batch.reconfigures == std::vector<int>{0, 2});
}

TEST_CASE("a reset reloads") {
  ListOps ops;
  ops.reset = true;
  CHECK(toBatchUpdates(ops, 3).reload);
}

TEST_CASE("a batch while a reload is still owed reloads too") {
  ListOps ops = diffKeys({"a", "b", "c"}, {"a", "c"}, {}, true);
  CHECK_FALSE(toBatchUpdates(ops, 3).reload);
  BatchUpdates batch = toBatchUpdates(ops, 3, true);
  CHECK(batch.reload);
  CHECK(batch.deletes.empty());
}

TEST_CASE("separator neighbors are reconfigured with the changed items") {
  ListOps ops = diffKeys({"a", "b", "c"}, {"a", "b", "c", "d"}, {}, true);
  ops.neighbors = {2};
  BatchUpdates batch = toBatchUpdates(ops, 3);
  CHECK(batch.reconfigures == std::vector<int>{2});
}

TEST_CASE("a changed row comes with the index it had, also when it moves or others come and go before it") {
  const std::vector<std::string> previous{"a", "b", "c", "d", "e"};
  const std::vector<std::string> next{"e", "new", "a", "c", "d"};
  const ListOps ops = diffKeys(previous, next, {0, 1, 3}, true);
  const BatchUpdates batch = toBatchUpdates(ops, 5);
  CHECK(batch.reconfigures == std::vector<int>{0, 3});
  CHECK(batch.rebinds == std::vector<std::pair<int, int>>{{4, 0}, {2, 3}});
}

TEST_CASE("a batch replaces the rows on the screen when each one goes or moves away and the ones that come were not near") {
  BatchUpdates batch;
  batch.deletes = {10, 11, 12};
  batch.inserts = {10, 11, 12};
  CHECK(replacesAll(batch, {10, 11, 12}, 100));
  CHECK_FALSE(replacesAll(batch, {10, 11, 12, 13}, 100));
  CHECK_FALSE(replacesAll(batch, {}, 100));
  batch.deletes = {10, 12};
  batch.moves = {{11, 40}};
  CHECK(replacesAll(batch, {10, 11, 12}, 100));
  // Two rows that swap are both still there.
  batch.deletes = {};
  batch.inserts = {};
  batch.moves = {{10, 11}, {11, 10}};
  CHECK_FALSE(replacesAll(batch, {10, 11}, 100));
}

TEST_CASE("rows that were next to the screen slide into the place of the ones that go") {
  // The only card on the screen goes, in the middle, at the end and at the start.
  for (const int card : {5, 9, 0}) {
    BatchUpdates batch;
    batch.deletes = {card};
    CHECK_FALSE(replacesAll(batch, {card}, 10));
  }
  BatchUpdates batch;
  batch.deletes = {10, 11, 12};
  CHECK_FALSE(replacesAll(batch, {10, 11, 12}, 100));
  // Also when a row before it moves to the end.
  batch.deletes = {5};
  batch.moves = {{0, 8}};
  CHECK_FALSE(replacesAll(batch, {5}, 10));
  batch.moves = {};
  // A new card comes to its place.
  batch.deletes = {5};
  batch.inserts = {5};
  CHECK(replacesAll(batch, {5}, 10));
  batch.deletes = {0};
  batch.inserts = {0};
  CHECK(replacesAll(batch, {0}, 10));
}

TEST_CASE("rows from further away than a screen do not slide in") {
  // The rows from 100 on go while 150 to 152 are on the screen, so the list goes back to 97 to 99.
  BatchUpdates batch;
  for (int i = 100; i < 200; i++) batch.deletes.push_back(i);
  CHECK(replacesAll(batch, {150, 151, 152}, 200));
  CHECK_FALSE(replacesAll(batch, {100, 101, 102}, 200));
  // Only every tenth row stays.
  batch.deletes.clear();
  for (int i = 0; i < 200; i++) {
    if (i % 10 != 0) batch.deletes.push_back(i);
  }
  CHECK(replacesAll(batch, {151, 152, 153}, 200));
}
