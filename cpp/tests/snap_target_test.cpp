#include "doctest.h"

#include <optional>
#include <string>
#include <vector>

#include "core/SnapTarget.h"

using namespace flume;

namespace {

constexpr float kViewport = 400;

ListLayoutConfig rowsOf(float length, int lanes = 1) {
  ListLayoutConfig config;
  config.estimatedItemLength = length;
  config.lanes = lanes;
  return config;
}

// 10 rows of 260, so the content is 2600 and the last offset 2200.
ListLayout tenRows(ListLayoutConfig config = rowsOf(260), int count = 10) {
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(count, [](int) { return 0; });
  return layout;
}

struct Case {
  std::string name;
  SnapConfig config;
  SnapRelease release;
  std::optional<SnapTarget> expected;
};

void check(const std::vector<Case>& cases, const ListLayout& layout, float viewport = kViewport) {
  for (const Case& c : cases) {
    CAPTURE(c.name);
    const std::optional<SnapTarget> target = snapTarget(c.config, c.release, layout, viewport);
    REQUIRE(target.has_value() == c.expected.has_value());
    if (!target) continue;
    CHECK(target->offset == doctest::Approx(c.expected->offset));
    CHECK(target->index == c.expected->index);
  }
}

}  // namespace

TEST_CASE("an alignment alone leaves the list free") {
  SnapConfig config{.align = SnapAlign::Start};
  CHECK_FALSE(config.active());
  check({{"fling", config, {0, 500, 1}, std::nullopt}}, tenRows());
}

TEST_CASE("an interval stops at the next multiple past the landing") {
  const SnapConfig plain{.interval = 260};
  const SnapConfig centered{.interval = 260, .align = SnapAlign::Center};
  const SnapConfig ended{.interval = 260, .align = SnapAlign::End};
  const SnapConfig single{.interval = 260, .disableIntervalMomentum = true};
  check(
      {
          {"forward", plain, {0, 300, 1}, SnapTarget{520, -1}},
          {"back", plain, {900, 700, -1}, SnapTarget{520, -1}},
          {"still, nearest", plain, {380, 380, 0}, SnapTarget{260, -1}},
          {"still, half way", plain, {130, 130, 0}, SnapTarget{260, -1}},
          {"centered, never behind the landing", centered, {0, 200, 1}, SnapTarget{450, -1}},
          {"centered, back to the first", centered, {180, 40, -1}, SnapTarget{0, -1}},
          {"end aligned", ended, {0, 200, 1}, SnapTarget{380, -1}},
          {"one interval without momentum", single, {10, 2000, 1}, SnapTarget{260, -1}},
          {"the end of the content", plain, {2000, 2150, 1}, SnapTarget{2200, -1}},
      },
      tenRows());
}

TEST_CASE("offsets snap between themselves and the edges") {
  const SnapConfig three{.offsets = {100, 350, 900}};
  const SnapConfig two{.offsets = {500, 900}};
  const SnapConfig freeStart{.offsets = {500, 900}, .toStart = false};
  const SnapConfig freeEnd{.offsets = {500, 900}, .toEnd = false};
  const SnapConfig far{.offsets = {100, 9000}};
  check(
      {
          {"forward", three, {0, 400, 1}, SnapTarget{900, -1}},
          {"the start counts", two, {300, 100, -1}, SnapTarget{0, -1}},
          {"the end counts", two, {1000, 1500, 1}, SnapTarget{2200, -1}},
          {"free before the first", freeStart, {300, 100, -1}, std::nullopt},
          {"back onto the first", freeStart, {700, 100, -1}, SnapTarget{500, -1}},
          {"free past the last", freeEnd, {1000, 1500, 1}, std::nullopt},
          {"onto the last", freeEnd, {700, 1500, 1}, SnapTarget{900, -1}},
          {"past the content", far, {500, 1000, 1}, SnapTarget{2200, -1}},
      },
      tenRows());
}

TEST_CASE("indices snap to their rows") {
  const SnapConfig starts{.indices = {0, 3, 6}};
  const SnapConfig centered{.indices = {0, 3, 6}, .align = SnapAlign::Center};
  const SnapConfig missing{.indices = {3, 40}};
  check(
      {
          {"a row's start", starts, {0, 800, 1}, SnapTarget{1560, 6}},
          {"a row's center", centered, {0, 300, 1}, SnapTarget{710, 3}},
          {"an index past the data", missing, {800, 1000, 1}, SnapTarget{2200, -1}},
      },
      tenRows());
}

