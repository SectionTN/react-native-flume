#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <random>

#include "adapter/ScrollTargets.h"

using namespace flume;

namespace {

const std::function<float(int)> kRows100 = [](int) { return 100.0f; };

}  // namespace

TEST_CASE("an index past a list that shrank clamps to its last row") {
  CHECK(*clampIndex(7, 5) == 4);
  CHECK(*clampIndex(-1, 5) == 0);
  CHECK_FALSE(clampIndex(0, 0));
}

TEST_CASE("viewPosition places the item from the start edge in content order") {
  CHECK(alignedViewportStart(2000, 100, 1000, 0, 0, false) == 2000);
  CHECK(alignedViewportStart(2000, 100, 1000, 1, 0, false) == 1100);
  CHECK(alignedViewportStart(2000, 100, 1000, 0.5f, 10, false) == 1540);
  CHECK(alignedViewportStart(2000, 100, 1000, 0, 0, true) == 1100);
  CHECK(alignedViewportStart(2000, 100, 1000, 1, 0, true) == 2000);
}

TEST_CASE("an offset clamps to the scrollable range with the insets") {
  CHECK(clampOffset(-100, 2000, 800, 50, 30) == -50);
  CHECK(clampOffset(5000, 2000, 800, 50, 30) == 1230);
  CHECK(clampOffset(100, 300, 800, 50, 30) == -50);
}

TEST_CASE("a landing covers the screen after the target and two rows each side") {
  CHECK(landingRows(50, 0, 1000, 100, kRows100) == IndexRange{48, 61});
}

TEST_CASE("an end-aligned landing covers the screen above the target") {
  CHECK(landingRows(50, 1, 1000, 100, kRows100) == IndexRange{39, 52});
}

TEST_CASE("the landing stays inside the list") {
  CHECK(landingRows(0, 0, 1000, 100, kRows100).first == 0);
  CHECK(landingRows(99, 0, 1000, 100, kRows100).last == 99);
}

TEST_CASE("a landing in a masonry list has every item on the screen, and two each side") {
  std::mt19937 random(7);
  for (const int lanes : {2, 3, 4}) {
    for (const bool inverted : {false, true}) {
      ListLayoutConfig config;
      config.lanes = lanes;
      config.masonry = true;
      config.inverted = inverted;
      config.mainGap = 8;
      ListLayout layout;
      layout.configure(config, LaneSpans{});
      layout.reset(200, [](int) { return 0; });
      for (int i = 0; i < 200; i++) layout.setLength(i, 40.f + static_cast<float>(random() % 200), -1);
      for (const float viewPosition : {0.f, 0.5f, 1.f}) {
        for (int target = 0; target < 200; target++) {
          const ItemRect at = layout.rectOf(target, 400, 500);
          const float end = static_cast<float>(layout.contentLength(500)) - 500;
          const float start = std::clamp(alignedViewportStart(at.y, at.height, 500, viewPosition, 20, inverted), 0.f, end);
          int first = target;
          int last = target;
          for (int i = 0; i < 200; i++) {
            const ItemRect rect = layout.rectOf(i, 400, 500);
            if (rect.y >= start + 500 || rect.y + rect.height <= start) continue;
            first = std::min(first, i);
            last = std::max(last, i);
          }
          REQUIRE(landingItems(layout, target, viewPosition, 500, 20) == IndexRange{std::max(0, first - 2), std::min(199, last + 2)});
        }
      }
    }
  }
}

TEST_CASE("a landing in a masonry list stays inside it") {
  ListLayoutConfig config;
  config.lanes = 2;
  config.masonry = true;
  ListLayout layout;
  layout.configure(config, LaneSpans{});
  CHECK(landingItems(layout, 3, 0, 500) == IndexRange{0, -1});
  layout.reset(3, [](int) { return 0; });
  for (int i = 0; i < 3; i++) layout.setLength(i, 100, -1);
  CHECK(landingItems(layout, 9, 0, 500) == IndexRange{0, 2});
  // Far from its item it has only the ones on the screen.
  layout.reset(1000, [](int) { return 0; });
  for (int i = 0; i < 1000; i++) layout.setLength(i, 100, -1);
  CHECK(landingItems(layout, 0, 0, 500, -5000) == IndexRange{98, 111});
}

TEST_CASE("a landing at an end of the list covers the whole screen there") {
  // Row 97 asked for at the top, but the list stops at its end, so rows 90 to 99 show.
  CHECK(landingRows(97, 0, 1000, 100, kRows100) == IndexRange{88, 99});
  // Row 2 asked for at the bottom, but the list stops at its start, so rows 0 to 9 show.
  CHECK(landingRows(2, 1, 1000, 100, kRows100) == IndexRange{0, 11});
  // A list shorter than the screen shows all of it.
  CHECK(landingRows(1, 0, 1000, 4, kRows100) == IndexRange{0, 3});
}

