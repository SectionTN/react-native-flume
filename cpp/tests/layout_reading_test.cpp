#include "doctest.h"

#include "core/LockedLayout.h"

using namespace flume;

namespace {

const ListLayout::TypeOf kOneType = [](int) { return 0; };

// A header of 40, four rows and a footer of 20, in px at 2 to a point.
void fill(LockedLayout& layout, ListLayoutConfig config) {
  config.dataStart = 1;
  config.afterData = 1;
  layout->configure(config, {});
  layout->reset(6, kOneType);
  const float lengths[] = {40, 100, 200, 60, 80, 20};
  for (int i = 0; i < 6; i++) layout->setLength(i, lengths[i], -1);
}

std::optional<LayoutReading> readLayout(LockedLayout& layout) {
  const auto shown = layout.access().shown();
  return shown ? std::optional(shown->reading) : std::nullopt;
}

std::optional<ItemRect> readRow(LockedLayout& layout, int index) {
  const auto row = layout.access().row(index);
  return row ? row->rect : std::nullopt;
}

}  // namespace

TEST_CASE("nothing is told before the first layout") {
  LockedLayout layout;
  fill(layout, {});
  CHECK_FALSE(readLayout(layout));
  CHECK_FALSE(layout.access().row(0));
}

TEST_CASE("the numbers are in points, and rows count from the first one") {
  LockedLayout layout;
  ListLayoutConfig config;
  config.paddingStart = 10;
  fill(layout, config);
  layout.access().show({160, 200, 400, 2});
  const auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->offset == 80);
  CHECK(reading->length == 100);
  CHECK(reading->cross == 200);
  CHECK(reading->content == 255);
  CHECK(reading->fromStart == 80);
  CHECK(reading->fromEnd == 75);
  CHECK(reading->firstItem == 25);
  CHECK(reading->items == 220);
  // Row 0 ends at 150, before the viewport of 160 to 360.
  CHECK(reading->first == 1);
  CHECK(reading->last == 2);
  CHECK(readRow(layout, 0) == ItemRect{0, 0, 200, 50});
  CHECK(readRow(layout, 2) == ItemRect{0, 150, 200, 30});
  // Neither the footer nor a row before the first.
  CHECK_FALSE(readRow(layout, 4));
  CHECK_FALSE(readRow(layout, -1));
}

TEST_CASE("an inverted list counts from its first row at the bottom") {
  LockedLayout layout;
  ListLayoutConfig config;
  config.inverted = true;
  fill(layout, config);
  // 500 long, resting at its start, which is its bottom.
  layout.access().show({300, 200, 400, 1});
  const auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->offset == 0);
  CHECK(reading->firstItem == 40);
  CHECK(reading->items == 440);
  CHECK(reading->first == 0);
  CHECK(reading->last == 1);
  CHECK(readRow(layout, 1) == ItemRect{0, 100, 400, 200});
}

TEST_CASE("room for the keyboard is no content, upright and inverted") {
  for (const bool inverted : {false, true}) {
    CAPTURE(inverted);
    ListLayoutConfig config;
    config.inverted = inverted;
    config.paddingEnd = 10 + 300;
    config.keyboardRoom = 300;
    LockedLayout layout;
    layout->configure(config, {});
    layout->reset(2, kOneType);
    layout->setLength(0, 100, -1);
    layout->setLength(1, 400, -1);
    // 810 long with the room. The last row ends at the edge of the list, 300 before the end.
    layout.access().show({inverted ? 300.0 : 310.0, 200, 400, 1});
    const auto reading = readLayout(layout);
    REQUIRE(reading);
    CHECK(reading->content == 510);
    CHECK(reading->items == 500);
    CHECK(reading->fromEnd == 0);
    CHECK(reading->firstItem == (inverted ? 310 : 0));
  }
}

TEST_CASE("only the header and the footer in view is no row in view") {
  LockedLayout layout;
  layout->configure({.dataStart = 1, .afterData = 1}, {});
  layout->reset(2, kOneType);
  layout.access().show({0, 200, 400, 1});
  const auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->items == 0);
  CHECK(reading->firstItem == layout->rectOf(1, 400, 200).y);
  CHECK(reading->first == -1);
  CHECK(reading->last == -1);
}

TEST_CASE("the offset and the length count the insets as onScroll does, and the rows in view do not") {
  LockedLayout layout;
  ListLayoutConfig config;
  fill(layout, config);
  // At rest at the top, under a bar of 50 and above one of 30.
  LayoutWindow window{0, 200, 400, 1, 50, 30};
  layout.access().show(window);
  auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->offset == -50);
  CHECK(reading->length == 280);
  CHECK(reading->fromStart == 0);
  CHECK(reading->fromEnd == 300);
  CHECK(reading->last == 1);

  config.inverted = true;
  fill(layout, config);
  window.start = 300;
  layout.access().show(window);
  reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->offset == -30);
  CHECK(reading->fromStart == 0);
  CHECK(reading->fromEnd == 300);
}

