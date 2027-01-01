#include "doctest.h"

#include <random>

#include "core/ListLayout.h"
#include "core/KeyDiff.h"
#include "core/ListRows.h"

using namespace flume;

namespace {

const ListLayout::TypeOf kOneType = [](int) { return 0; };

ListLayout list(int count, ListLayoutConfig config = {}, LaneSpans spans = {}) {
  ListLayout layout;
  layout.configure(config, std::move(spans));
  layout.reset(count, kOneType);
  return layout;
}

ListLayout measured(int count, float length, ListLayoutConfig config = {}) {
  ListLayout layout = list(count, config);
  for (int i = 0; i < count; i++) layout.setLength(i, length, 0);
  return layout;
}

float y(const ListLayout& layout, int index) { return layout.rectOf(index, 400, 1000).y; }
float length(const ListLayout& layout, int index) { return layout.rectOf(index, 400, 1000).height; }

}  // namespace

TEST_CASE("unmeasured items stack at the floor") {
  ListLayout layout = list(3);
  CHECK(y(layout, 0) == 0);
  CHECK(y(layout, 1) == 50);
  CHECK(y(layout, 2) == 100);
  CHECK(layout.contentLength(500) == 150);
}

TEST_CASE("estimatedItemSize sets every estimate") {
  ListLayoutConfig config;
  config.estimatedItemLength = 80;
  ListLayout layout = list(3, config);
  CHECK(y(layout, 1) == 80);
  CHECK(y(layout, 2) == 160);
}

TEST_CASE("a new estimatedItemSize re-estimates the unmeasured items and keeps the measured ones") {
  ListLayoutConfig config;
  config.estimatedItemLength = 50;
  ListLayout layout = list(3, config);
  layout.setLength(0, 120, 0);
  config.estimatedItemLength = 200;
  layout.configure(config, {});
  CHECK(layout.itemLength(0) == 120);
  CHECK(layout.itemLength(1) == 200);
  CHECK(y(layout, 2) == 320);
}

TEST_CASE("a length the app knows holds until the row measures, and no estimate replaces it") {
  ListLayoutConfig config;
  config.dataStart = 1;
  ListLayout layout;
  layout.configure(config, {});
  // The first one is the header, which the app says nothing about. The third row has to measure.
  layout.setKnown({30, 70, -1, 20});
  layout.reset(5, kOneType);
  CHECK(y(layout, 1) == 50);
  CHECK(y(layout, 3) == 150);
  CHECK(y(layout, 4) == 200);
  CHECK(layout.contentLength(100) == 220);
  layout.setLength(1, 100, -1);
  config.estimatedItemLength = 10;
  layout.configure(config, {});
  CHECK(layout.itemLength(1) == 100);
  CHECK(layout.itemLength(2) == 70);
  CHECK(layout.itemLength(3) == 10);
}

TEST_CASE("a row that measured keeps its length until the app gives another one") {
  ListLayout layout;
  layout.setKnown({70, 70, 70});
  layout.reset(3, kOneType);
  layout.setLength(0, 100, -1);
  // Back from another tab, then a new width.
  for (const bool resized : {false, true}) {
    layout.invalidateLengths(resized);
    layout.setKnown({70, 70, 70});
    CHECK_FALSE(layout.takeKnown());
    layout.configure({}, {});
    CHECK(layout.itemLength(0) == 100);
    CHECK(layout.itemLength(1) == 70);
  }
  layout.setKnown({40, 40, -1});
  CHECK(layout.takeKnown());
  CHECK(layout.itemLength(0) == 40);
  CHECK(layout.itemLength(1) == 40);
  // Without a length from the app it is back at its estimate.
  CHECK(layout.itemLength(2) == 50);
}

TEST_CASE("lengths of new data wait for the rows they belong to") {
  // The app knows A and C, and X comes before them all.
  ListLayout layout;
  layout.setKnown({200, -1, 200, -1});
  layout.reset(4, kOneType);
  layout.setKnown({200, 200, -1, 200, -1});
  layout.configure({}, {});
  CHECK(layout.itemLength(1) == 50);
  ListOps ops;
  ops.inserted = {{0, 1}};
  layout.apply(ops, 5, kOneType, {});
  const float lengths[] = {200, 200, 50, 200, 50};
  for (int i = 0; i < 5; i++) CHECK(layout.itemLength(i) == lengths[i]);
  // The rows it knows nothing about still take the mean of the ones that measured, and a jump measures them.
  CHECK(layout.unmeasuredBefore(5) == std::vector<int>{2, 4});
}

TEST_CASE("the growth of other rows leaves a length of the app alone") {
  ListLayout layout;
  layout.setKnown(std::vector<float>(8, 100));
  layout.reset(8, kOneType);
  layout.invalidateLengths();
  layout.setLength(0, 130, -1);
  layout.setLength(1, 130, -1);
  layout.catchUp(0, 1);
  CHECK(layout.itemLength(5) == 100);
}

TEST_CASE("known lengths move with the data they belong to") {
  ListLayout layout;
  layout.setKnown({30, 70, 20});
  layout.reset(3, kOneType);
  layout.setLength(0, 35, -1);
  ListOps ops;
  ops.inserted = {{0, 1}};
  ops.moved = {{3, 1}};
  layout.setKnown({90, 20, 30, 70});
  layout.apply(ops, 4, kOneType, {});
  const float lengths[] = {90, 20, 35, 70};
  for (int i = 0; i < 4; i++) CHECK(layout.itemLength(i) == lengths[i]);
}

TEST_CASE("a type's estimate is the mean of its measured items") {
  ListLayout layout = list(4);
  CHECK(layout.estimate(0) == 50);
  layout.setLength(0, 80, 0);
  layout.setLength(1, 120, 0);
  CHECK(layout.estimate(0) == 100);
  ListLayout small = list(2);
  small.setLength(0, 30, 0);
  CHECK(small.estimate(0) == 30);
}

TEST_CASE("an estimate lands on the pixel grid, where a scroll offset can follow it") {
  ListLayoutConfig config;
  config.pixel = 1.0f / 3;
  ListLayout layout = list(4, config);
  layout.setLength(0, 84, 0);
  layout.setLength(1, 84, 0);
  layout.setLength(2, 84.6667f, 0);
  CHECK(layout.estimate(0) == doctest::Approx(84.3333));
  config.estimatedItemLength = 72.4f;
  layout.configure(config, {});
  CHECK(length(layout, 3) == doctest::Approx(72.3333));
}

TEST_CASE("the least estimate lands on the pixel grid too") {
  ListLayoutConfig config;
  config.pixel = 0.5f;
  ListLayout layout = list(4, config);
  layout.setLength(0, 0, 0);
  CHECK(layout.estimate(0) == 16.5f);
}

TEST_CASE("an estimate under half a pixel still gives its rows a pixel") {
  ListLayoutConfig config;
  config.pixel = 0.5f;
  config.estimatedItemLength = 0.125f;
  ListLayout layout = list(4, config);
  CHECK(length(layout, 0) == 0.5f);
  CHECK(layout.itemsIn(0, 500, 500).size() == 4);
}

TEST_CASE("rows that measure near nothing leave an estimate a screen of rows can fill") {
  ListLayout layout = list(1000);
  layout.setLength(0, 0, 0);
  CHECK(layout.estimate(0) == doctest::Approx(50.0 / 3));
}

TEST_CASE("the rows after a measured one take the mean of their type") {
  ListLayout tall = list(2000);
  tall.setLength(0, 72, 0);
  CHECK(tall.contentLength(500) == 144000);
  CHECK(tall.landingAt(72000, 500).index == 1000);
  CHECK_FALSE(tall.measured(1));
  ListLayout small = list(2000);
  small.setLength(0, 44, 0);
  CHECK(small.contentLength(500) == 88000);
  CHECK(small.landingAt(44000, 500).index == 1000);
}

TEST_CASE("a batch of lengths moves the rows after it to their mean") {
  ListLayout layout = list(100);
  const int rows[] = {0, 1};
  const float lengths[] = {60, 100};
  CHECK(layout.setLengths(rows, lengths, 2) == 2);
  CHECK(length(layout, 2) == 80);
  CHECK(layout.contentLength(500) == 60 + 100 + 98 * 80);
}

TEST_CASE("the rows before a measured one keep their estimate, so a jump does not move the offset") {
  ListLayout layout = list(2000);
  layout.setLength(0, 72, 0);
  const float start = y(layout, 1000);
  layout.setLength(1000, 172, 1000);
  CHECK(y(layout, 1000) == start);
  CHECK(length(layout, 999) == 72);
  CHECK(length(layout, 1001) == 122);
}

TEST_CASE("the rows after a measured one keep a given estimatedItemSize") {
  ListLayoutConfig config;
  config.estimatedItemLength = 60;
  ListLayout layout = list(10, config);
  layout.setLength(0, 72, 0);
  CHECK(length(layout, 1) == 60);
}

TEST_CASE("a type no row has measured takes the mean of the others") {
  ListLayout layout;
  layout.configure({}, {});
  layout.reset(10, [](int index) { return index % 3; });
  layout.setLength(0, 200, 0);
  CHECK(length(layout, 1) == 200);
  CHECK(length(layout, 3) == 200);
  layout.setLength(1, 100, 0);
  CHECK(length(layout, 2) == 150);
  CHECK(length(layout, 3) == 200);
  CHECK(length(layout, 4) == 100);
}

TEST_CASE("the header does not count in the mean of the rows") {
  ListLayoutConfig config;
  config.dataStart = 1;
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(10, [](int index) { return index == 0 ? kHeaderViewType : 0; });
  layout.setLength(0, 300, 0);
  CHECK(length(layout, 1) == 50);
}

