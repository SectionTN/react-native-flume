#include "doctest.h"

#include "adapter/ContentAnchor.h"

using namespace flume;

namespace {

AnchorState at(float top, float bottom) { return AnchorState{top, bottom, 1000}; }

}  // namespace

TEST_CASE("the default keeps the anchor") {
  CHECK(decideAnchor(AnchorConfig{}, at(0, 0), true, true).outcome == AnchorOutcome::KeepAnchor);
}

TEST_CASE("disabled keeps the offset") {
  AnchorConfig config;
  config.disabled = true;
  config.autoscrollToBottomThreshold = 0.2;
  CHECK(decideAnchor(config, at(500, 0), false, true).outcome == AnchorOutcome::KeepOffset);
}

TEST_CASE("a batch before the opening lands keeps the offset the opening will set") {
  AnchorConfig config;
  config.autoscrollToBottomThreshold = 0.2;
  const AnchorState pending{0, 50000, 1000, true};
  CHECK(decideAnchor(config, pending, true, true).outcome == AnchorOutcome::KeepOffset);
}

TEST_CASE("an insert at the bottom within the threshold scrolls there") {
  AnchorConfig config;
  config.autoscrollToBottomThreshold = 0.2;
  const AnchorDecision near = decideAnchor(config, at(500, 150), false, true);
  CHECK(near.outcome == AnchorOutcome::ScrollToEdge);
  CHECK(near.edge == VisualEdge::Bottom);
  CHECK(near.animated == config.animateAutoScrollToBottom);
  CHECK(decideAnchor(config, at(500, 250), false, true).outcome == AnchorOutcome::KeepAnchor);
}

TEST_CASE("an insert at the top within the threshold scrolls there, always animated") {
  AnchorConfig config;
  config.autoscrollToTopThreshold = 100;
  config.animateAutoScrollToBottom = false;
  const AnchorDecision decision = decideAnchor(config, at(100, 500), true, false);
  CHECK(decision.outcome == AnchorOutcome::ScrollToEdge);
  CHECK(decision.edge == VisualEdge::Top);
  CHECK(decision.animated);
}

TEST_CASE("the bottom wins when both edges qualify") {
  AnchorConfig config;
  config.autoscrollToTopThreshold = 100;
  config.autoscrollToBottomThreshold = 0.2;
  const AnchorDecision decision = decideAnchor(config, at(0, 0), true, true);
  CHECK(decision.outcome == AnchorOutcome::ScrollToEdge);
  CHECK(decision.edge == VisualEdge::Bottom);
}

TEST_CASE("a zero threshold scrolls only from the edge itself") {
  AnchorConfig config;
  config.autoscrollToBottomThreshold = 0;
  CHECK(decideAnchor(config, at(500, 0), false, true).outcome == AnchorOutcome::ScrollToEdge);
  CHECK(decideAnchor(config, at(500, 1), false, true).outcome == AnchorOutcome::KeepAnchor);
}

TEST_CASE("an old index follows removes, inserts and moves as the model applies them") {
  ListOps ops;
  ops.removed = {{2, 2}};
  ops.inserted = {{0, 1}};
  ops.moved = {{5, 1}};
  CHECK(*mapIndex(ops, 6) == 1);
  CHECK(*mapIndex(ops, 0) == 2);
  CHECK(*mapIndex(ops, 4) == 4);
  CHECK(*mapIndex(ops, 9) == 8);
  CHECK_FALSE(mapIndex(ops, 2));
  CHECK_FALSE(mapIndex(ops, 3));
}

TEST_CASE("the row that takes the place of a removed one is the new one there, or the next that stays") {
  const auto place = [](int index, std::vector<ListOps::Range> removed, std::vector<ListOps::Range> inserted) {
    ListOps ops;
    ops.removed = std::move(removed);
    ops.inserted = std::move(inserted);
    return placeOf(ops, index);
  };
  // One card for another, and a card that goes.
  CHECK(place(6, {{6, 1}}, {{6, 1}}) == 6);
  CHECK(place(6, {{6, 1}}, {}) == 6);
  // 60 rows for 60 others, from 20 above the screen.
  CHECK(place(100, {{80, 60}}, {{80, 60}}) == 100);
  // Without others, the first row after them is at 80.
  CHECK(place(100, {{80, 60}}, {}) == 80);
  CHECK(place(100, {{80, 60}}, {{80, 5}}) == 85);
  // Rows that come and go further up move the place.
  CHECK(place(100, {{100, 40}, {10, 5}}, {{0, 2}, {97, 40}}) == 97);
  CHECK(place(100, {{0, 300}}, {{0, 300}}) == 100);
  // A row that stays, or moves among the others, keeps its index.
  CHECK(place(3, {{6, 1}}, {{6, 1}}) == 3);
  ListOps moves;
  moves.removed = {{6, 1}};
  moves.moved = {{0, 4}};
  CHECK(placeOf(moves, 6) == 6);
}

