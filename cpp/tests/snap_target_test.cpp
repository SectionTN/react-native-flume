#include "doctest.h"

#include <cmath>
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

// Rows of 390 in a viewport of 390, of which only the ones from first on have measured, as after an opening there.
ListLayout openedAt(int first, bool inverted = false) {
  ListLayoutConfig config;
  config.inverted = inverted;
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(20, [](int) { return 0; });
  for (int i = first; i < first + 5; i++) layout.setLength(i, 390, -1);
  return layout;
}

TEST_CASE("pages count the rows no one has measured at the mean of the others") {
  for (const bool inverted : {false, true}) {
    CAPTURE(inverted);
    const ListLayout layout = openedAt(3, inverted);
    const double fifth = layout.contentStartOf(5, 390);
    SnapConfig pages;
    pages.paging = true;
    CHECK(snapTarget(pages, {fifth + 20, fifth + 300, 1}, layout, 390)->offset == doctest::Approx(fifth + 390));
    CHECK(snapTarget(pages, {fifth - 20, fifth - 300, -1}, layout, 390)->offset == doctest::Approx(fifth - 390));
    CHECK(snapTarget(pages, {fifth + 20, fifth + 20, 0}, layout, 390)->offset == doctest::Approx(fifth));
    SnapConfig interval;
    interval.interval = 390;
    CHECK(snapTarget(interval, {fifth, fifth + 500, 1}, layout, 390)->offset == doctest::Approx(fifth + 780));
  }
}

TEST_CASE("the rows on the way to a snap count at the length they measure") {
  ListLayout layout;
  layout.configure({}, {});
  layout.reset(10, [](int) { return 0; });
  for (const int i : {0, 1, 6, 7}) layout.setLength(i, 260, -1);
  SnapConfig third;
  third.indices = {0, 3};
  third.align = SnapAlign::Start;
  const auto actual = [](int) { return 300.f; };
  const auto ahead = snapTarget(third, {0, 700, 1}, layout, 400, actual);
  CHECK(ahead->offset == doctest::Approx(260 + 260 + 300));
  CHECK(ahead->index == 3);
  // Back from row 6, rows 5, 4 and 3 are 300 long wherever the list thinks row 6 is.
  const double sixth = layout.contentStartOf(6, 400);
  CHECK(snapTarget(third, {sixth, sixth - 700, -1}, layout, 400, actual)->offset == doctest::Approx(sixth - 900));
}

TEST_CASE("a row longer than the viewport scrolls freely up to its ends") {
  ListLayout layout = tenRows();
  layout.setLength(1, 900, -1);  // from 260 to 1160, so it covers the viewport from 260 to 760
  SnapConfig rows;
  rows.paging = true;
  SnapConfig listed;
  listed.indices = {1, 2};
  for (const SnapAlign align : {SnapAlign::Start, SnapAlign::Center}) {
    rows.align = listed.align = align;
    CHECK_FALSE(snapTarget(rows, {270, 400, 1}, layout, kViewport).has_value());
    CHECK_FALSE(snapTarget(rows, {500, 500, 0}, layout, kViewport).has_value());
    CHECK_FALSE(snapTarget(rows, {700, 500, -1}, layout, kViewport).has_value());
    CHECK_FALSE(snapTarget(listed, {0, 500, 1}, layout, kViewport).has_value());
    CHECK(snapTarget(rows, {300, 2000, 1}, layout, kViewport)->offset == doctest::Approx(760));
    CHECK(snapTarget(rows, {700, 0, -1}, layout, kViewport)->offset == doctest::Approx(260));
  }
  rows.align = SnapAlign::Start;
  const auto end = snapTarget(rows, {850, 850, 0}, layout, kViewport);
  CHECK(end->offset == doctest::Approx(760));
  CHECK(snapOffsetOf(end->index, end->align, layout, kViewport) == doctest::Approx(760));
  CHECK(snapTarget(rows, {760, 900, 1}, layout, kViewport)->offset == doctest::Approx(1160));
  CHECK(snapTarget(rows, {1160, 900, -1}, layout, kViewport)->offset == doctest::Approx(760));
}

TEST_CASE("the way left to a row counts the rows between as the snap did") {
  for (const bool inverted : {false, true}) {
    CAPTURE(inverted);
    const ListLayout layout = openedAt(3, inverted);
    const double fifth = layout.contentStartOf(5, 390);
    CHECK(snapDistance(12, SnapAlign::Start, fifth + 40, layout, 390) == doctest::Approx(7 * 390 - 40));
    CHECK(snapDistance(1, SnapAlign::Start, fifth, layout, 390) == doctest::Approx(-4 * 390));
    CHECK(snapDistance(6, SnapAlign::End, fifth, layout, 390) == doctest::Approx(390));
  }
}