TEST_CASE("a measured footer does not hold back the rows before it") {
  ListLayoutConfig config;
  config.dataStart = 1;
  config.afterData = 1;
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(12, [](int index) { return index == 0 ? 1 : index == 11 ? 2 : 0; });
  layout.setLength(0, 30, 0);
  layout.setLength(11, 40, 0);
  layout.setLength(1, 72, 0);
  CHECK(layout.contentLength(500) == 30 + 10 * 72 + 40);
}

TEST_CASE("the rows after a measured grid cell take the mean, its own row's cells included") {
  ListLayoutConfig config;
  config.lanes = 2;
  ListLayout layout = list(8, config);
  layout.setLength(0, 72, 0);
  CHECK(layout.rowCount() == 4);
  CHECK(layout.contentLength(500) == 4 * 72);
}

TEST_CASE("an inverted list keeps its estimates, since the rows on screen would move with them") {
  ListLayoutConfig config;
  config.inverted = true;
  ListLayout layout = list(10, config);
  CHECK(layout.setLength(0, 72, 0).anchorMoved == 22);
  CHECK(length(layout, 1) == 50);
}

TEST_CASE("the rows already laid out keep the estimate they were laid out at") {
  ListLayout layout = list(10);
  const int first = 0;
  const float length72 = 72;
  CHECK(layout.setLengths(&first, &length72, 1, 4) == 1);
  CHECK(length(layout, 4) == 50);
  CHECK(length(layout, 5) == 72);
}

TEST_CASE("the rows the platform holds frames for keep their estimate until they measure") {
  ListLayout layout = list(10);
  layout.place(0, 4);
  layout.setLength(0, 72, 0);
  CHECK(length(layout, 4) == 50);
  CHECK(length(layout, 5) == 72);
  layout.confirm(4, 50, 0.5);
  CHECK(layout.measured(4));
  layout.place(0, 1);
  layout.setLength(1, 100, 0);
  CHECK(length(layout, 2) == 50);
  CHECK(length(layout, 4) == 50);
  CHECK(length(layout, 5) == 74);
}

TEST_CASE("a row that leaves the platform's frames unmeasured takes the mean of its type") {
  ListLayout layout = list(10);
  layout.place(0, 6);
  layout.setLength(0, 72, 0);
  CHECK(length(layout, 5) == 50);
  layout.place(0, 1);
  layout.setLength(1, 72, 0);
  CHECK(length(layout, 5) == 72);
  CHECK(layout.contentLength(500) == 720);
}

TEST_CASE("a list that opens in the middle leaves the rows on screen at the estimate they were placed at") {
  ListLayout layout = list(20);
  layout.takeMeans();
  layout.place(10, 14);
  layout.setLength(10, 80, 10);
  CHECK(length(layout, 9) == 80);
  CHECK(length(layout, 11) == 50);
  CHECK(length(layout, 15) == 80);
}

TEST_CASE("a row as long as its estimate counts as measured, and stays put when others measure") {
  ListLayout layout = list(10);
  layout.setLength(0, 44, 0);
  layout.confirm(1, 60, 0.5);
  CHECK_FALSE(layout.measured(1));
  layout.confirm(4, 44.2f, 0.5);
  CHECK(layout.measured(4));
  CHECK(length(layout, 4) == 44);
  layout.confirm(10, 44, 0.5);
  layout.setLength(1, 200, 4);
  CHECK(length(layout, 4) == 44);
  CHECK(length(layout, 5) == 96);
}

TEST_CASE("a row measured before a resize keeps its own length as its estimate") {
  ListLayout layout = list(4);
  layout.setLength(0, 100, 0);
  layout.setLength(1, 300, 0);
  layout.invalidateLengths();
  layout.setLength(0, 100, 0);
  CHECK(length(layout, 1) == 300);
  CHECK(length(layout, 3) == 100);
}

TEST_CASE("a length shows measured rows only once every row that starts in it is measured") {
  ListLayout layout = list(3);
  CHECK_FALSE(layout.measuredWithin(10));
  layout.setLength(0, 40, 0);
  layout.setLength(1, 40, 0);
  CHECK(layout.measuredWithin(80));
  CHECK_FALSE(layout.measuredWithin(81));
  layout.setLength(2, 40, 0);
  CHECK(layout.measuredWithin(500));
  CHECK(list(0).measuredWithin(500));
}

TEST_CASE("a length change above the anchor moves the anchor by the change") {
  ListLayout layout = measured(10, 100);
  CHECK(layout.setLength(2, 150, 5).anchorMoved == 50);
  CHECK(y(layout, 5) == 550);
}

TEST_CASE("a length change at or below the anchor does not move it") {
  ListLayout layout = measured(10, 100);
  CHECK(layout.setLength(5, 150, 5).anchorMoved == 0);
  CHECK(layout.setLength(7, 150, 5).anchorMoved == 0);
}

TEST_CASE("removes, inserts and moves keep measured lengths with their items") {
  ListLayout layout = list(4);
  layout.setLength(0, 10, 0);
  layout.setLength(1, 20, 0);
  layout.setLength(2, 30, 0);
  layout.setLength(3, 40, 0);
  ListOps ops = diffKeys({"a", "b", "c", "d"}, {"x", "d", "a", "c"}, {}, true);
  REQUIRE_FALSE(ops.reset);
  layout.apply(ops, 4, kOneType, {});
  CHECK(layout.count() == 4);
  CHECK(length(layout, 0) == 25);
  CHECK(length(layout, 1) == 40);
  CHECK(length(layout, 2) == 10);
  CHECK(length(layout, 3) == 30);
  CHECK_FALSE(layout.measured(0));
  CHECK(layout.measured(1));
}

TEST_CASE("a reset makes every item unmeasured") {
  ListLayout layout = measured(3, 100);
  layout.reset(3, kOneType);
  CHECK_FALSE(layout.measured(0));
  CHECK(length(layout, 0) == 100);
}

TEST_CASE("items are found by offset inside the padding") {
  ListLayoutConfig config;
  config.paddingStart = 20;
  ListLayout layout = measured(10, 100, config);
  CHECK(layout.indexAt(0, 1000) == 0);
  CHECK(layout.indexAt(119, 1000) == 0);
  CHECK(layout.indexAt(120, 1000) == 1);
  CHECK(layout.indexAt(5000, 1000) == 9);
  CHECK(layout.itemsIn(150, 350, 1000) == std::vector<int>{1, 2, 3});
}

TEST_CASE("a grid row takes its longest cell and a full-span item a row of its own") {
  ListLayoutConfig config;
  config.lanes = 2;
  ListLayout layout = list(5, config, {{0}});
  const float lengths[] = {40, 100, 60, 80, 70};
  for (int i = 0; i < 5; i++) layout.setLength(i, lengths[i], 0);
  CHECK(y(layout, 0) == 0);
  CHECK(y(layout, 1) == 40);
  CHECK(y(layout, 2) == 40);
  CHECK(y(layout, 3) == 140);
  CHECK(y(layout, 4) == 140);
  CHECK(layout.contentLength(1000) == 220);
}

TEST_CASE("a full-span header keeps its own row through a removal") {
  ListLayoutConfig config;
  config.lanes = 2;
  ListLayout layout = list(6, config, {{2}});
  ListOps removeFirst;
  removeFirst.removed = {{0, 1}};
  layout.apply(removeFirst, 5, kOneType, {{1}});
  CHECK(layout.itemsOfRows(1, 1) == IndexRange{1, 1});
  CHECK(layout.crossLength(1, 400) == 400);
}

TEST_CASE("a batch takes the full span of its own data, not the old rows mapped") {
  ListLayoutConfig config;
  config.lanes = 2;
  ListLayout layout = list(6, config, {{2}});
  ListOps prepend;
  prepend.inserted = {{0, 1}};
  layout.apply(prepend, 7, kOneType, {{0}});
  CHECK(layout.crossLength(0, 400) == 400);
  CHECK(layout.crossLength(3, 400) == 200);
}

TEST_CASE("a batch takes the footer's full-span row at the new count") {
  ListLayoutConfig config;
  config.lanes = 2;
  ListLayout layout = list(4, config, {{0, 3}});
  ListOps prepend;
  prepend.inserted = {{1, 1}};
  layout.apply(prepend, 5, kOneType, {{0, 4}});
  CHECK(layout.crossLength(3, 400) == 200);
  CHECK(layout.crossLength(4, 400) == 400);
}

TEST_CASE("a row measures at the width it has in data the layout does not have yet") {
  ListLayoutConfig config;
  config.lanes = 3;
  const ListLayout layout = list(4, config, {{}, {{0, 2}}});
  const LaneSpans next({3}, {{1, 2}});
  CHECK(layout.crossLength(0, 300) == 200);
  CHECK(layout.crossLength(0, 300, next) == 100);
  CHECK(layout.crossLength(1, 300, next) == 200);
  CHECK(layout.crossLength(3, 300, next) == 300);
}

TEST_CASE("lanes split the cross axis inside the cross padding") {
  ListLayoutConfig config;
  config.lanes = 2;
  config.paddingCrossStart = 10;
  config.paddingCrossEnd = 10;
  ListLayout layout = list(3, config, {{0}});
  CHECK(layout.rectOf(1, 400, 1000).x == 10);
  CHECK(layout.rectOf(1, 400, 1000).width == 190);
  CHECK(layout.rectOf(2, 400, 1000).x == 200);
  CHECK(layout.rectOf(2, 400, 1000).width == 190);
  CHECK(layout.rectOf(0, 400, 1000).x == 10);
  CHECK(layout.rectOf(0, 400, 1000).width == 380);
  CHECK(layout.crossLength(1, 400) == 190);
  CHECK(layout.crossLength(0, 400) == 380);
}