TEST_CASE("a landing covers the rows a view offset brings in") {
  // 300 before the target shows rows 47 to 49, and three rows fewer after it.
  CHECK(landingRows(50, 0, 1000, 100, kRows100, 300) == IndexRange{45, 58});
  CHECK(landingRows(50, 0, 1000, 100, kRows100, -300) == IndexRange{48, 64});
  // However large the offset is, no more than a screen on each side.
  CHECK(landingRows(50, 0, 1000, 100, kRows100, 5000).first == 38);
  CHECK(landingRows(50, 0, 1000, 100, kRows100, -5000).last == 71);
}

TEST_CASE("a glide keeps the rows nearest the landing") {
  CHECK(glideWindow({0, 11}, {500, 511}) == IndexRange{464, 511});
  CHECK(glideWindow({600, 611}, {500, 511}) == IndexRange{500, 547});
  CHECK(glideWindow({0, 11}, {19, 30}) == IndexRange{0, 30});
}

TEST_CASE("a glide has every row of two screens of small rows") {
  CHECK(glideWindow({132, 167}, {98, 135}) == IndexRange{98, 167});
  CHECK(glideWindow({98, 135}, {132, 167}) == IndexRange{98, 167});
  // The rows on the screen now are there already, so those between them and the target come first.
  CHECK(glideWindow({70, 105}, {138, 177}) == IndexRange{102, 177});
}

TEST_CASE("a removal at a chat's newest end finds the row it reveals measured") {
  CHECK(batchRows({50, 59}, 1000, 100, kRows100) == IndexRange{40, 69});
}

TEST_CASE("the rows past each edge count their measured lengths") {
  const std::function<float(int)> rows50 = [](int) { return 50.0f; };
  CHECK(batchRows({50, 59}, 1000, 100, rows50) == IndexRange{30, 79});
}

TEST_CASE("the rows a batch can reveal stay inside the list") {
  CHECK(batchRows({0, 9}, 1000, 15, kRows100) == IndexRange{0, 14});
}

TEST_CASE("a far target jumps to one viewport before it first") {
  CHECK(*preJumpOffset(0, 5000, 1000) == 4000);
  CHECK(*preJumpOffset(9930, 5000, 1000) == 6000);
  CHECK_FALSE(preJumpOffset(3500, 5000, 1000));
}

TEST_CASE("only a distance past two viewports is a jump distance") {
  CHECK(pastJumpDistance(2001, 1000));
  CHECK_FALSE(pastJumpDistance(2000, 1000));
  CHECK_FALSE(pastJumpDistance(-5000, 1000));
}

TEST_CASE("a chat keeps its newest rows in view when a keyboard shrinks the list") {
  CHECK(offsetAfterViewportChange(true, 1000, 800, 500, 0, 5000) == doctest::Approx(1300));
  CHECK(offsetAfterViewportChange(true, 1000, 500, 800, 0, 5000) == doctest::Approx(700));
}

TEST_CASE("an upright list keeps its offset when the viewport shrinks") {
  CHECK(offsetAfterViewportChange(false, 1000, 800, 500, 0, 5000) == doctest::Approx(1000));
}

TEST_CASE("the kept end stays inside the scroll range") {
  CHECK(offsetAfterViewportChange(true, 4900, 800, 500, 0, 5000) == doctest::Approx(5000));
  CHECK(offsetAfterViewportChange(true, 100, 500, 800, -40, 5000) == doctest::Approx(-40));
}

TEST_CASE("an initial index past the data opens at the content end") {
  CHECK(*openingLanding(3, 0, 10) == Landing{3, 0, false});
  CHECK(openingLanding(40, 0.5f, 10)->contentEnd);
  CHECK_FALSE(openingLanding(-1, 0, 10));
  CHECK_FALSE(openingLanding(3, 0, 0));
}

TEST_CASE("an initial index keeps its view position") {
  CHECK(*openingLanding(50, 0.5f, 100) == Landing{50, 0.5f, false});
}

namespace {

ListLayout rows(int count, ListLayoutConfig config) {
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(count, [](int) { return 0; });
  for (int i = 0; i < count; i++) layout.setLength(i, 100, 0);
  return layout;
}

}  // namespace