namespace {

// Where the list goes from an offset once its viewport, its rows and its props are the next ones.
std::optional<double> kept(const SnapConfig& before, double offset, const ListLayout& rows, float viewport,
                           const SnapConfig& after, const ListLayout& nextRows, float nextViewport) {
  const std::optional<SnapPoint> point = snapPointAt(before, offset, rows, viewport);
  return point ? snapPointOffset(*point, after, offset, nextRows, nextViewport) : std::nullopt;
}

SnapConfig cards(double interval, std::optional<SnapAlign> align) { return SnapConfig{.interval = interval, .align = align}; }

ListLayoutConfig padded(float length, float padding, float gap) {
  ListLayoutConfig config = rowsOf(length);
  config.paddingStart = config.paddingEnd = padding;
  config.mainGap = gap;
  return config;
}

}  // namespace

TEST_CASE("a card stays where its interval aligned it when the viewport changes") {
  const ListLayout rows = tenRows();
  // The fifth card centered: 4 * 260 - (400 - 260) / 2, then with a viewport of 800.
  CHECK(kept(cards(260, SnapAlign::Center), 970, rows, 400, cards(260, SnapAlign::Center), rows, 800) == 770);
  CHECK(kept(cards(260, SnapAlign::End), 900, rows, 400, cards(260, SnapAlign::End), rows, 800) == 500);
  CHECK(kept(cards(260, std::nullopt), 1040, rows, 400, cards(260, std::nullopt), rows, 800) == 1040);
  // A pixel off, as a list rests on a screen's grid.
  CHECK(kept(cards(260, SnapAlign::Center), 970.6, rows, 400, cards(260, SnapAlign::Center), rows, 800) == 770);
}

TEST_CASE("a card stays with the padding, the gap and the interval of the new width") {
  const ListLayout before = tenRows(padded(320, 40, 12));
  const ListLayout after = tenRows(padded(640, 80, 12));
  CHECK(kept(cards(332, SnapAlign::Start), 5 * 332, before, 400, cards(652, SnapAlign::Start), after, 800) == 5 * 652);
  CHECK(kept(cards(332, SnapAlign::Center), 5 * 332 - 34, before, 400, cards(652, SnapAlign::Center), after, 800) ==
        5 * 652 - 74);
}

TEST_CASE("the new interval keeps the card in view while its rows still have their old length") {
  const ListLayout rows = tenRows(padded(320, 40, 12));
  const std::optional<double> offset =
      kept(cards(332, SnapAlign::Start), 5 * 332, rows, 400, cards(652, SnapAlign::Start), rows, 800);
  CHECK(offset == 5 * 332);
}

TEST_CASE("a snapped row stays aligned at its new length") {
  const ListLayout before = tenRows(rowsOf(300));
  const ListLayout after = tenRows(rowsOf(600));
  const SnapConfig centered{.paging = true, .align = SnapAlign::Center};
  const SnapConfig listed{.indices = {0, 3, 6}, .align = SnapAlign::Center};
  CHECK(kept(centered, 850, before, 400, centered, after, 800) == 1700);
  CHECK(kept(listed, 850, before, 400, listed, after, 800) == 1700);
  // A row the list does not name keeps its place too.
  CHECK(kept(listed, 1150, before, 400, listed, after, 800) == 2350);
}

TEST_CASE("a page that is a row stays the page") {
  const SnapConfig pages{.paging = true};
  CHECK(kept(pages, 2000, tenRows(rowsOf(400)), 400, pages, tenRows(rowsOf(800)), 800) == 4000);
  // The rows still have the old length.
  CHECK(kept(pages, 2000, tenRows(rowsOf(400)), 400, pages, tenRows(rowsOf(400)), 800) == 2000);
}

TEST_CASE("an offset of the app stays on the card it places") {
  const ListLayout before = tenRows(padded(320, 40, 12));
  const ListLayout after = tenRows(padded(640, 80, 12));
  const SnapConfig starts{.offsets = {0, 332, 664, 996}};
  const SnapConfig nextStarts{.offsets = {0, 652, 1304, 1956}};
  CHECK(kept(starts, 664, before, 400, nextStarts, after, 800) == 1304);
  // The third card centered, with rows that touch.
  const SnapConfig centers{.offsets = {0, 250, 550}};
  const SnapConfig nextCenters{.offsets = {0, 500, 1100}};
  CHECK(kept(centers, 550, tenRows(rowsOf(300)), 400, nextCenters, tenRows(rowsOf(600)), 800) == 1100);
  // One that places no card follows the first row in view.
  CHECK(kept(SnapConfig{.offsets = {500}}, 500, before, 400, SnapConfig{.offsets = {500}}, after, 800) == 80 + 2 * 652 - 204);
}

