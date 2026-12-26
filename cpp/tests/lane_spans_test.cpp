#include "doctest.h"

#include "core/LaneSpans.h"
#include "core/ListLayout.h"

using namespace flume;

namespace {

const ListLayout::TypeOf kOneType = [](int) { return 0; };

ListLayout grid(int count, LaneSpans spans, ListLayoutConfig config = {}) {
  config.lanes = 3;
  ListLayout layout;
  layout.configure(config, std::move(spans));
  layout.reset(count, kOneType);
  for (int i = 0; i < count; i++) layout.setLength(i, 40, 0);
  return layout;
}

std::vector<int> rowsOf(const ListLayout& layout) {
  std::vector<int> rows;
  for (int i = 0; i < layout.count(); i++) rows.push_back(layout.rowOf(i));
  return rows;
}

}  // namespace

TEST_CASE("an item takes the lanes of its span and starts a new row where it does not fit") {
  const ListLayout layout = grid(7, {{}, {{0, 2}, {2, 2}, {4, 3}}});
  CHECK(rowsOf(layout) == std::vector<int>{0, 0, 1, 1, 2, 3, 3});
  CHECK(layout.rectOf(0, 300, 1000) == ItemRect{0, 0, 200, 40});
  CHECK(layout.rectOf(1, 300, 1000) == ItemRect{200, 0, 100, 40});
  CHECK(layout.rectOf(2, 300, 1000) == ItemRect{0, 40, 200, 40});
  CHECK(layout.rectOf(4, 300, 1000) == ItemRect{0, 80, 300, 40});
  CHECK(layout.rectOf(6, 300, 1000) == ItemRect{100, 120, 100, 40});
}

TEST_CASE("a row an item left short ends with empty lanes") {
  const ListLayout layout = grid(4, {{}, {{1, 3}, {2, 2}}});
  CHECK(rowsOf(layout) == std::vector<int>{0, 1, 2, 2});
}

TEST_CASE("a wide item covers the gaps between its lanes") {
  ListLayoutConfig config;
  config.crossGap = 6;
  config.laneInsetStart = 4;
  config.laneInsetEnd = 8;
  config.paddingCrossStart = 10;
  const ListLayout layout = grid(5, {{}, {{0, 2}, {2, 3}}}, config);
  const float lane = (300.f - 10 - 4 - 8 - 12) / 3;
  CHECK(layout.crossLength(0, 300) == doctest::Approx(2 * lane + 6));
  CHECK(layout.rectOf(1, 300, 1000).x == doctest::Approx(14 + 2 * lane + 12));
  CHECK(layout.crossLength(2, 300) == doctest::Approx(3 * lane + 12));
}

TEST_CASE("a span wider than the grid takes the whole row, and one below 1 takes one lane") {
  const ListLayout layout = grid(4, {{}, {{0, 9}, {1, 0}}});
  CHECK(rowsOf(layout) == std::vector<int>{0, 1, 1, 1});
  CHECK(layout.crossLength(0, 300) == 300);
  CHECK(layout.crossLength(1, 300) == 100);
}

TEST_CASE("a full-width item wins over a span of its own") {
  const LaneSpans spans({1}, {{1, 2}});
  CHECK(spans.of(1, 3) == 3);
  CHECK(rowsOf(grid(3, spans)) == std::vector<int>{0, 1, 2});
}

TEST_CASE("the line under a wide item is as wide as its lanes") {
  ListLayoutConfig config;
  config.separator = 1;
  const ListLayout layout = grid(4, {{}, {{0, 2}}}, config);
  CHECK(layout.separatorRect(0, 300) == ItemRect{0, 40, 200, 1});
  CHECK(layout.separatorRect(1, 300) == ItemRect{0, 40, 100, 1});
}

TEST_CASE("a batch takes the spans of its own data") {
  ListLayout layout = grid(4, {{}, {{0, 2}}});
  ListOps prepend;
  prepend.inserted = {{0, 1}};
  layout.apply(prepend, 5, kOneType, {{}, {{1, 2}}});
  CHECK(rowsOf(layout) == std::vector<int>{0, 0, 1, 1, 1});
}

TEST_CASE("the last row starts at the item that opened it") {
  CHECK(lastRowStart(0, 3, {}) == 0);
  CHECK(lastRowStart(7, 3, {}) == 6);
  CHECK(lastRowStart(7, 3, {{4}}) == 5);
  CHECK(lastRowStart(4, 3, {{}, {{0, 2}, {2, 2}}}) == 2);
  CHECK(lastRowStart(4, 3, {{}, {{3, 2}}}) == 3);
  CHECK(lastRowStart(6, 3, {{2}, {{4, 3}}}) == 5);
  for (int count = 1; count < 12; count++) {
    const LaneSpans spans({}, {{1, 3}, {4, 2}, {5, 2}, {9, 2}});
    const ListLayout layout = grid(count, spans);
    int first = count - 1;
    while (first > 0 && layout.rowOf(first - 1) == layout.rowOf(count - 1)) first--;
    CHECK(lastRowStart(count, 3, spans) == first);
  }
}

TEST_CASE("the spans of a snapshot are the ones in range, in order") {
  CHECK(widePairs({5, 2, 1, 3, 9, 2, 2, 1, -1, 2}, 6) == std::vector<std::pair<int, int>>{{1, 3}, {5, 2}});
}