TEST_CASE("a viewport at the edge a list rests at keeps that edge, elsewhere none") {
  ListLayout upright = rows(20, {});
  CHECK(restingEdgeAt(upright, 0, 1000) == VisualEdge::Top);
  CHECK_FALSE(restingEdgeAt(upright, 10, 1000));
  CHECK_FALSE(restingEdgeAt(upright, 1000, 1000));
  ListLayoutConfig flipped;
  flipped.inverted = true;
  ListLayout inverted = rows(20, flipped);
  CHECK(restingEdgeAt(inverted, 1000, 1000) == VisualEdge::Bottom);
  CHECK_FALSE(restingEdgeAt(inverted, 990, 1000));
  CHECK_FALSE(restingEdgeAt(inverted, 0, 1000));
  ListLayoutConfig stacked;
  stacked.stackFromEnd = true;
  CHECK(restingEdgeAt(rows(3, stacked), 0, 1000) == VisualEdge::Bottom);
  CHECK_FALSE(restingEdgeAt(rows(0, {}), 0, 1000));
}

TEST_CASE("a kept anchor holds its distance from the end of a list anchored there when the viewport resizes") {
  // The edge at 1500 sat 100 above the end of a 900 viewport from 700, then the viewport lost 45 at its top.
  CHECK(keptViewportStart(1500, 100, true, 855) == 745);
  CHECK(keptViewportStart(1500, 800, false, 855) == 700);
}

TEST_CASE("an upright list that follows lands on its new end when a row grows") {
  ListLayout layout = rows(30, {});
  const float viewport = 500;
  const float offset = 2470;  // 30 short of the end, inside the threshold
  const LengthChange change = layout.setLength(29, 140, layout.anchorAt(offset, viewport), viewport);
  const float high = clampOffset(INFINITY, layout.contentLength(viewport), viewport, 0, 0);
  CHECK(offsetAfterLengthChange(true, offset, change.anchorMoved, 0, high) == doctest::Approx(2540));
  CHECK(offsetAfterLengthChange(false, offset, change.anchorMoved, 0, high) == doctest::Approx(2470));
}

TEST_CASE("short content that follows stays at its start until it outgrows the viewport") {
  ListLayout layout = rows(3, {});
  const float viewport = 500;
  LengthChange change = layout.setLength(2, 140, layout.anchorAt(0, viewport), viewport);
  float high = clampOffset(INFINITY, layout.contentLength(viewport), viewport, 0, 0);
  CHECK(offsetAfterLengthChange(true, 0, change.anchorMoved, 0, high) == doctest::Approx(0));
  change = layout.setLength(2, 400, layout.anchorAt(0, viewport), viewport);
  high = clampOffset(INFINITY, layout.contentLength(viewport), viewport, 0, 0);
  CHECK(offsetAfterLengthChange(true, 0, change.anchorMoved, 0, high) == doctest::Approx(100));
}

TEST_CASE("the header over a target is the one its section pins") {
  const std::vector<int> sticky{0, 5, 9};
  CHECK(flume::headerOver(sticky, 7, false) == 5);
  CHECK(flume::headerOver(sticky, 1, false) == 0);
  CHECK(flume::headerOver(sticky, 12, false) == 9);
  // A header is its own row, so only the one before it covers its place.
  CHECK(flume::headerOver(sticky, 5, false) == 0);
  CHECK(flume::headerOver(sticky, 0, false) == std::nullopt);
  CHECK(flume::headerOver({4}, 2, false) == std::nullopt);
  // Nothing pins in this list.
  CHECK(flume::headerOver({}, 2, false) == std::nullopt);
  // Inverted, the header of the section above pins at the top.
  CHECK(flume::headerOver(sticky, 7, true) == 9);
  CHECK(flume::headerOver(sticky, 9, true) == std::nullopt);
}

TEST_CASE("a target below a header takes its place in the area the header leaves") {
  const float item = 50, viewport = 600, header = 40;
  const auto start = [&](float position, float offset, bool inverted) {
    const float lead = flume::headerLead(header, position, inverted);
    return flume::alignedViewportStart(1000, item, viewport, position, offset + lead, inverted);
  };
  // Position 0 puts it right under the header, 1 at the end of the viewport, 0.5 in the middle of the rest.
  CHECK(start(0, 0, false) == doctest::Approx(960));
  CHECK(start(1, 0, false) == doctest::Approx(450));
  CHECK(start(0.5, 0, false) == doctest::Approx(705));
  CHECK(start(0, 10, false) == doctest::Approx(950));
  // Inverted, position 1 is the top, under the header.
  CHECK(start(0, 0, true) == doctest::Approx(450));
  CHECK(start(1, 0, true) == doctest::Approx(960));
}
TEST_CASE("a landing under a header covers the rows the header hides") {
  // 250 of header hides three rows of 100, then two more rows as on every landing.
  CHECK(landingRows(50, 0, 1000, 100, kRows100, 250) == IndexRange{45, 59});
  // Inverted the header is at the far end, so the rows it hides come after the target.
  CHECK(landingRows(50, 1, 1000, 100, kRows100, -250) == IndexRange{41, 55});
}