TEST_CASE("the edges of the content stay edges") {
  const ListLayout before = tenRows(rowsOf(300));
  const ListLayout after = tenRows(rowsOf(600));
  const SnapConfig centered = cards(300, SnapAlign::Center);
  const SnapConfig wider = cards(600, SnapAlign::Center);
  CHECK(kept(centered, 0, before, 400, wider, after, 800) == 0);
  CHECK(kept(centered, 2600, before, 400, wider, after, 800) == 5200);
}

TEST_CASE("a list that rests between two points keeps the row it shows first where it is") {
  const ListLayout before = tenRows(padded(320, 40, 12));
  const ListLayout after = tenRows(padded(640, 80, 12));
  const SnapConfig narrow = cards(332, SnapAlign::Start);
  const SnapConfig wide = cards(652, SnapAlign::Start);
  // A jump puts the sixth card at the edge, without the padding the points leave.
  CHECK(kept(narrow, 40 + 5 * 332, before, 400, wide, after, 800) == 80 + 5 * 652);
  // The seventh starts in view, and the sixth is cut.
  CHECK(kept(narrow, 5 * 332 + 140, before, 400, wide, after, 800) == 6 * 652 + 80 - 232);
  // An offset lands on the screen's grid, and the point still counts from where the list was first.
  const std::optional<SnapPoint> point = snapPointAt(narrow, 40 + 5 * 332, before, 400);
  REQUIRE(point.has_value());
  CHECK(snapPointOffset(*point, narrow, 40 + 5 * 332 - 0.6, before, 400) == 40 + 5 * 332);
  CHECK_FALSE(snapPointAt(SnapConfig{}, 260, tenRows(), 400).has_value());
  CHECK_FALSE(snapPointAt(cards(260, SnapAlign::Start), 260, ListLayout(), 400).has_value());
  // A pull past the start, or a refresh that holds the list there.
  CHECK_FALSE(snapPointAt(cards(260, SnapAlign::Start), -60, tenRows(), 400).has_value());
}

TEST_CASE("a row longer than the viewport stays where it covers it, else at the edge it was near") {
  const SnapConfig centered{.paging = true, .align = SnapAlign::Center};
  const ListLayout tall = tenRows(rowsOf(600));
  // The second row covers 600 to 1200, and 800 shows its end.
  CHECK(kept(centered, 600, tall, 400, centered, tall, 500) == 600);
  CHECK(kept(centered, 800, tall, 400, centered, tall, 500) == 700);
  CHECK(kept(centered, 700, tall, 400, centered, tall, 300) == 700);
  CHECK(kept(centered, 780, tall, 400, centered, tall, 450) == 750);
  // One the viewport takes whole is aligned again.
  CHECK(kept(centered, 800, tall, 400, centered, tall, 700) == 550);
}

TEST_CASE("cards that a header puts in the middle stay there with the header of the new width") {
  ListLayoutConfig config;
  config.dataStart = 1;
  config.mainGap = 12;
  const auto carousel = [&](float header, float card) {
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(11, [](int index) { return index == 0 ? 1 : 0; });
    for (int i = 0; i < 11; i++) layout.setLength(i, i == 0 ? header : card, -1);
    return layout;
  };
  const SnapConfig narrow = cards(332, std::nullopt);
  const SnapConfig wide = cards(652, std::nullopt);
  CHECK(kept(narrow, 5 * 332, carousel(28, 320), 400, wide, carousel(68, 640), 800) == 5 * 652);
  CHECK(kept(narrow, 0, carousel(28, 320), 400, wide, carousel(68, 640), 800) == 0);
}

TEST_CASE("a card stays in place when other snap props take over") {
  const ListLayout rows = tenRows(rowsOf(300));
  const SnapConfig interval = cards(300, SnapAlign::Center);
  // The sixth card, centered at 1450 in both.
  CHECK(kept(interval, 1450, rows, 400, {.paging = true, .align = SnapAlign::Center}, rows, 400) == 1450);
  CHECK(kept(interval, 1450, rows, 400, {.indices = {0, 5}, .align = SnapAlign::End}, rows, 400) == 1400);
  CHECK(kept({.paging = true, .align = SnapAlign::Center}, 1450, rows, 400, interval, rows, 400) == 1450);
  CHECK(kept(interval, 1450, rows, 400, cards(300, SnapAlign::Start), rows, 400) == 1500);
}