TEST_CASE("a horizontal list lays rows out along x") {
  ListLayoutConfig config;
  config.horizontal = true;
  config.paddingCrossStart = 8;
  config.paddingCrossEnd = 8;
  ListLayout layout = measured(3, 100, config);
  ItemRect rect = layout.rectOf(1, 300, 1000);
  CHECK(rect.x == 100);
  CHECK(rect.y == 8);
  CHECK(rect.width == 100);
  CHECK(rect.height == 284);
}

TEST_CASE("invalidated lengths keep positions and become unmeasured") {
  ListLayout layout = measured(3, 100);
  layout.invalidateLengths();
  CHECK_FALSE(layout.measured(0));
  CHECK(y(layout, 2) == 200);
}

namespace {

ListLayout inverted(int count, float length) {
  ListLayoutConfig config;
  config.inverted = true;
  return measured(count, length, config);
}

}  // namespace

TEST_CASE("an inverted list lays item 0 out at the bottom") {
  ListLayout layout = inverted(20, 100);
  CHECK(layout.contentLength(1000) == 2000);
  CHECK(y(layout, 0) == 1900);
  CHECK(y(layout, 19) == 0);
}

TEST_CASE("short inverted content sits at the bottom of the viewport") {
  ListLayout layout = inverted(3, 100);
  CHECK(layout.contentLength(1000) == 1000);
  CHECK(y(layout, 0) == 900);
  CHECK(y(layout, 2) == 700);
}

TEST_CASE("inverted: a change above the bottom anchor moves it and one below does not") {
  ListLayout layout = inverted(20, 100);
  CHECK(layout.setLength(10, 150, 3).anchorMoved == 50);
  CHECK(layout.setLength(1, 150, 3).anchorMoved == 0);
}

TEST_CASE("the sticky header at or above the viewport start pins there") {
  ListLayout layout = measured(10, 100);
  auto pin = layout.pinned({0, 5}, 250, 1000);
  REQUIRE(pin.has_value());
  CHECK(pin->index == 0);
  CHECK(pin->start == 250);
}

TEST_CASE("the next sticky header pushes the pinned one out") {
  ListLayout layout = measured(10, 100);
  auto pin = layout.pinned({0, 5}, 450, 1000);
  REQUIRE(pin.has_value());
  CHECK(pin->index == 0);
  CHECK(pin->start == 400);
}

TEST_CASE("no header pins while the first one is below the viewport start") {
  ListLayout layout = measured(10, 100);
  CHECK_FALSE(layout.pinned({3}, 100, 1000).has_value());
}

// A header of 100, then rows of 100. Sticky rows are positions, the header counted.
static ListLayout withListHeader(bool pins, float paddingStart = 0, bool inverted = false) {
  ListLayoutConfig config;
  config.dataStart = 1;
  config.pinsListHeader = pins;
  config.paddingStart = paddingStart;
  config.inverted = inverted;
  return measured(20, 100, config);
}

TEST_CASE("a pinned list header stays in its place until the list passes it") {
  ListLayout layout = withListHeader(true, 30);
  CHECK_FALSE(layout.pinnedListHeader(0, 1000).has_value());
  CHECK_FALSE(layout.pinnedListHeader(29, 1000).has_value());
  auto header = layout.pinnedListHeader(30, 1000);
  REQUIRE(header.has_value());
  CHECK(header->index == 0);
  CHECK(header->start == 30);
}

TEST_CASE("no sticky row pushes a pinned list header") {
  ListLayout layout = withListHeader(true);
  CHECK(layout.pinnedListHeader(1000, 1000)->start == 1000);
  CHECK_FALSE(withListHeader(false).pinnedListHeader(1000, 1000).has_value());
}

TEST_CASE("sticky rows pin and push each other under a pinned list header") {
  ListLayout layout = withListHeader(true);
  // Row 3 starts at 300, so it reaches the header's end at 200 and not at 300.
  CHECK_FALSE(layout.pinned({3, 8}, 199, 1000).has_value());
  auto pin = layout.pinned({3, 8}, 250, 1000);
  REQUIRE(pin.has_value());
  CHECK(pin->index == 3);
  CHECK(pin->start == 350);
  auto pushed = layout.pinned({3, 8}, 650, 1000);
  REQUIRE(pushed.has_value());
  CHECK(pushed->index == 3);
  CHECK(pushed->start == 700);
}

TEST_CASE("a pinned list header that grows takes the sticky row with it") {
  ListLayout layout = withListHeader(true);
  layout.setLength(0, 140, 0);
  CHECK(layout.pinned({3}, 400, 1000)->start == 540);
}

TEST_CASE("a list header at the bottom of an inverted list does not pin") {
  ListLayout layout = withListHeader(true, 0, true);
  CHECK_FALSE(layout.pinnedListHeader(1000, 1000).has_value());
  CHECK(layout.pinned({14}, 900, 1000)->start == 900);
}

TEST_CASE("an inverted list pins the first header at or above the top row") {
  ListLayout layout = inverted(20, 100);
  auto pin = layout.pinned({4, 9, 14}, 900, 1000);
  REQUIRE(pin.has_value());
  CHECK(pin->index == 14);
  CHECK(pin->start == 900);
  auto pushed = layout.pinned({4, 9, 14}, 950, 1000);
  REQUIRE(pushed.has_value());
  CHECK(pushed->index == 14);
  CHECK(pushed->start == 900);
}

TEST_CASE("inverted: the bottom anchor's own growth keeps its bottom edge") {
  ListLayout layout = inverted(20, 100);
  CHECK(layout.setLength(3, 150, 3, 1000).anchorMoved == 50);
}

TEST_CASE("short inverted content does not move the anchor") {
  ListLayout layout = inverted(3, 100);
  CHECK(layout.setLength(0, 150, 0, 1000).anchorMoved == 0);
  CHECK(layout.setLength(2, 150, 0, 1000).anchorMoved == 0);
}

TEST_CASE("a row cut by the top edge is not the anchor, so it grows out of sight") {
  ListLayout layout = measured(10, 100);
  CHECK(layout.anchorAt(300, 1000) == 3);
  CHECK(layout.anchorAt(250, 1000) == 3);
  CHECK(layout.setLength(2, 150, layout.anchorAt(250, 1000), 1000).anchorMoved == 50);
}

TEST_CASE("a cut row stays at its start while it fills half of the viewport before and after a new length") {
  ListLayout layout = measured(10, 100);
  layout.setLength(2, 600, 0, 500);
  // From 200 to 800. 250 points of it are in view at 550, and 240 at 560.
  CHECK(layout.readingMove(2, 700, 550, 500) == 0);
  CHECK_FALSE(layout.readingMove(2, 700, 560, 500));
  CHECK(layout.readingMove(2, 580, 520, 500) == 0);
  CHECK_FALSE(layout.readingMove(2, 560, 520, 500));
  // Not cut: its start is in view, or it is above the viewport.
  CHECK_FALSE(layout.readingMove(2, 700, 200, 500));
  CHECK_FALSE(layout.readingMove(2, 700, 800, 500));
  CHECK_FALSE(layout.readingMove(4, 700, 550, 500));
}

TEST_CASE("a row over the whole viewport that gets short goes to the start of the viewport") {
  ListLayout layout = measured(10, 100);
  layout.setLength(2, 6000, 0, 500);
  CHECK(layout.readingMove(2, 5000, 3000, 500) == 0);
  CHECK(layout.readingMove(2, 100, 3000, 500) == 200 - 3000);
}

TEST_CASE("inverted: a long row that the bottom edge cuts leaves the rows above it in place") {
  ListLayout layout = inverted(10, 100);
  layout.setLength(2, 600, 0, 500);
  // The viewport ends 350 above the end of the content, where row 2 goes from 200 to 800.
  const double start = layout.contentLength(500) - 850;
  CHECK(layout.readingMove(2, 700, start, 500) == 0);
  CHECK(layout.anchorFor(2, start, 500) == 3);
}

TEST_CASE("anchored at the bottom: a row over the whole viewport keeps its start, and shows from it when it gets short") {
  ListLayoutConfig stacked;
  stacked.stackFromEnd = true;
  // The oldest row of a chat, with nothing above it, at 0 in the content of both kinds.
  ListLayout chat = inverted(10, 100);
  ListLayout upright = measured(10, 100, stacked);
  chat.setLength(9, 6000, 0, 500);
  upright.setLength(0, 6000, 9, 500);
  for (const auto& [layout, oldest] : {std::pair<ListLayout&, int>{chat, 9}, {upright, 0}}) {
    CHECK(layout.anchorAt(3000, 500) == oldest);
    CHECK(layout.readingMove(oldest, 7000, 3000, 500) == 0);
    CHECK(layout.readingMove(oldest, 3400, 3000, 500) == 0);
    CHECK(layout.readingMove(oldest, 200, 3000, 500) == -3000);
    // Its end is in view, so the rows after it move.
    CHECK_FALSE(layout.readingMove(oldest, 7000, 5500, 500));
    CHECK_FALSE(layout.readingMove(oldest, 7000, 6000, 500));
  }
}

TEST_CASE("inverted: a row cut by the bottom edge is not the anchor, so it grows out of sight") {
  ListLayout layout = inverted(20, 100);
  CHECK(layout.anchorAt(950, 1000) == 1);
  CHECK(layout.setLength(0, 150, layout.anchorAt(950, 1000), 1000).anchorMoved == 0);
}