TEST_CASE("paging moves one viewport") {
  const SnapConfig paging{.paging = true};
  check(
      {
          {"forward", paging, {10, 1900, 1}, SnapTarget{400, -1}},
          {"back", paging, {790, 100, -1}, SnapTarget{400, -1}},
          {"still", paging, {590, 590, 0}, SnapTarget{400, -1}},
          {"from a page's edge", paging, {400, 900, 1}, SnapTarget{800, -1}},
          {"from a page a pixel off", paging, {399.67, 900, 1}, SnapTarget{800, -1}},
          {"back from a page a pixel off", paging, {400.33, 100, -1}, SnapTarget{0, -1}},
          {"at the end", paging, {2200, 2300, 1}, SnapTarget{2200, -1}},
          {"the last page is short", paging, {2010, 2100, 1}, SnapTarget{2200, -1}},
      },
      tenRows());
}

TEST_CASE("paging with an alignment moves one row") {
  const SnapConfig centered{.paging = true, .align = SnapAlign::Center};
  const SnapConfig starts{.paging = true, .align = SnapAlign::Start};
  check(
      {
          {"forward", centered, {10, 1900, 1}, SnapTarget{190, 1}},
          {"back", centered, {400, 0, -1}, SnapTarget{190, 1}},
          {"still", centered, {300, 300, 0}, SnapTarget{190, 1}},
          {"past the last aligned row", starts, {2100, 2300, 1}, SnapTarget{2200, 9}},
      },
      tenRows());
}

TEST_CASE("the padding is no page of its own") {
  ListLayoutConfig padded = rowsOf(260);
  padded.paddingStart = 20;
  padded.paddingEnd = 30;
  const SnapConfig starts{.paging = true, .align = SnapAlign::Start};
  const SnapConfig ends{.paging = true, .align = SnapAlign::End};
  check(
      {
          {"from the content start", starts, {0, 900, 1}, SnapTarget{280, 1}},
          {"back to the content start", starts, {270, 0, -1}, SnapTarget{0, 0}},
          {"to the content end", ends, {2000, 2300, 1}, SnapTarget{2250, 9}},
          {"back from the content end", ends, {2250, 2000, -1}, SnapTarget{1960, 8}},
      },
      tenRows(padded));
}

TEST_CASE("offsets win over indices, the interval and paging") {
  SnapConfig config{.paging = true, .interval = 260, .offsets = {100}, .indices = {3}};
  check({{"offsets", config, {0, 60, 1}, SnapTarget{100, -1}}}, tenRows());
  config.offsets.clear();
  check({{"indices", config, {0, 60, 1}, SnapTarget{780, 3}}}, tenRows());
  config.indices.clear();
  check({{"interval", config, {0, 60, 1}, SnapTarget{260, -1}}}, tenRows());
}

TEST_CASE("content shorter than the viewport stays at its start") {
  check(
      {
          {"interval", {.interval = 100}, {0, 50, 1}, SnapTarget{0, -1}},
          {"paging", {.paging = true}, {0, 50, 1}, SnapTarget{0, -1}},
          {"no rows", {.indices = {2}}, {0, 50, 1}, SnapTarget{0, -1}},
      },
      tenRows(rowsOf(260), 0), 3000);
}

TEST_CASE("a row that measures moves its snap") {
  ListLayout layout = tenRows();
  CHECK(snapOffsetOf(1, SnapAlign::Start, layout, kViewport) == doctest::Approx(260));
  layout.setLength(0, 300, 0);
  CHECK(snapOffsetOf(1, SnapAlign::Start, layout, kViewport) == doctest::Approx(300));
}

TEST_CASE("a grid row is one page and an inverted list counts from its end") {
  const SnapConfig starts{.paging = true, .align = SnapAlign::Start};
  check({{"grid", starts, {10, 900, 1}, SnapTarget{260, 2}}}, tenRows(rowsOf(260, 2)));
  ListLayoutConfig inverted = rowsOf(260);
  inverted.inverted = true;
  inverted.paddingEnd = 20;
  check({{"inverted", starts, {30, 900, 1}, SnapTarget{280, 1}}}, tenRows(inverted));
}