TEST_CASE("a last card that grows moves the list to its own place, not to the new end") {
  const ListLayout before = tenRows(rowsOf(300));
  ListLayout after = before;
  after.setLength(9, 380, -1);
  const SnapConfig rows{.paging = true, .align = SnapAlign::Start};
  CHECK(kept(rows, 2600, before, 400, rows, after, 400) == 2680);
  after.setLength(9, 900, -1);
  CHECK(kept(rows, 2600, before, 400, rows, after, 400) == 2700);
  // One already longer than the viewport grows under it.
  ListLayout longer = after;
  longer.setLength(9, 1000, -1);
  CHECK(kept(rows, 3200, after, 400, rows, longer, 400) == 3200);
}

TEST_CASE("the edges count as points beside the offsets and the rows a list names") {
  const ListLayout before = tenRows(rowsOf(300));
  const ListLayout after = tenRows(rowsOf(600));
  const SnapConfig offsets{.offsets = {300, 600}};
  const SnapConfig nextOffsets{.offsets = {600, 1200}};
  CHECK(kept(offsets, 0, before, 400, nextOffsets, after, 800) == 0);
  CHECK(kept(offsets, 2600, before, 400, nextOffsets, after, 800) == 5200);
  const SnapConfig listed{.indices = {3, 6}};
  CHECK(kept(listed, 0, before, 400, listed, after, 800) == 0);
  CHECK(kept(listed, 2600, before, 400, listed, after, 800) == 5200);
}

TEST_CASE("cards laid out on whole pixels stay with the offsets and the intervals the app gives") {
  const auto pixels = [](float card, float gap, float padding) {
    return tenRows(padded(card, padding, gap));
  };
  // 322 and 740 points with a gap of 12 and paddings of 41 and 92, on a screen with 2.625 pixels per point.
  const ListLayout before = pixels(845, 32, 108);
  const ListLayout after = pixels(1943, 32, 242);
  const double narrow = 334 * 2.625;
  const double wide = 752 * 2.625;
  SnapConfig offsets, nextOffsets;
  for (int i = 0; i < 10; i++) {
    offsets.offsets.push_back(i * narrow);
    nextOffsets.offsets.push_back(i * wide);
  }
  CHECK(kept(offsets, std::round(6 * narrow), before, 1080, nextOffsets, after, 2424) == 6 * wide);
  CHECK(kept(cards(narrow, SnapAlign::Start), std::round(6 * narrow), before, 1080, cards(wide, SnapAlign::Start), after, 2424) == 6 * wide);
}

TEST_CASE("a list at the end of a long footer stays there with the new interval") {
  const auto withFooter = [](float card, float footer) {
    ListLayout layout;
    ListLayoutConfig config;
    config.afterData = 1;
    layout.configure(config, {});
    layout.reset(11, [](int index) { return index == 10 ? 1 : 0; });
    for (int i = 0; i < 11; i++) layout.setLength(i, i == 10 ? footer : card, -1);
    return layout;
  };
  const ListLayout before = withFooter(191, 320);
  const ListLayout after = withFooter(334, 560);
  CHECK(kept(cards(191, SnapAlign::End), 1910 + 320 - 403, before, 403, cards(334, SnapAlign::End), after, 706) == 3340 + 560 - 706);
}

TEST_CASE("an offset that two cards explain belongs to the alignment the app gives") {
  // The fifth card's start and the sixth one's end meet in a viewport as long as two cards.
  const ListLayout before = tenRows(rowsOf(200));
  const ListLayout after = tenRows(rowsOf(300));
  SnapConfig ends{.offsets = {800}, .align = SnapAlign::End};
  SnapConfig nextEnds{.offsets = {1000}, .align = SnapAlign::End};
  CHECK(kept(ends, 800, before, 400, nextEnds, after, 800) == 1000);
}

TEST_CASE("the rounding of the old cards does not grow with the new interval") {
  // Cards every 322.74 and then 631.96 points, on a screen with 3 pixels per point.
  ListLayoutConfig config = rowsOf(323);
  config.pixel = 1.f / 3;
  ListLayoutConfig next = rowsOf(632);
  next.pixel = 1.f / 3;
  const auto rows = [](const ListLayoutConfig& each) {
    ListLayout layout;
    layout.configure(each, {});
    layout.reset(29, [](int) { return 0; });
    return layout;
  };
  const SnapConfig narrow = cards(322.74, SnapAlign::Start);
  const SnapConfig wide = cards(631.96, SnapAlign::Start);
  CHECK(kept(narrow, 14 * 322.74, rows(config), 418, wide, rows(next), 832).value() == doctest::Approx(14 * 631.96));
}