TEST_CASE("an empty row at the top edge stays there as it grows, so it shows") {
  ListLayout layout = measured(10, 100);
  layout.setLength(0, 0, 0, 500);
  CHECK(layout.anchorAt(0, 500) == 1);
  CHECK(layout.anchorFor(5, 0, 500) == 1);
  // Scrolled past it, the rows in view stay.
  CHECK(layout.anchorFor(0, 300, 500) == 4);
  CHECK(layout.setLength(0, 120, layout.anchorFor(0, 0, 500), 500).anchorMoved == 0);
}

TEST_CASE("an empty row further down grows out of sight, over the rows in view") {
  ListLayout layout = measured(10, 100);
  layout.setLength(5, 0, 0, 300);
  CHECK(layout.anchorFor(5, 500, 300) == 6);
  // A hair before it, where a list at rest can be.
  CHECK(layout.anchorFor(5, 499, 300) == 6);
  CHECK(layout.setLength(5, 120, layout.anchorFor(5, 500, 300), 300).anchorMoved == 120);
}

TEST_CASE("an empty row well inside the viewport grows down from its place") {
  ListLayout layout = measured(10, 100);
  layout.setLength(1, 0, 0, 300);
  CHECK(layout.anchorFor(1, 10, 300) == 1);
  CHECK(layout.setLength(1, 120, layout.anchorFor(1, 10, 300), 300).anchorMoved == 0);
}

TEST_CASE("inverted: an empty row at the bottom edge stays there as it grows, so it shows") {
  ListLayout layout = inverted(20, 100);
  layout.setLength(0, 0, 0, 1000);
  const double start = layout.contentLength(1000) - 1000;
  CHECK(layout.anchorFor(0, start, 1000) == 0);
  CHECK(layout.setLength(0, 120, layout.anchorFor(0, start, 1000), 1000).anchorMoved == 120);
}

TEST_CASE("inverted: the newest row ending at the viewport's end stays the anchor") {
  ListLayout layout = inverted(20, 100);
  CHECK(layout.anchorAt(1000, 1000) == 0);
}

TEST_CASE("apply reports the changed items whose type changed, to be measured again") {
  std::vector<int> types = {0, 0, 0};
  const ListLayout::TypeOf typeOf = [&types](int index) { return types[index]; };
  ListLayout layout;
  layout.configure({}, {});
  layout.reset(3, typeOf);
  for (int i = 0; i < 3; i++) layout.setLength(i, 100, 0);
  types[1] = 2;
  ListOps ops;
  ops.changed = {0, 1};
  CHECK(layout.apply(ops, 3, typeOf, {}) == std::vector<int>{1});
  CHECK(layout.measured(0));
  CHECK_FALSE(layout.measured(1));
}

TEST_CASE("in a grid an item shorter than its row leaves the content length") {
  ListLayoutConfig config;
  config.lanes = 2;
  config.estimatedItemLength = 50;
  ListLayout layout = list(4, config);
  CHECK(layout.setLength(0, 100, 0, 1000).contentMoved == 50);
  CHECK(layout.setLength(1, 80, 0, 1000).contentMoved == 0);
}

TEST_CASE("an inverted list shorter than its viewport keeps its content length") {
  ListLayoutConfig config;
  config.inverted = true;
  ListLayout layout = list(2, config);
  LengthChange change = layout.setLength(0, 100, 0, 500);
  CHECK(change.contentMoved == 0);
  CHECK(change.anchorMoved == 0);
}

namespace {

ListLayoutConfig separated(float size = 2) {
  ListLayoutConfig config;
  config.separator = size;
  return config;
}

}  // namespace

TEST_CASE("a separator moves the rows after it by its size") {
  ListLayout layout = measured(4, 50, separated());
  CHECK(y(layout, 1) == 52);
  CHECK(y(layout, 3) == 156);
  CHECK(layout.contentLength(1000) == 206);
}

TEST_CASE("the last row has no separator") {
  ListLayout layout = measured(4, 50, separated());
  CHECK_FALSE(layout.separatorRect(3, 400));
}

TEST_CASE("a break row has no line and gives its room to the next row") {
  ListLayout layout = measured(4, 50, separated());
  layout.setBreaks({1});
  CHECK(*layout.separatorRect(0, 400) == ItemRect{0, 50, 400, 2});
  CHECK_FALSE(layout.separatorRect(1, 400));
  CHECK(y(layout, 1) == 52);
  CHECK(y(layout, 2) == 102);
  CHECK(y(layout, 3) == 154);
  CHECK(layout.contentLength(1000) == 204);
  layout.setBreaks({});
  CHECK(layout.contentLength(1000) == 206);
}

TEST_CASE("a break counts from the first data row") {
  ListLayoutConfig config = separated();
  config.dataStart = 1;
  ListLayout layout = measured(4, 50, config);
  layout.setBreaks({1});
  CHECK(layout.separatorRect(1, 400));
  CHECK_FALSE(layout.separatorRect(2, 400));
}

TEST_CASE("a list's separator sits below its row") {
  ListLayout layout = measured(4, 50, separated());
  CHECK(*layout.separatorRect(0, 400) == ItemRect{0, 50, 400, 2});
}

TEST_CASE("an inverted list's separator sits above its row") {
  ListLayoutConfig config = separated();
  config.inverted = true;
  ListLayout layout = measured(4, 50, config);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{0, -2, 400, 2});
}

TEST_CASE("a horizontal list's separator sits right of its row") {
  ListLayoutConfig config = separated();
  config.horizontal = true;
  ListLayout layout = measured(4, 50, config);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{50, 0, 2, 400});
}

TEST_CASE("an inverted horizontal list's separator sits left of its row") {
  ListLayoutConfig config = separated();
  config.horizontal = true;
  config.inverted = true;
  ListLayout layout = measured(4, 50, config);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{-2, 0, 2, 400});
}

TEST_CASE("the insets keep the line inside the padded cross range") {
  ListLayoutConfig config = separated();
  config.paddingCrossStart = 10;
  config.paddingCrossEnd = 10;
  config.separatorInsetStart = 16;
  config.separatorInsetEnd = 8;
  ListLayout layout = measured(4, 50, config);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{16, 50, 356, 2});
}

TEST_CASE("every cell of a grid row carries the row's separator") {
  ListLayoutConfig config = separated();
  config.lanes = 2;
  ListLayout layout = list(4, config);
  layout.setLength(0, 50, 0);
  layout.setLength(1, 80, 0);
  layout.setLength(2, 50, 0);
  layout.setLength(3, 50, 0);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{0, 80, 200, 2});
  CHECK(*layout.separatorRect(1, 400) == ItemRect{0, 80, 200, 2});
}

TEST_CASE("a partial last grid row has no separator") {
  ListLayoutConfig config = separated();
  config.lanes = 2;
  ListLayout layout = measured(3, 50, config);
  CHECK_FALSE(layout.separatorRect(2, 400));
  CHECK(layout.separatorRect(0, 400));
  CHECK(layout.separatorRect(1, 400));
}

TEST_CASE("separators run between data rows only") {
  ListLayoutConfig config = separated();
  config.dataStart = 1;
  config.afterData = 1;
  ListLayout layout = measured(5, 50, config);
  CHECK_FALSE(layout.separatorRect(0, 400));
  CHECK(layout.separatorRect(1, 400));
  CHECK(layout.separatorRect(2, 400));
  CHECK_FALSE(layout.separatorRect(3, 400));
  CHECK_FALSE(layout.separatorRect(4, 400));
  CHECK(y(layout, 2) == 102);
  CHECK(y(layout, 4) == 204);
  CHECK(layout.contentLength(1000) == 254);
}

TEST_CASE("the empty row fills the viewport the header and footer leave") {
  ListLayoutConfig config = separated();
  config.paddingStart = 10;
  config.paddingEnd = 20;
  config.dataStart = 1;
  config.afterData = 1;
  config.emptyIndex = 1;
  ListLayout layout = list(3, config);
  layout.setLength(0, 100, 0);
  layout.setLength(2, 60, 0);
  CHECK(layout.emptyMinLength(800) == 610);
  CHECK(layout.emptyMinLength(150) == 0);
  config.emptyIndex = -1;
  layout.configure(config, {});
  CHECK(layout.emptyMinLength(800) == 0);
}

TEST_CASE("a zero separator reserves nothing") {
  ListLayout layout = measured(4, 50);
  CHECK(y(layout, 1) == 50);
  CHECK_FALSE(layout.separatorRect(0, 400));
}

TEST_CASE("a grid target past the first column lands on its whole row") {
  ListLayoutConfig config;
  config.lanes = 3;
  ListLayout layout = list(7, config);
  CHECK(layout.rowCount() == 3);
  CHECK(layout.rowOf(4) == 1);
  CHECK(layout.itemsOfRows(1, 1) == IndexRange{3, 5});
  CHECK(layout.itemsOfRows(2, 2) == IndexRange{6, 6});
}

TEST_CASE("a short list that stacks from the end sits at the end") {
  ListLayoutConfig config;
  config.stackFromEnd = true;
  ListLayout layout = measured(2, 50, config);
  CHECK(layout.rectOf(0, 400, 500).y == 400);
  CHECK(layout.rectOf(1, 400, 500).y == 450);
  CHECK(layout.contentLength(500) == 500);
}