TEST_CASE("an empty component is not a row, and a header alone still says where rows would start") {
  LockedLayout layout;
  layout->configure({.dataStart = 1, .afterData = 1, .emptyIndex = 1}, {});
  layout->reset(3, kOneType);
  layout->setLength(0, 40, -1);
  layout.access().show({0, 200, 400, 1});
  auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->firstItem == 40);
  CHECK(reading->items == 0);
  CHECK(reading->first == -1);
  CHECK_FALSE(readRow(layout, 0));

  layout->configure({.dataStart = 1}, {});
  layout->reset(1, kOneType);
  layout->setLength(0, 40, -1);
  layout.access().show({0, 200, 400, 1});
  reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->firstItem == 40);
  CHECK(reading->items == 0);
}

TEST_CASE("the rows' length leaves out the space around short content") {
  LockedLayout layout;
  ListLayoutConfig config;
  config.justify = ListLayoutConfig::Justify::Center;
  config.paddingEnd = 20;
  layout->configure(config, {});
  layout->reset(2, kOneType);
  layout->setLength(0, 40, -1);
  layout->setLength(1, 60, -1);
  layout.access().show({0, 520, 400, 1});
  const auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->firstItem == 200);
  CHECK(reading->items == 100);
}

TEST_CASE("a row is in view by its own frame, without the gap after it") {
  LockedLayout layout;
  ListLayoutConfig config;
  config.mainGap = 20;
  fill(layout, config);
  // The first row ends at 160 and its gap at 180.
  layout.access().show({165, 200, 400, 1});
  CHECK(readLayout(layout)->first == 1);
  layout.access().show({159, 200, 400, 1});
  CHECK(readLayout(layout)->first == 0);
  // The second row starts at 180.
  layout.access().show({0, 180, 400, 1});
  CHECK(readLayout(layout)->last == 0);
}

TEST_CASE("across the scroll axis, rows count inside the padding") {
  LockedLayout layout;
  ListLayoutConfig config;
  config.lanes = 2;
  config.paddingCrossStart = 30;
  config.paddingCrossEnd = 10;
  layout->configure(config, {});
  layout->reset(4, kOneType);
  layout.access().show({0, 200, 240, 1});
  CHECK(readLayout(layout)->itemsCross == 200);
  CHECK(readRow(layout, 0)->x == 0);
  CHECK(readRow(layout, 1)->x == 100);
}

TEST_CASE("what the list shows stays about the old data until it shows the new one") {
  LockedLayout layout;
  fill(layout, {});
  layout.access().holds(1);
  layout.access().show({40, 200, 400, 1});
  CHECK(layout.access().shown()->data == 1);

  // Two rows come above. The rows answer for the new data, the window still for the old one.
  ListOps ops;
  ops.inserted = {{1, 2}};
  layout->apply(ops, 8, kOneType, {});
  layout.access().holds(2);
  CHECK(layout.access().shown()->data == 1);
  CHECK(readLayout(layout)->first == 0);
  CHECK(layout.access().row(0)->data == 2);
  CHECK(layout.versions() == std::array<uint64_t, 2>{2, 1});
  layout.access().show({140, 200, 400, 1});
  CHECK(layout.access().shown()->data == 2);

  // New data that moves no row is what the list shows already.
  layout.access().keeps(3);
  CHECK(layout.access().shown()->data == 3);
  CHECK(layout.access().row(0)->data == 3);

  // But not while the list still has to show the data before it.
  layout.access().holds(4);
  layout.access().keeps(5);
  CHECK(layout.access().shown()->data == 3);
}

TEST_CASE("a view that lost its size keeps the last answer") {
  LockedLayout layout;
  fill(layout, {});
  layout.access().show({40, 200, 400, 1});
  layout.access().show({0, 0, 400, 1});
  CHECK(readLayout(layout)->offset == 40);
}

TEST_CASE("a fraction of a point does not put a row in view") {
  LockedLayout layout;
  layout->configure({}, {});
  layout->reset(4, kOneType);
  for (int i = 0; i < 4; i++) layout->setLength(i, 100, -1);
  layout.access().show({99.5, 200, 400, 1});
  CHECK(readLayout(layout)->first == 1);
  layout.access().show({99, 200, 400, 1});
  CHECK(readLayout(layout)->first == 0);
  CHECK(layout.versions() == std::array<uint64_t, 2>{0, 0});
}

TEST_CASE("a view of whole px tells its rows and its end itself") {
  LockedLayout layout;
  layout->configure({}, {});
  layout->reset(10, kOneType);
  for (int i = 0; i < 10; i++) layout->setLength(i, 100.4f, -1);
  LayoutWindow window;
  window.start = 502;
  window.length = 500;
  window.cross = 400;
  window.ahead = 2;
  window.left = 0;
  window.rows = {5, 9};
  layout.access().show(window);
  const auto reading = readLayout(layout);
  REQUIRE(reading);
  CHECK(reading->offset == 504);
  CHECK(reading->fromEnd == 0);
  CHECK(reading->first == 5);
  CHECK(reading->last == 9);
}