TEST_CASE("a row that moves elsewhere does not change which row takes the place") {
  ListOps ops;
  ops.removed = {{50, 60}};
  // 140 rows are left, and the last one moves up, below the place, then above it.
  ops.moved = {{139, 130}};
  CHECK(placeOf(ops, 100) == 50);
  ops.moved = {{139, 10}};
  CHECK(placeOf(ops, 100) == 51);
  // The row that would come there leaves, so the next one does.
  ops.moved = {{50, 0}};
  CHECK(placeOf(ops, 100) == 51);
  ops.moved = {{50, 139}};
  CHECK(placeOf(ops, 100) == 50);
  // The row before the place moves away, with five others for the ones that go.
  ops.inserted = {{50, 5}};
  ops.moved = {{49, 144}};
  CHECK(placeOf(ops, 100) == 54);
}

TEST_CASE("edge inserts follow content order") {
  ListOps atStart;
  atStart.inserted = {{0, 1}};
  CHECK(insertedAtEdges(atStart, 10, false).visualTop);
  CHECK_FALSE(insertedAtEdges(atStart, 10, false).visualBottom);
  CHECK(insertedAtEdges(atStart, 10, true).visualBottom);
  CHECK_FALSE(insertedAtEdges(atStart, 10, true).visualTop);
  ListOps atEnd;
  atEnd.inserted = {{8, 2}};
  CHECK(insertedAtEdges(atEnd, 10, false).visualBottom);
  CHECK_FALSE(insertedAtEdges(atEnd, 10, false).visualTop);
}

TEST_CASE("the top threshold is in points") {
  AnchorConfig config;
  config.autoscrollToTopThreshold = 100;
  CHECK(decideAnchor(config, at(100, 500), true, false).outcome == AnchorOutcome::ScrollToEdge);
  config.autoscrollToTopThreshold = 99;
  CHECK(decideAnchor(config, at(100, 500), true, false).outcome == AnchorOutcome::KeepAnchor);
}

namespace {

ListOps upright() {
  ListOps ops;
  ops.inserted = {{8, 2}};
  return ops;
}

}  // namespace

TEST_CASE("rows that only arrive at the visual bottom are an append") {
  ListOps appended;
  appended.inserted = {{8, 2}};
  appended.changed = {7};
  CHECK(followTriggerOf(appended, 10, false) == FollowTrigger::Append);
  ListOps inverted;
  inverted.inserted = {{0, 2}};
  CHECK(followTriggerOf(inverted, 10, true) == FollowTrigger::Append);
}

TEST_CASE("an insert anywhere else, a remove, a move or a reset is a data change") {
  ListOps atTop;
  atTop.inserted = {{0, 1}};
  CHECK(followTriggerOf(atTop, 10, false) == FollowTrigger::Data);
  CHECK(followTriggerOf(upright(), 10, true) == FollowTrigger::Data);
  ListOps split;
  split.inserted = {{4, 1}, {9, 1}};
  CHECK(followTriggerOf(split, 10, false) == FollowTrigger::Data);
  ListOps removed = upright();
  removed.removed = {{3, 1}};
  CHECK(followTriggerOf(removed, 10, false) == FollowTrigger::Data);
  ListOps moved = upright();
  moved.moved = {{1, 4}};
  CHECK(followTriggerOf(moved, 10, false) == FollowTrigger::Data);
  ListOps reset = upright();
  reset.reset = true;
  CHECK(followTriggerOf(reset, 10, false) == FollowTrigger::Data);
}

TEST_CASE("a change with no insert is a data change") {
  ListOps changed;
  changed.changed = {9};
  CHECK(followTriggerOf(changed, 10, false) == FollowTrigger::Data);
}