TEST_CASE("a long list that stacks from the end starts at the top") {
  ListLayoutConfig config;
  config.stackFromEnd = true;
  ListLayout layout = measured(20, 50, config);
  CHECK(layout.rectOf(0, 400, 500).y == 0);
  CHECK(layout.contentLength(500) == 1000);
}

TEST_CASE("a list that stacks from the end keeps its last row in view") {
  ListLayoutConfig config;
  config.stackFromEnd = true;
  ListLayout layout = measured(20, 50, config);
  CHECK(layout.anchorAt(100, 300) == 7);
  CHECK(layout.setLength(3, 70, 7, 300).anchorMoved == 20);
  ListLayout fresh = measured(20, 50, config);
  CHECK(fresh.setLength(7, 70, 7, 300).anchorMoved == 20);
}

TEST_CASE("the anchor edge is the bottom when inverted or stacking from the end") {
  CHECK(measured(4, 50).anchorEdgeOf(1, 1000) == 50);
  ListLayoutConfig inverted;
  inverted.inverted = true;
  CHECK(measured(4, 50, inverted).anchorEdgeOf(1, 1000) == 950);
  ListLayoutConfig stacked;
  stacked.stackFromEnd = true;
  CHECK(measured(4, 50, stacked).anchorEdgeOf(1, 1000) == 900);
}

namespace {

// A 3-lane grid 300 wide: 16 in from each side, 8 between columns.
ListLayoutConfig gapped() {
  ListLayoutConfig config;
  config.lanes = 3;
  config.crossGap = 8;
  config.laneInsetStart = 16;
  config.laneInsetEnd = 16;
  return config;
}

}  // namespace

TEST_CASE("lanes take the lane insets and the column gaps out of the row") {
  ListLayout layout = measured(3, 50, gapped());
  CHECK(layout.laneLength(300) == 84);
  CHECK(layout.crossLength(0, 300) == 84);
  CHECK(layout.rectOf(0, 300, 1000) == ItemRect{16, 0, 84, 50});
  CHECK(layout.rectOf(1, 300, 1000) == ItemRect{108, 0, 84, 50});
  CHECK(layout.rectOf(2, 300, 1000) == ItemRect{200, 0, 84, 50});
}

TEST_CASE("the header spans the padded width and a full-span data row keeps the lane insets") {
  ListLayoutConfig config = gapped();
  config.dataStart = 1;
  ListLayout layout = list(5, config, {{0, 4}});
  CHECK(layout.rectOf(0, 300, 1000).x == 0);
  CHECK(layout.rectOf(0, 300, 1000).width == 300);
  CHECK(layout.rectOf(1, 300, 1000).x == 16);
  CHECK(layout.rectOf(4, 300, 1000).x == 16);
  CHECK(layout.rectOf(4, 300, 1000).width == 268);
  CHECK(layout.crossLength(4, 300) == 268);
}

TEST_CASE("the main gap follows every row but the last, after the line, header and footer included") {
  ListLayoutConfig config = separated(1);
  config.mainGap = 8;
  config.dataStart = 1;
  config.afterData = 1;
  ListLayout layout = list(5, config, {{0, 4}});
  for (int i = 0; i < 5; i++) layout.setLength(i, 50, 0);
  CHECK(y(layout, 1) == 58);
  CHECK(y(layout, 2) == 117);
  CHECK(y(layout, 3) == 176);
  CHECK(y(layout, 4) == 234);
  CHECK(layout.contentLength(0) == 284);
  CHECK(layout.rowStride(1) == 59);
  CHECK(layout.rowStride(4) == 50);
  CHECK(*layout.separatorRect(1, 400) == ItemRect{0, 50, 400, 1});
}

TEST_CASE("grid rows add the grid row gap after the line") {
  ListLayoutConfig config = separated(1);
  config.lanes = 2;
  config.gridRowGap = 12;
  ListLayout layout = measured(4, 50, config);
  CHECK(y(layout, 2) == 63);
  CHECK(layout.contentLength(0) == 113);
}

TEST_CASE("an inverted list keeps the line next to its row and the gap beyond it") {
  ListLayoutConfig config = separated(1);
  config.inverted = true;
  config.mainGap = 8;
  ListLayout layout = measured(2, 50, config);
  CHECK(y(layout, 0) == 950);
  CHECK(y(layout, 1) == 891);
  CHECK(*layout.separatorRect(0, 400) == ItemRect{0, -1, 400, 1});
}

TEST_CASE("the line runs across the column gaps and the lane insets") {
  ListLayoutConfig config = gapped();
  config.separator = 1;
  ListLayout layout = measured(6, 50, config);
  CHECK(*layout.separatorRect(0, 300) == ItemRect{-16, 50, 100, 1});
  CHECK(*layout.separatorRect(1, 300) == ItemRect{-8, 50, 100, 1});
  CHECK(*layout.separatorRect(2, 300) == ItemRect{0, 50, 100, 1});
}

TEST_CASE("a list that reads right to left starts its columns, its padding and its lines on the right") {
  ListLayoutConfig config = gapped();
  config.paddingCrossStart = 20;
  config.paddingCrossEnd = 4;
  config.separator = 1;
  config.separatorInsetStart = 30;
  const ListLayout plain = measured(6, 50, config);
  config.rightToLeft = true;
  const ListLayout turned = measured(6, 50, config);
  for (int i = 0; i < 6; i++) {
    const ItemRect left = plain.rectOf(i, 324, 1000);
    const ItemRect right = turned.rectOf(i, 324, 1000);
    CHECK(right.x == 324 - left.x - left.width);
    CHECK(right.y == left.y);
    CHECK(right.width == left.width);
  }
  // Its line lies over the same part of the cell, seen in a mirror.
  for (int i = 0; i < 3; i++) {
    const ItemRect left = *plain.separatorRect(i, 324);
    const ItemRect right = *turned.separatorRect(i, 324);
    CHECK(right.x == plain.rectOf(i, 324, 1000).width - left.x - left.width);
    CHECK(right.width == left.width);
  }
  config.horizontal = true;
  config.lanes = 1;
  const ListLayout across = measured(6, 50, config);
  CHECK(across.rectOf(0, 324, 1000).y == 20 + config.laneInsetStart);
}

TEST_CASE("a pushed sticky header ends with its line at the pusher, over the gap") {
  ListLayout layout = measured(10, 100, separated(2));
  CHECK(layout.pinned({0, 5}, 450, 1000)->start == 408);
  ListLayoutConfig config = separated(2);
  config.mainGap = 8;
  ListLayout gapped = measured(10, 100, config);
  CHECK(gapped.pinned({0, 5}, 500, 1000)->start == 448);
}

TEST_CASE("an empty row and a growing footer split what the other rows leave, whatever they grew to") {
  ListLayoutConfig config;
  config.dataStart = 1;
  config.afterData = 1;
  config.emptyIndex = 1;
  config.growFooter = true;
  ListLayout layout = list(3, config, {{0, 1, 2}});
  layout.setLength(0, 100, 0);
  layout.setLength(1, 50, 0);
  layout.setLength(2, 50, 0);
  CHECK(layout.emptyMinLength(600) == 250);
  CHECK(layout.growMinLength(600) == 250);
  layout.setLength(1, 250, 0);
  layout.setLength(2, 250, 0);
  CHECK(layout.emptyMinLength(600) == 250);
  CHECK(layout.growMinLength(600) == 250);
}

TEST_CASE("the empty row leaves the viewport the other rows and every gap leave") {
  ListLayoutConfig config;
  config.mainGap = 8;
  config.dataStart = 1;
  config.afterData = 1;
  config.emptyIndex = 1;
  ListLayout layout = list(3, config, {{0, 1, 2}});
  layout.setLength(0, 50, 0);
  layout.setLength(2, 50, 0);
  CHECK(layout.emptyMinLength(1000) == 884);
}

TEST_CASE("an inverted pinned header ends at the pusher's line, which sits above the pusher") {
  ListLayoutConfig config = separated(2);
  config.inverted = true;
  ListLayout layout = measured(10, 100, config);
  CHECK(layout.pinned({2, 7}, 650, 1000)->start == 612);
}

TEST_CASE("every cell of a grid row is as long as the row's longest and keeps its own length") {
  ListLayoutConfig config;
  config.lanes = 3;
  ListLayout layout = list(3, config);
  layout.setLength(0, 100, 0);
  layout.setLength(1, 150, 0);
  layout.setLength(2, 120, 0);
  for (int i = 0; i < 3; i++) CHECK(length(layout, i) == 150);
  CHECK(layout.itemLength(0) == 100);
  layout.setLength(1, 90, 0);
  for (int i = 0; i < 3; i++) CHECK(length(layout, i) == 120);
  CHECK(layout.itemLength(1) == 90);
}

TEST_CASE("percent padding resolves against the list width on every edge") {
  CHECK(paddingOf(0, 0.05f, 400) == 20);
  CHECK(paddingOf(8, 0, 400) == 8);
  CHECK(paddingOf(0, 0.05f, 0) == 0);
}

TEST_CASE("the content span covers the rows and their padding, at the bottom when inverted") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 20;
  CHECK(measured(3, 50, config).contentSpan(1000) == std::pair<float, float>{0, 180});
  config.inverted = true;
  CHECK(measured(3, 50, config).contentSpan(1000) == std::pair<float, float>{820, 1000});
}

TEST_CASE("short content sits at the center or the end of the viewport") {
  ListLayoutConfig config;
  config.justify = ListLayoutConfig::Justify::Center;
  ListLayout centered = measured(3, 100, config);
  CHECK(centered.rectOf(0, 400, 600).y == 150);
  CHECK(centered.contentLength(600) == 600);
  CHECK(centered.contentSpan(600) == std::pair<float, float>{150, 450});
  config.justify = ListLayoutConfig::Justify::Start;
  config.stackFromEnd = true;
  CHECK(measured(3, 100, config).rectOf(0, 400, 600).y == 300);
}

