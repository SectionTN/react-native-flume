#include "doctest.h"

#include <vector>

#include "adapter/ScrollEvents.h"
#include "adapter/ScrollSnap.h"

using namespace flume;

namespace {

// Ten rows of 260 in a scroll view of 400: 2,600 of content.
ListLayout rows(bool inverted = false) {
  ListLayout layout;
  ListLayoutConfig config;
  config.inverted = inverted;
  layout.configure(config, {});
  layout.reset(10, [](int) { return 0; });
  for (int i = 0; i < 10; i++) layout.setLength(i, 260, -1, 400);
  return layout;
}

SnapConfig every(double interval) {
  SnapConfig config;
  config.interval = interval;
  return config;
}

SnapConfig at(std::vector<double> offsets) {
  SnapConfig config;
  config.offsets = std::move(offsets);
  return config;
}

SnapConfig pages() {
  SnapConfig config;
  config.paging = true;
  return config;
}

SnapConfig aligned(SnapAlign align) {
  SnapConfig config = pages();
  config.align = align;
  return config;
}

SnapConfig oneStep(double interval) {
  SnapConfig config = every(interval);
  config.disableIntervalMomentum = true;
  return config;
}

double landing(const std::optional<SnapTarget>& target) {
  REQUIRE(target.has_value());
  return target->offset;
}

}  // namespace