TEST_CASE("end justification moves short content to the end without stacking the list from it") {
  ListLayoutConfig config;
  config.justify = ListLayoutConfig::Justify::End;
  ListLayout column = measured(3, 100, config);
  CHECK(column.rectOf(0, 400, 600).y == 300);
  CHECK(column.contentLength(600) == 600);
  CHECK_FALSE(column.bottomAnchored());
  config.lanes = 3;
  CHECK(measured(4, 100, config).rectOf(0, 400, 600).y == 400);
  config.lanes = 1;
  ListLayout overflowing = measured(20, 50, config);
  CHECK(overflowing.rectOf(0, 400, 500).y == 0);
  CHECK(overflowing.anchorAt(100, 300) == 2);
}

TEST_CASE("end-justified short content moves with its slack, so a length change moves no anchor") {
  ListLayoutConfig config;
  config.estimatedItemLength = 50;
  config.justify = ListLayoutConfig::Justify::End;
  ListLayout layout = list(3, config);
  CHECK(layout.setLength(0, 100, 0, 600).anchorMoved == 0);
  CHECK(layout.rectOf(0, 400, 600).y == 400);
}

TEST_CASE("a growing footer takes what the other rows leave of the viewport") {
  ListLayoutConfig config;
  config.afterData = 1;
  config.growFooter = true;
  ListLayout layout = list(4, config, {{3}});
  for (int i = 0; i < 3; i++) layout.setLength(i, 100, 0);
  layout.setLength(3, 50, 0);
  CHECK(layout.growMinLength(600) == 300);
}

TEST_CASE("centered short content recenters itself, so a length change moves no anchor") {
  ListLayoutConfig config;
  config.estimatedItemLength = 50;
  config.justify = ListLayoutConfig::Justify::Center;
  ListLayout layout = list(3, config);
  CHECK(layout.setLength(0, 100, 0, 600).anchorMoved == 0);
  CHECK(layout.rectOf(0, 400, 600).y == 200);
}

TEST_CASE("stacked from the end, centered content keeps its anchor's bottom where it was") {
  ListLayoutConfig config;
  config.justify = ListLayoutConfig::Justify::Center;
  config.stackFromEnd = true;
  ListLayout layout = measured(3, 100, config);
  // The end stacking wins: row 2 ends at the viewport end before and after row 0 grows.
  CHECK(layout.setLength(0, 200, 2, 600).anchorMoved == 0);
  CHECK(layout.rectOf(2, 400, 600).y == 500);
}

TEST_CASE("positions stay exact past 2^24") {
  ListLayout layout;
  ListLayoutConfig config;
  config.estimatedItemLength = 101;
  layout.configure(config, {});
  layout.reset(200000, [](int) { return 0; });
  CHECK(layout.rectOf(166113, 400, 800).y == 16777413.0);
  CHECK(layout.contentLength(800) == 20200000.0);
  CHECK(layout.indexAt(16777413.0 + 50, 800) == 166113);
}

TEST_CASE("lengths with a fraction of a pixel add up to the app's own sum") {
  ListLayout layout;
  layout.configure({.mainGap = 10.5}, {});
  layout.reset(1000, [](int) { return 0; });
  for (int i = 0; i < 1000; i++) {
    const float length = 131.25;
    layout.setLengths(&i, &length, 1);
  }
  CHECK(layout.rectOf(500, 1080, 2000).y == doctest::Approx(500 * (131.25 + 10.5)));
}

TEST_CASE("the screen moves by whole rows, lines and gaps, where the list counts their fractions") {
  ListLayout layout;
  layout.configure({.separator = 2.6f, .mainGap = 10.4f}, {});
  layout.reset(20, [](int) { return 0; });
  // The first ten rows are 131 px on screen. Rows no one has seen round like them.
  for (int i = 0; i < 20; i++) layout.setLength(i, 131.25, -1);
  for (int i = 0; i < 10; i++) {
    const float length = 131.25;
    const int view = 131;
    layout.setLengths(&i, &length, 1, -1, &view);
  }
  CHECK(layout.wholeBetween(2, 5) == 3 * (131 + 3 + 10));
  CHECK(layout.wholeBetween(5, 2) == -3 * (131 + 3 + 10));
  CHECK(layout.wholeBetween(4, 4) == 0);
  CHECK(layout.wholeBetween(8, 12) == 4 * (131 + 3 + 10));
  // The last row has nothing after it.
  CHECK(layout.wholeBetween(18, 20) == 131 + 3 + 10 + 131);
  CHECK(layout.wholeBetween(-1, 3) == 0);
  CHECK(layout.viewError(4) == -0.25);
  // A list at another place on screen gives the same rows another pixel.
  const int row = 3;
  const float length = 131.25;
  const int view = 132;
  CHECK(layout.setLengths(&row, &length, 1, -1, &view) == 0);
  CHECK(layout.wholeBetween(2, 5) == 3 * (131 + 3 + 10) + 1);
  // A row that shows nothing takes nothing.
  const float none = 0;
  const int nothing = 0;
  layout.setLengths(&row, &none, 1, -1, &nothing);
  CHECK(layout.wholeBetween(3, 4) == 3 + 10);
}

TEST_CASE("setLengths skips unchanged lengths") {
  ListLayout layout = list(10);
  const int twice[] = {3, 3};
  const float lengths[] = {80, 80};
  CHECK(layout.setLengths(twice, lengths, 2) == 1);
  CHECK(layout.setLengths(twice, lengths, 1) == 0);
  const int outside[] = {3, 42};
  const float others[] = {90, 10};
  CHECK(layout.setLengths(outside, others, 2) == 1);
  CHECK(layout.itemLength(3) == 90);
}

namespace {

ListLayoutConfig padded(bool inverted) {
  ListLayoutConfig config;
  config.estimatedItemLength = 100;
  config.paddingStart = 16;
  config.paddingEnd = 16;
  config.inverted = inverted;
  return config;
}

}  // namespace

TEST_CASE("landing upright with padding") {
  ListLayout layout = list(10, padded(false));
  CHECK(layout.landingAt(0, 400) == OffsetLanding{0, -16});
  CHECK(layout.landingAt(16, 400) == OffsetLanding{0, 0});
  CHECK(layout.landingAt(250, 400) == OffsetLanding{2, 34});
  CHECK(layout.landingAt(116, 400) == OffsetLanding{1, 0});
}

TEST_CASE("landing inverted with padding") {
  ListLayout layout = list(10, padded(true));
  CHECK(layout.landingAt(0, 400) == OffsetLanding{0, -16});
  CHECK(layout.landingAt(250, 400) == OffsetLanding{2, 34});
  CHECK(layout.contentStartOf(2, 400) == 216);
}

TEST_CASE("landing in a grid") {
  ListLayoutConfig config;
  config.estimatedItemLength = 100;
  config.lanes = 2;
  ListLayout layout = list(10, config);
  CHECK(layout.landingAt(150, 400) == OffsetLanding{2, 50});
}

TEST_CASE("a header toggle keeps the data rows' measured lengths") {
  ListLayout layout = list(3);
  layout.setLength(0, 10, 0);
  layout.setLength(1, 20, 0);
  layout.setLength(2, 30, 0);
  const ListRows bare{.dataCount = 3};
  const ListRows headed{.header = true, .dataCount = 3};
  layout.apply(bare.componentOps(headed), headed.itemCount(), kOneType, {{0}});
  CHECK(layout.count() == 4);
  CHECK_FALSE(layout.measured(0));
  CHECK(layout.measured(1));
  CHECK(length(layout, 1) == 10);
  CHECK(length(layout, 3) == 30);
  layout.apply(headed.componentOps(bare), bare.itemCount(), kOneType, {});
  CHECK(layout.measured(0));
  CHECK(length(layout, 2) == 30);
}

TEST_CASE("contentBox of short upright content is its own length") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 10;
  ListLayout layout = measured(3, 50, config);
  CHECK(layout.contentBox(400) == 170);
  CHECK(layout.contentLength(400) == 170);
}

TEST_CASE("contentBox of short inverted content is its own length") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 10;
  config.inverted = true;
  ListLayout layout = measured(3, 50, config);
  CHECK(layout.contentBox(400) == 170);
  CHECK(layout.contentLength(400) == 400);
}

TEST_CASE("contentBox of short stack-from-end content has the space above it") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 10;
  config.stackFromEnd = true;
  ListLayout layout = measured(3, 50, config);
  CHECK(layout.contentBox(400) == 400);
  CHECK(layout.contentLength(400) == 400);
  CHECK(measured(20, 50, config).contentBox(400) == 1020);
}

TEST_CASE("contentBox of short justified content is its own length without growth") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 10;
  config.justify = ListLayoutConfig::Justify::End;
  ListLayout layout = measured(3, 50, config);
  CHECK(layout.contentBox(400) == 170);
}

TEST_CASE("contentBox stretches to the viewport when the content grows") {
  ListLayoutConfig config;
  config.paddingStart = 10;
  config.paddingEnd = 10;
  config.contentGrows = true;
  CHECK(measured(3, 50, config).contentBox(400) == 400);
  CHECK(measured(20, 50, config).contentBox(400) == 1020);
}

TEST_CASE("room for the keyboard lengthens the scroll range and is not content") {
  ListLayoutConfig config;
  config.paddingEnd = 10 + 300;
  config.keyboardRoom = 300;
  const ListLayout layout = measured(20, 50, config);
  CHECK(layout.contentLength(400) == 1310);
  CHECK(layout.contentBox(400) == 1010);
  config.contentGrows = true;
  CHECK(measured(3, 50, config).contentBox(400) == 400);
}

TEST_CASE("room for the keyboard lets short content at the end scroll up by it") {
  ListLayoutConfig config;
  config.paddingEnd = 10;
  config.inverted = true;
  const double bare = measured(3, 50, config).rectOf(0, 100, 400).y;
  config.paddingEnd = 10 + 300;
  config.keyboardRoom = 300;
  CHECK(measured(3, 50, config).contentLength(400) == 700);
  CHECK(measured(3, 50, config).rectOf(0, 100, 400).y == bare);
  config.inverted = false;
  config.justify = ListLayoutConfig::Justify::End;
  CHECK(measured(3, 50, config).contentLength(400) == 700);
  CHECK(measured(3, 50, config).rectOf(0, 100, 400).y == 240);
  // Without a place at the end, the content scrolls only as far as it is long.
  config.justify = ListLayoutConfig::Justify::Start;
  CHECK(measured(3, 50, config).contentLength(400) == 460);
}

TEST_CASE("an empty row keeps its length when the keyboard takes room") {
  ListLayoutConfig config;
  config.emptyIndex = 0;
  ListLayout layout = measured(1, 50, config);
  CHECK(layout.emptyMinLength(400) == 400);
  config.paddingEnd = config.keyboardRoom = 300;
  layout.configure(config, {});
  CHECK(layout.emptyMinLength(400) == 400);
}

TEST_CASE("a list that opens in the middle counts the rows before at the mean, whenever one measures") {
  for (const bool inverted : {false, true}) {
    CAPTURE(inverted);
    ListLayoutConfig config;
    config.inverted = inverted;
    ListLayout opened = list(20, config);
    opened.takeMeans();
    opened.setLength(5, 390, 5);
    CHECK(opened.contentStartOf(5, 390) == 5 * 390);
    CHECK(opened.contentLength(390) == 20 * 390);
    ListLayout batch = list(20, config);
    batch.takeMeans();
    const int rows[] = {5, 6};
    const float lengths[] = {300, 400};
    batch.setLengths(rows, lengths, 2);
    CHECK(batch.contentStartOf(5, 390) == 5 * 350);
  }
}

TEST_CASE("the rows that take the mean before the ones on screen move the offset with them") {
  ListLayout layout = list(20);
  layout.takeMeans();
  CHECK(layout.setLength(5, 390, 5).anchorMoved == 5 * 340);
  // Once only: a mean that changes as the list scrolls leaves them alone.
  CHECK(layout.setLength(6, 90, 5).anchorMoved == 0);
}

TEST_CASE("new rows start over, without the mean before them") {
  ListLayout layout = list(20);
  layout.takeMeans();
  layout.reset(20, [](int) { return 0; });
  layout.setLength(5, 390, 5);
  CHECK(layout.contentStartOf(5, 390) == 5 * 50);
}

namespace {

void change(ListLayout& layout, std::vector<int> rows) {
  ListOps ops;
  ops.changed = std::move(rows);
  layout.apply(ops, layout.count(), kOneType, {});
}

void setAll(ListLayout& layout, std::initializer_list<int> rows, float length) {
  for (const int row : rows) layout.setLength(row, length, *rows.begin());
}

}  // namespace

TEST_CASE("after a resize, the rows no one measured again change by as much as the ones that did") {
  ListLayout layout = list(6);
  const float widths[] = {200, 300, 200, 300, 200};
  for (int i = 0; i < 5; i++) layout.setLength(i, widths[i], -1);
  layout.invalidateLengths();
  layout.setLength(3, 600, 3);
  layout.setLength(4, 400, 3);
  CHECK(layout.contentStartOf(3, 400) == 700);
  CHECK(layout.catchUp());
  CHECK(layout.contentStartOf(3, 400) == 1400);
  CHECK_FALSE(layout.catchUp());
  CHECK(layout.contentStartOf(3, 400) == 1400);
}

TEST_CASE("the means a list opens with leave the lengths from before a resize alone") {
  ListLayout layout = measured(6, 300);
  layout.invalidateLengths();
  setAll(layout, {3, 4}, 600);
  layout.takeMeans();
  CHECK(length(layout, 0) == 300);
}

TEST_CASE("one row that grows on its own leaves the others alone") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  layout.setLength(3, 300, 3);
  layout.setLength(3, 900, 3);
  layout.catchUp();
  CHECK(length(layout, 0) == 300);
  // Its neighbors kept their length.
  setAll(layout, {2, 4, 5}, 300);
  layout.catchUp();
  CHECK(length(layout, 0) == 300);
}

TEST_CASE("a change of the data moves no row that waits since a resize") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  setAll(layout, {3, 4, 5}, 600);
  layout.catchUp();
  CHECK(length(layout, 0) == 600);
  change(layout, {4, 5});
  setAll(layout, {4, 5}, 1800);
  layout.catchUp();
  CHECK(length(layout, 0) == 600);
}

TEST_CASE("rows that shrink to nothing leave the others a length") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  setAll(layout, {3, 4}, 0);
  layout.catchUp();
  CHECK(length(layout, 0) > 10);
  ListLayout thin = measured(8, 4);
  thin.invalidateLengths();
  setAll(thin, {3, 4}, 2);
  thin.catchUp();
  CHECK(length(thin, 0) == 4);
}

TEST_CASE("a second resize starts from what the rows came to") {
  ListLayout layout = measured(6, 300);
  layout.invalidateLengths();
  setAll(layout, {3, 4}, 600);
  layout.invalidateLengths();
  setAll(layout, {3, 4}, 300);
  layout.catchUp();
  CHECK(layout.contentLength(400) == 6 * 300);
}

TEST_CASE("each type changes by its own share, and one no one measured again keeps its length") {
  ListLayout layout;
  layout.reset(9, [](int index) { return index % 3; });
  for (int i = 0; i < 9; i++) layout.setLength(i, 100.f * (1 + i % 3), -1);
  layout.invalidateLengths();
  for (const int i : {3, 6}) layout.setLength(i, 200, 3);
  for (const int i : {4, 7}) layout.setLength(i, 100, 3);
  layout.catchUp();
  CHECK(length(layout, 0) == 200);
  CHECK(length(layout, 1) == 100);
  CHECK(length(layout, 2) == 300);
}

TEST_CASE("rows of two types that change alike tell for each other") {
  ListLayout layout;
  layout.reset(6, [](int index) { return index % 2; });
  for (int i = 0; i < 6; i++) layout.setLength(i, 100.f * (1 + i % 2), -1);
  layout.invalidateLengths();
  layout.setLength(2, 200, 2);
  layout.setLength(3, 400, 2);
  layout.catchUp();
  CHECK(length(layout, 0) == 200);
  CHECK(length(layout, 1) == 400);
}

TEST_CASE("a new estimate wins over the length a row had before a resize") {
  ListLayoutConfig config;
  config.estimatedItemLength = 300;
  ListLayout layout = measured(6, 300, config);
  layout.invalidateLengths();
  config.estimatedItemLength = 600;
  layout.configure(config, {});
  setAll(layout, {3, 4}, 610);
  layout.catchUp();
  CHECK(layout.contentStartOf(3, 400) == 1800);
}

TEST_CASE("rows that only have an estimate change with the others") {
  ListLayout layout = list(9);
  setAll(layout, {4, 5}, 300);
  layout.takeMeans();
  layout.invalidateLengths();
  setAll(layout, {4, 5}, 600);
  CHECK(layout.catchUp());
  CHECK(layout.contentLength(400) == 9 * 600);
}

TEST_CASE("new content that comes before the resize or after it changes the rows by as much") {
  ListLayout before = measured(6, 300);
  change(before, {0, 1, 2, 3, 4, 5});
  setAll(before, {3, 4}, 600);
  before.invalidateLengths();
  setAll(before, {3, 4}, 600);
  CHECK(before.catchUp());
  CHECK(before.contentLength(400) == 6 * 600);
  ListLayout after = measured(6, 300);
  after.invalidateLengths();
  setAll(after, {2, 3, 4, 5}, 300);
  change(after, {0, 1, 2, 3, 4, 5});
  setAll(after, {2, 3}, 600);
  CHECK(after.catchUp());
  CHECK(after.contentLength(400) == 6 * 600);
}

TEST_CASE("new content leaves the estimates as they are until its rows measure") {
  ListLayout layout = list(200);
  for (int i = 0; i < 100; i++) layout.setLength(i, 150, 0);
  std::vector<int> all(200);
  for (int i = 0; i < 200; i++) all[i] = i;
  change(layout, all);
  CHECK(layout.measured(0));
  CHECK_FALSE(layout.fresh(0));
  CHECK(layout.estimate(0) == 150);
  setAll(layout, {0, 1, 2, 3, 4}, 60);
  CHECK(layout.fresh(0));
  CHECK(layout.estimate(0) == doctest::Approx(145.5));
  CHECK(layout.itemLength(150) == doctest::Approx(145.5).epsilon(0.02));
  // A list that asks takes the new lengths into its mean.
  CHECK(layout.catchUp());
  CHECK(layout.itemLength(50) == 60);
  CHECK(layout.itemLength(150) == 60);
  CHECK(layout.estimate(0) == 60);
}