TEST_SUITE("scroll snap") {
  TEST_CASE("an upright list snaps at its content offsets") {
    CHECK(landing(scrollSnap(every(260), {0, 300, 1}, rows(), {400})) == doctest::Approx(520));
  }

  TEST_CASE("an inverted list counts its points from the bottom") {
    const ListLayout layout = rows(true);
    // The bottom is offset 2200, and a swipe up the list lowers the offset.
    CHECK(landing(scrollSnap(every(260), {2200, 1900, -1}, layout, {400, 0, 0, true})) == doctest::Approx(1680));
    CHECK(landing(scrollSnap(pages(), {2200, 1000, -1}, layout, {400, 0, 0, true})) == doctest::Approx(1800));
  }

  TEST_CASE("a page is what the insets leave of the scroll view") {
    CHECK(landing(scrollSnap(pages(), {-40, 900, 1}, rows(), {460, 40, 20})) == doctest::Approx(360));
  }

  TEST_CASE("snapToOffsets rests where scrollToOffset goes") {
    for (const bool inverted : {false, true}) {
      CAPTURE(inverted);
      const ListLayout layout = rows(inverted);
      const ScrollBox box{460, 40, 20, inverted};
      const double command = contentStartOffset(500, 2600, 460, inverted);
      CHECK(landing(scrollSnap(at({500, 900}), {command + 30, command + 30, 0}, layout, box)) == doctest::Approx(command));
    }
  }

  TEST_CASE("the ends of the list are its resting offsets") {
    const ScrollBox box{460, 40, 20};
    CHECK(landing(scrollSnap(at({500}), {300, 100, -1}, rows(), box)) == doctest::Approx(-40));
    CHECK(landing(scrollSnap(at({500}), {900, 1500, 1}, rows(), box)) == doctest::Approx(2160));
  }

  TEST_CASE("a pull past an edge is left to the bounce") {
    CHECK_FALSE(scrollSnap(pages(), {-120, -60, 0}, rows(), {400}).has_value());
    CHECK_FALSE(scrollSnap(pages(), {-80, 0, -1}, rows(), {400}).has_value());
    CHECK_FALSE(scrollSnap(pages(), {2300, 2200, 0}, rows(), {400}).has_value());
  }

  TEST_CASE("a flick back from past the edge turns the page") {
    CHECK(landing(scrollSnap(pages(), {-50, 600, 1}, rows(), {400})) == doctest::Approx(400));
  }

  TEST_CASE("a list with no room snaps nowhere") {
    CHECK_FALSE(scrollSnap(pages(), {10, 50, 1}, rows(), {40, 40, 20}).has_value());
  }

  TEST_CASE("a row stays aligned in the viewport the insets leave") {
    CHECK(scrollSnapOffsetOf(3, SnapAlign::Center, rows(), {460, 40, 20}) == doctest::Approx(3 * 260 - 70 - 40));
    // Inverted, row 3 starts 780 from the bottom.
    CHECK(scrollSnapOffsetOf(3, SnapAlign::Start, rows(true), {400, 0, 0, true}) == doctest::Approx(2600 - 780 - 400));
  }
  TEST_CASE("UIScrollView's pager turns the same pages where every point is a whole viewport") {
    // Rows of 260 in a viewport of 260.
    CHECK(pagesAsScrollView(pages(), 520, rows(), {260}));
    CHECK(pagesAsScrollView(aligned(SnapAlign::Center), 520, rows(), {260}));
    CHECK(pagesAsScrollView(aligned(SnapAlign::Start), 1430, rows(true), {260, 0, 0, true}));
    CHECK(pagesAsScrollView(oneStep(260), 0, rows(), {260}));
    // The last page is a part of one, which both cut at the end.
    CHECK(pagesAsScrollView(pages(), 1900, rows(), {400}));
  }

  TEST_CASE("UIScrollView's pager stays out where its pages are not the list's") {
    // Momentum can carry an interval past the next point.
    CHECK_FALSE(pagesAsScrollView(every(260), 520, rows(), {260}));
    CHECK_FALSE(pagesAsScrollView(aligned(SnapAlign::Start), 520, rows(), {400}));
    // 2,600 is six and a half pages of 400, so pages from the bottom end between the ones from the top.
    CHECK_FALSE(pagesAsScrollView(pages(), 800, rows(true), {400, 0, 0, true}));
    CHECK_FALSE(pagesAsScrollView(pages(), 0, rows(), {300, 40, 0}));
    CHECK_FALSE(pagesAsScrollView(SnapConfig{}, 0, rows(), {260}));
  }

  TEST_CASE("one row of another length within a swipe keeps UIScrollView's pager out") {
    ListLayout layout = rows();
    layout.setLength(4, 130, -1, 260);
    CHECK_FALSE(pagesAsScrollView(aligned(SnapAlign::Start), 780, layout, {260}));
    CHECK(pagesAsScrollView(aligned(SnapAlign::Start), 0, layout, {260}));
  }
  TEST_CASE("a page before rows no one has measured stays inside the content the list has") {
    ListLayout layout;
    layout.configure({}, {});
    layout.reset(20, [](int) { return 0; });
    for (int i = 3; i < 8; i++) layout.setLength(i, 390, -1);
    // Row 3 is at 150 while rows 0 to 2 count 50 each.
    CHECK(landing(scrollSnap(pages(), {150, 0, -1}, layout, {390})) == doctest::Approx(0));
    CHECK(landing(scrollSnap(pages(), {160, 500, 1}, layout, {390})) == doctest::Approx(540));
    CHECK_FALSE(pagesAsScrollView(pages(), 540, layout, {390}));
  }
}

TEST_CASE("a kept point counts the insets, and the bottom of an inverted list") {
  SnapConfig centered = every(260);
  centered.align = SnapAlign::Center;
  const ScrollBox narrow{420, 20, 0};
  const ScrollBox wide{820, 20, 0};
  // The fifth card centered in the 400 the inset leaves, then in 800.
  const std::optional<SnapPoint> point = scrollSnapPointAt(centered, 950, rows(), narrow);
  REQUIRE(point.has_value());
  CHECK(scrollSnapPointOffset(*point, centered, 950, rows(), wide) == 750);
  const ScrollBox small{400, 0, 0, true};
  const ScrollBox large{800, 0, 0, true};
  // Offsets run from the visual top: 2600 - 400 - 970, then 2600 - 800 - 770.
  const std::optional<SnapPoint> upward = scrollSnapPointAt(centered, 1230, rows(true), small);
  REQUIRE(upward.has_value());
  CHECK(scrollSnapPointOffset(*upward, centered, 1230, rows(true), large) == 1030);
}