TEST_CASE("rows measured with their new content before it applies tell how the others change") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  setAll(layout, {4, 5, 6}, 360);
  // The new content is there: two rows measure with it, and three still show their old one.
  layout.setLength(2, 720, 4, 400, true);
  layout.setLength(3, 720, 4, 400, true);
  change(layout, {0, 1, 2, 3, 4, 5, 6, 7});
  CHECK(layout.fresh(2));
  CHECK_FALSE(layout.fresh(4));
  CHECK(layout.catchUp());
  CHECK(layout.contentLength(400) == 8 * 720);
  // The next change is one of its own.
  change(layout, {0, 1, 2, 3, 4, 5, 6, 7});
  CHECK_FALSE(layout.fresh(2));
}

TEST_CASE("a row that measured its old content once more does not mislead the others") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  layout.setLength(3, 300, 4);
  setAll(layout, {4, 5, 6}, 600);
  layout.catchUp();
  CHECK(layout.contentStartOf(3, 400) == 1800);
  // That row measures at last, after another resize that moves nothing else.
  layout.invalidateLengths();
  setAll(layout, {3, 4, 5, 6}, 600);
  layout.catchUp();
  CHECK(layout.contentStartOf(3, 400) == 1800);
}

TEST_CASE("a layout pass between the new lengths and the ops that bring them leaves the rows alone") {
  ListLayout layout = list(30);
  setAll(layout, {18, 19, 20, 21, 22, 23}, 322);
  layout.takeMeans();
  layout.invalidateLengths();
  setAll(layout, {19, 20, 21, 22}, 322);
  for (const int i : {18, 23, 24}) layout.setLength(i, 699, 20, 874, true);
  // The cells on screen still show the old content, and the row measured ahead is laid out at its new length.
  setAll(layout, {19, 20, 21, 22}, 322);
  layout.confirm(18, 699, 0.5f);
  CHECK_FALSE(layout.catchUp());
  std::vector<int> all(30);
  for (int i = 0; i < 30; i++) all[i] = i;
  change(layout, all);
  setAll(layout, {20, 21, 22}, 322);
  setAll(layout, {20, 21, 22}, 699);
  layout.catchUp();
  CHECK(layout.contentLength(874) == 30 * 699);
}

TEST_CASE("the lengths rows catch up to land on the pixel grid") {
  ListLayoutConfig config;
  config.pixel = 0.5f;
  ListLayout layout = list(4, config);
  const float widths[] = {101, 333, 202.5, 151};
  for (int i = 0; i < 4; i++) layout.setLength(i, widths[i], -1);
  layout.invalidateLengths();
  // 1.5 times as long, rounded to half a point.
  layout.setLength(2, 304, 2);
  layout.setLength(3, 226.5, 2);
  layout.catchUp();
  CHECK(length(layout, 0) == 151.5);
  CHECK(length(layout, 1) == 499.5);
}

TEST_CASE("rows that left the screen before the others grew change with them") {
  ListLayout layout = measured(14, 300);
  layout.invalidateLengths();
  // The cards still have their old width, and more of them fit.
  setAll(layout, {5, 6, 7, 8, 9, 10, 11}, 300);
  layout.catchUp(5, 11);
  setAll(layout, {7, 8, 9, 10}, 600);
  CHECK(layout.catchUp(7, 10));
  CHECK(layout.contentLength(400) == 14 * 600);
  // One that shows later at its old length keeps it.
  layout.setLength(3, 300, 4);
  layout.catchUp(3, 5);
  layout.setLength(4, 600, 4);
  layout.catchUp(6, 8);
  CHECK(length(layout, 3) == 300);
}

TEST_CASE("a row on screen keeps its length when the others grow") {
  ListLayout layout = measured(8, 300);
  layout.invalidateLengths();
  setAll(layout, {2, 3, 4, 5}, 300);
  setAll(layout, {2, 4}, 600);
  layout.catchUp(2, 5);
  CHECK(length(layout, 3) == 300);
  CHECK(length(layout, 5) == 300);
}

TEST_CASE("the rows of a short list change with the others too, once each has measured") {
  ListLayout layout = measured(4, 300);
  layout.invalidateLengths();
  setAll(layout, {0, 1, 2, 3}, 300);
  CHECK_FALSE(layout.catchUp(0, 3));
  setAll(layout, {2, 3}, 600);
  CHECK(layout.catchUp(2, 3));
  CHECK(layout.contentLength(400) == 4 * 600);
}

TEST_CASE("rows measured for the first time tell nothing about a resize") {
  // A list gets its size after its rows, and they only had a guess before.
  ListLayout layout = list(12);
  layout.invalidateLengths();
  const float widths[] = {200, 300, 310, 100};
  for (int i = 4; i < 8; i++) layout.setLength(i, widths[i - 4], 4);
  const double before = layout.contentLength(400);
  CHECK_FALSE(layout.catchUp(4, 7));
  CHECK(layout.contentLength(400) == before);
}

TEST_CASE("cards that each change by their own share keep the lengths they measured") {
  ListLayout layout = measured(40, 400);
  layout.invalidateLengths();
  const auto after = [](int i) { return 200.f + static_cast<float>(i * 37 % 150); };
  double start = 0;
  for (int top = 0; top + 4 <= 40; top += 4) {
    layout.scrollBegan();
    for (int i = top; i < top + 4; i++) layout.setLength(i, after(i), top);
    layout.catchUp(top, top + 3);
    layout.scrollEnded();
    CHECK(layout.contentStartOf(top, 800) == start);
    for (int i = top; i < top + 4; i++) start += after(i);
  }
}

TEST_CASE("a card that got longer keeps its length when the others keep theirs") {
  ListLayout layout = measured(20, 300);
  std::vector<int> all(20);
  for (int i = 0; i < 20; i++) all[i] = i;
  change(layout, all);
  layout.setLength(0, 390, 0);
  setAll(layout, {1, 2, 3}, 300);
  layout.catchUp(0, 3);
  setAll(layout, {4, 5, 6, 7, 8, 9}, 300);
  layout.catchUp(6, 9);
  CHECK(length(layout, 0) == 390);
}

TEST_CASE("two cards that grow after a scroll leave the others alone") {
  ListLayout layout = measured(20, 300);
  layout.invalidateLengths();
  layout.scrollBegan();
  for (int i = 0; i < 12; i++) layout.setLength(i, 300, 10);
  layout.catchUp(10, 11);
  layout.scrollEnded();
  setAll(layout, {10, 11}, 450);
  CHECK_FALSE(layout.catchUp(10, 11));
  CHECK(layout.contentStartOf(10, 800) == 3000);
  CHECK(length(layout, 15) == 300);
}

TEST_CASE("a turn during a scroll still tells once the scroll has ended") {
  ListLayout layout = measured(20, 300);
  layout.scrollBegan();
  layout.invalidateLengths();
  setAll(layout, {5, 6, 7, 8}, 300);
  layout.catchUp(5, 8);
  layout.scrollEnded();
  setAll(layout, {5, 6, 7}, 600);
  CHECK(layout.catchUp(5, 7));
  CHECK(layout.contentLength(400) == 20 * 600);
}

TEST_CASE("a list that comes back at its old size expects no card to change") {
  ListLayout layout = measured(20, 300);
  layout.invalidateLengths(false);
  CHECK_FALSE(layout.measured(0));
  CHECK_FALSE(layout.fresh(0));
  setAll(layout, {5, 6, 7}, 300);
  setAll(layout, {5, 6}, 450);
  layout.catchUp(5, 7);
  CHECK(length(layout, 0) == 300);
  CHECK(length(layout, 15) == 300);
}

TEST_CASE("the move that new lengths would make is the one they make") {
  std::mt19937 random(7);
  const auto pick = [&](int from, int to) { return std::uniform_int_distribution<int>(from, to)(random); };
  for (int round = 0; round < 400; round++) {
    ListLayoutConfig config;
    config.inverted = round % 2 == 1;
    config.stackFromEnd = round % 4 == 2;
    config.lanes = round % 5 == 0 ? 2 : 1;
    config.masonry = round % 10 == 0;
    config.separator = round % 3 == 0 ? 1 : 0;
    config.mainGap = static_cast<float>(pick(0, 12));
    config.paddingStart = static_cast<float>(pick(0, 30));
    config.paddingEnd = static_cast<float>(pick(0, 30));
    const int count = pick(1, 40);
    ListLayout layout = list(count, config);
    for (int i = 0; i < count; i++) layout.setLength(i, static_cast<float>(pick(20, 200)), -1);
    std::vector<std::pair<int, float>> lengths;
    for (int i = 0; i < count; i++) {
      if (pick(0, 5) == 0) lengths.emplace_back(i, static_cast<float>(pick(20, 200)));
    }
    const int anchor = pick(0, count - 1);
    const LengthChange told = layout.changeWith(lengths, anchor, 800);
    const LengthChange made = layout.setLengths(lengths, anchor, 800);
    CAPTURE(round);
    CHECK(told.anchorMoved == doctest::Approx(made.anchorMoved));
    CHECK(told.contentMoved == doctest::Approx(made.contentMoved));
  }
}

TEST_CASE("a measured header is no measured row") {
  ListLayoutConfig config;
  config.dataStart = 1;
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(10, [](int index) { return index == 0 ? kHeaderViewType : 0; });
  layout.setLength(0, 300, 0);
  CHECK_FALSE(layout.anyRowMeasured());
  layout.setLength(1, 90, 0);
  CHECK(layout.anyRowMeasured());
  // Its old length is a good guess after a text size change too.
  layout.invalidateLengths();
  CHECK(layout.anyRowMeasured());
}
