#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <map>
#include <random>
#include <set>

#include "core/ListLayout.h"

using namespace flume;

namespace {

const ListLayout::TypeOf kOneType = [](int) { return 0; };

ListLayoutConfig wall(int lanes = 2) {
  ListLayoutConfig config;
  config.lanes = lanes;
  config.masonry = true;
  return config;
}

ListLayout measured(const std::vector<float>& lengths, const ListLayoutConfig& config = wall(), LaneSpans spans = {}) {
  ListLayout layout;
  layout.configure(config, std::move(spans));
  layout.reset(static_cast<int>(lengths.size()), kOneType);
  for (int i = 0; i < static_cast<int>(lengths.size()); i++) layout.setLength(i, lengths[i], -1);
  return layout;
}

}  // namespace

TEST_CASE("masonry: items keep their own length and go under the shortest column") {
  ListLayoutConfig config = wall();
  config.paddingStart = 10;
  config.paddingEnd = 20;
  config.paddingCrossStart = 4;
  config.paddingCrossEnd = 4;
  config.crossGap = 8;
  config.gridRowGap = 6;
  const ListLayout layout = measured({100, 40, 50, 30}, config);
  CHECK(layout.rectOf(0, 200, 500) == ItemRect{4, 10, 92, 100});
  CHECK(layout.rectOf(1, 200, 500) == ItemRect{104, 10, 92, 40});
  CHECK(layout.rectOf(2, 200, 500) == ItemRect{104, 56, 92, 50});
  CHECK(layout.rectOf(3, 200, 500) == ItemRect{104, 112, 92, 30});
  // The longest column ends at 142.
  CHECK(layout.contentLength(500) == 162);
  CHECK_FALSE(layout.separatorRect(0, 200));
}

TEST_CASE("masonry: the header, sticky rows and the footer take every column") {
  ListLayoutConfig config = wall();
  config.dataStart = 1;
  config.afterData = 1;
  const ListLayout layout = measured({30, 100, 40, 20, 60, 25}, config, {{0, 3, 5}});
  CHECK(layout.rectOf(1, 200, 500) == ItemRect{0, 30, 100, 100});
  CHECK(layout.rectOf(3, 200, 500) == ItemRect{0, 130, 200, 20});
  CHECK(layout.rectOf(4, 200, 500) == ItemRect{0, 150, 100, 60});
  CHECK(layout.rectOf(5, 200, 500) == ItemRect{0, 210, 200, 25});
  // The sticky row pins once its place is above the viewport.
  CHECK_FALSE(layout.pinned({3}, 100, 300));
  CHECK(layout.pinned({3}, 160, 300)->index == 3);
}

TEST_CASE("masonry: one column, or a horizontal list, is a plain list") {
  ListLayoutConfig config = wall(1);
  config.separator = 1;
  CHECK(measured({30, 40}, config).rectOf(1, 200, 500) == ItemRect{0, 31, 200, 40});
  config = wall(1);
  config.horizontal = true;
  CHECK(measured({30, 40}, config).rectOf(1, 200, 500) == ItemRect{30, 0, 40, 200});
}

TEST_CASE("masonry: known lengths place the items before any of them measured") {
  ListLayout layout;
  layout.configure(wall(), {});
  layout.setKnown({100, 40, 50, 30});
  layout.reset(4, kOneType);
  CHECK(layout.rectOf(2, 200, 500) == ItemRect{100, 40, 100, 50});
  CHECK(layout.rectOf(3, 200, 500) == ItemRect{100, 90, 100, 30});
  CHECK(layout.unmeasuredBefore(4).empty());
}

TEST_CASE("masonry: a moved item that was on screen keeps its column") {
  ListLayout layout = measured({100, 40, 50, 80});
  layout.place(0, 1);
  CHECK(layout.rectOf(1, 200, 500).x == 100);
  ListOps ops;
  ops.moved = {{1, 3}};
  layout.apply(ops, 4, kOneType, {});
  CHECK(layout.rectOf(3, 200, 500).x == 100);
}

TEST_CASE("masonry: a filter fills both columns again") {
  ListLayout layout = measured({100, 100, 100, 100, 100, 100, 100, 100, 100, 100});
  // All of them were on screen on the way down, and the first four are now.
  layout.place(0, 9);
  layout.place(0, 3);
  ListOps ops;
  ops.removed = {{9, 1}, {7, 1}, {5, 1}, {3, 1}, {1, 1}};
  layout.apply(ops, 5, kOneType, {});
  // The two that are still on screen stay in the first column.
  CHECK(layout.rectOf(1, 200, 400).x == 0);
  CHECK(layout.rectOf(2, 200, 400).x == 100);
  CHECK(layout.rectOf(3, 200, 400).x == 100);
  CHECK(layout.contentLength(100) == 300);
}

TEST_CASE("masonry: items that changed while it was off are placed as new ones") {
  ListLayout layout = measured({100, 40, 50, 80});
  layout.place(0, 3);
  ListLayoutConfig config = wall();
  config.masonry = false;
  layout.configure(config, {});
  ListOps ops;
  ops.removed = {{0, 1}};
  ops.inserted = {{3, 1}};
  layout.apply(ops, 4, kOneType, {});
  layout.configure(wall(), {});
  CHECK(layout.rectOf(0, 200, 500).x == 0);
  CHECK(layout.rectOf(1, 200, 500).x == 100);
}

TEST_CASE("masonry: a separator leaves no room under a pinned header") {
  ListLayoutConfig config = wall();
  config.separator = 8;
  const ListLayout layout = measured({30, 100, 100, 30, 100}, config, {{0, 3}});
  CHECK_FALSE(layout.separatorRect(1, 200));
  // The next header is at 130, so the pinned one of 30 has 5 to go before it is pushed.
  CHECK(layout.pinned({0, 3}, 95, 300)->start == 95);
}

TEST_CASE("masonry: an inverted header at the very edge is the pinned one") {
  ListLayoutConfig config = wall();
  config.inverted = true;
  const ListLayout layout = measured({100, 100, 30, 100, 100, 30}, config, {{2, 5}});
  // From the bottom: a pair to 100, a header to 130, a pair to 230, a header to 260.
  const double top = layout.rectOf(2, 200, 100).y;
  CHECK(layout.pinned({2, 5}, top, 100)->index == 2);
}

TEST_CASE("masonry: lengths that come at once move the anchor as one by one") {
  const auto open = [] {
    ListLayoutConfig config = wall();
    config.estimatedItemLength = 90;
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(8, kOneType);
    return layout;
  };
  const std::vector<std::pair<int, float>> lengths = {{0, 200}, {1, 40}, {2, 40}, {3, 120}, {4, 60}};
  ListLayout one = open();
  double moved = 0;
  for (const auto& [index, length] : lengths) moved += one.setLength(index, length, 6, 300).anchorMoved;
  ListLayout all = open();
  CHECK(all.setLengths(lengths, 6, 300).anchorMoved == doctest::Approx(moved));
  for (int i = 0; i < 8; i++) CHECK(all.rectOf(i, 200, 300) == one.rectOf(i, 200, 300));
}

TEST_CASE("masonry: an item keeps its column only once it has measured") {
  ListLayoutConfig config = wall();
  config.estimatedItemLength = 90;
  ListLayout layout;
  layout.configure(config, {});
  layout.reset(4, kOneType);
  // On screen at guesses, which are all the same, so the items go from left to right.
  layout.place(0, 3);
  CHECK(layout.rectOf(2, 200, 500).x == 0);
  const float lengths[] = {200, 40, 40, 40};
  for (int i = 0; i < 4; i++) layout.setLength(i, lengths[i], -1);
  for (int i = 1; i < 4; i++) CHECK(layout.rectOf(i, 200, 500).x == 100);
  layout.place(0, 3);
  layout.setLength(1, 300, -1);
  for (int i = 1; i < 4; i++) CHECK(layout.rectOf(i, 200, 500).x == 100);
}

TEST_CASE("masonry: items stay in their columns for a new length and for a new width") {
  ListLayout layout = measured({100, 40, 50, 30}, wall());
  layout.place(0, 3);
  layout.setLength(1, 90, -1);
  CHECK(layout.rectOf(2, 200, 500) == ItemRect{100, 90, 100, 50});
  CHECK(layout.rectOf(0, 200, 500) == ItemRect{0, 0, 100, 100});
  layout.invalidateLengths();
  for (int i = 0; i < 4; i++) layout.setLength(i, i == 1 ? 90 : 95, -1);
  // The shortest column would be the first one for the last two.
  for (int i = 1; i < 4; i++) CHECK(layout.rectOf(i, 260, 500).x == 130);
  CHECK(layout.rectOf(3, 260, 500).y == 185);
}

TEST_CASE("masonry: random changes keep shown items in their column, and searches find what is there") {
  std::mt19937 random(5);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  for (int round = 0; round < 30; round++) {
    ListLayoutConfig config = wall(2 + pick(3));
    config.inverted = pick(3) == 0;
    config.crossGap = 4;
    config.gridRowGap = 6;
    config.paddingStart = 12;
    config.estimatedItemLength = 90;
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(40, kOneType);
    // What each item is, to follow it through the changes, and the column it was shown in.
    std::vector<int> ids(40);
    for (int i = 0; i < 40; i++) ids[i] = i;
    int nextId = 40;
    std::map<int, double> shown;
    for (int step = 0; step < 25; step++) {
      const float viewport = 300;
      const double from = pick(static_cast<int>(layout.contentLength(viewport)) + 1);
      const std::vector<int> items = layout.itemsIn(from, from + viewport, viewport);
      std::vector<int> there;
      for (int i = 0; i < layout.count(); i++) {
        const ItemRect rect = layout.rectOf(i, 400, viewport);
        if (rect.y < from + viewport && rect.y + rect.height > from) there.push_back(i);
      }
      CHECK(items == there);
      if (!items.empty()) {
        // Every item between the first and the last keeps its column, as the platform holds frames for them.
        layout.place(items.front(), items.back());
        for (int i = items.front(); i <= items.back(); i++) {
          if (layout.measured(i)) shown[ids[i]] = layout.rectOf(i, 400, viewport).x;
        }
        const int anchor = layout.anchorAt(from, viewport);
        CHECK(anchor >= 0);
      }
      // An item off screen can go under another column once the data before it changes.
      const auto free = [&](int at) {
        for (int i = at; i < layout.count(); i++) {
          if (items.empty() || i < items.front() || i > items.back()) shown.erase(ids[i]);
        }
      };
      ListOps ops;
      switch (pick(5)) {
        case 0: {
          const int at = pick(layout.count() + 1);
          free(at);
          ops.inserted = {{at, 2}};
          ids.insert(ids.begin() + at, {nextId, nextId + 1});
          nextId += 2;
          layout.apply(ops, layout.count() + 2, kOneType, {});
          break;
        }
        case 1: {
          const int at = pick(layout.count());
          free(at);
          ops.removed = {{at, 1}};
          shown.erase(ids[at]);
          ids.erase(ids.begin() + at);
          layout.apply(ops, layout.count() - 1, kOneType, {});
          break;
        }
        case 2: {
          const int at = pick(layout.count());
          const int to = pick(layout.count());
          free(std::min(at, to));
          ops.moved = {{at, to}};
          const int id = ids[at];
          ids.erase(ids.begin() + at);
          ids.insert(ids.begin() + to, id);
          layout.apply(ops, layout.count(), kOneType, {});
          break;
        }
        default:
          layout.setLength(pick(layout.count()), static_cast<float>(30 + pick(200)), -1);
      }
      for (int i = 0; i < layout.count(); i++) {
        const auto was = shown.find(ids[i]);
        if (was != shown.end()) CHECK(layout.rectOf(i, 400, viewport).x == was->second);
      }
    }
  }
}

TEST_CASE("masonry: the strides of the items across a stretch add up to about its length") {
  const ListLayout layout = measured({100, 40, 50, 30, 80, 60}, wall(), {{}, {{4, 2}}});
  float sum = 0;
  for (int i = 0; i < 6; i++) sum += layout.rowStride(i);
  CHECK(sum == (100 + 40 + 50 + 30 + 60) / 2.f + 80);
  CHECK(layout.contentLength(300) == 260);
}

TEST_CASE("masonry: the anchor is an item whose edge is in view") {
  const ListLayout layout = measured({100, 40, 50, 30, 80, 70}, wall());
  // At 60, the second item of the right column starts at 40 and is cut. The next start in view is at 90.
  const int anchor = layout.anchorAt(60, 300);
  CHECK(layout.anchorEdgeOf(anchor, 300) == 90);
  const OffsetLanding landing = layout.landingAt(95, 300);
  CHECK(layout.contentStartOf(landing.index, 300) + landing.remainder == 95);
}

TEST_CASE("masonry: only what is in the first length counts as measured or not") {
  ListLayout layout;
  layout.configure(wall(), {});
  layout.reset(6, kOneType);
  layout.setLength(0, 400, -1);
  layout.setLength(1, 40, -1);
  // The third is under the second, at 40.
  CHECK_FALSE(layout.measuredWithin(100));
  for (int i = 2; i < 5; i++) layout.setLength(i, 100, -1);
  CHECK(layout.measuredWithin(300));
}

TEST_CASE("masonry: rows that measure above the screen move all of it by the same distance, which the change tells") {
  for (const bool inverted : {false, true}) {
    CAPTURE(inverted);
    constexpr float kView = 600;
    std::mt19937 random(3);
    const auto length = [&] { return 40.f + static_cast<float>(random() % 200); };
    ListLayoutConfig config = wall(3);
    config.inverted = inverted;
    config.gridRowGap = 8;
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(400, kOneType);
    for (int i = 0; i < 20; i++) layout.setLength(i, length(), -1);
    layout.show(0, 19);
    for (int i = 190; i < 240; i++) layout.setLength(i, length(), -1);
    // Row 205 is at the top, as after a jump.
    const auto topOf = [&](int index) { return static_cast<double>(layout.rectOf(index, 300, kView).y); };
    double offset = topOf(205);
    const auto seen = [&] { return layout.itemsIn(offset, offset + kView, kView); };
    const std::vector<int> there = seen();
    REQUIRE(there.size() > 6);
    layout.show(190, 240);
    for (int i = 189; i >= 20; i--) {
      layout.see(offset, offset + kView, kView);
      std::vector<double> before;
      for (int at : there) before.push_back(topOf(at));
      const LengthChange change = layout.setLength(i, length(), there.front(), kView);
      for (size_t k = 0; k < there.size(); k++) CHECK(topOf(there[k]) - before[k] == doctest::Approx(change.anchorMoved).epsilon(0.01));
      offset += change.anchorMoved;
    }
    CHECK(layout.ahead(205, 100).empty());
    CHECK(seen() == there);
  }
}

TEST_CASE("masonry: a row that the scroll reached before it measured moves as few rows as it can") {
  constexpr float kView = 600;
  for (unsigned seed = 1; seed <= 60; seed++) {
    CAPTURE(seed);
    // From the bottom up, as rows come in during a scroll up, or in any order.
    const bool upwards = seed % 2 == 0;
    std::mt19937 random(seed);
    const auto length = [&] { return 40.f + static_cast<float>(random() % 200); };
    ListLayoutConfig config = wall(3);
    config.gridRowGap = 8;
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(400, kOneType);
    for (int i = 0; i < 20; i++) layout.setLength(i, length(), -1);
    layout.show(0, 19);
    for (int i = 190; i < 240; i++) layout.setLength(i, length(), -1);
    const auto topOf = [&](int index) { return static_cast<double>(layout.rectOf(index, 300, kView).y); };
    layout.show(190, 240);
    // Half a screen past the rows that have their lengths.
    double offset = topOf(190) - kView / 2;
    for (int step = 0; step < 30; step++) {
      std::vector<int> guessed;
      for (int at : layout.itemsIn(offset - 100, offset + kView, kView)) {
        if (!layout.measured(at)) guessed.push_back(at);
      }
      if (guessed.empty()) break;
      const int next = upwards ? guessed.back() : guessed[random() % guessed.size()];
      std::vector<std::pair<int, double>> there;
      for (int at : layout.itemsIn(offset, offset + kView, kView)) {
        if (layout.measured(at)) there.emplace_back(at, topOf(at) - offset);
      }
      layout.see(offset, offset + kView, kView);
      const LengthChange change = layout.setLength(next, length(), layout.anchorFor(next, offset, kView), kView);
      offset += change.anchorMoved;
      size_t moved = 0;
      for (const auto& [at, y] : there) moved += std::fabs(topOf(at) - offset - y) > 0.5;
      CHECK(moved <= (upwards ? 0 : there.size() / 2));
    }
  }
}

TEST_CASE("masonry: at the top of the list a row that grows moves the ones after it, and the top stays") {
  ListLayoutConfig config = wall(3);
  config.dataStart = 1;
  ListLayout layout;
  layout.configure(config, {{0}});
  layout.reset(61, [](int index) { return index == 0 ? -1 : 0; });
  layout.setLength(0, 0, -1);
  for (int i = 1; i < 40; i++) layout.setLength(i, 60.f + static_cast<float>(i * 37 % 90), -1);
  layout.show(0, 39);
  layout.see(0, 600, 600);
  CHECK(layout.stays() == 0);
  // The header fills in once its row was told to measure again.
  layout.invalidateLengths(true);
  layout.see(0, 600, 600);
  const LengthChange change = layout.setLength(0, 120, layout.anchorFor(0, 0, 600), 600);
  CHECK(change.anchorMoved == 0);
  CHECK(layout.rectOf(1, 300, 600).y == 120);
}

TEST_CASE("masonry: rows that are drawn again at the same length change nothing") {
  std::mt19937 random(4);
  ListLayout layout;
  layout.configure(wall(3), {});
  layout.reset(300, kOneType);
  std::vector<float> lengths;
  for (int i = 0; i < 300; i++) lengths.push_back(40.f + static_cast<float>(random() % 200));
  for (int i = 0; i < 300; i++) layout.setLength(i, lengths[i], -1);
  const double offset = layout.rectOf(200, 300, 600).y;
  layout.show(195, 225);
  layout.see(offset, offset + 600, 600);
  std::vector<ItemRect> before;
  for (int i = 0; i < 300; i++) before.push_back(layout.rectOf(i, 300, 600));
  layout.invalidateLengths(false);
  for (int i = 299; i >= 0; i--) {
    layout.see(offset, offset + 600, 600);
    layout.setLength(i, lengths[i], layout.anchorFor(i, offset, 600), 600);
  }
  for (int i = 0; i < 300; i++) CHECK(layout.rectOf(i, 300, 600) == before[i]);
}

TEST_CASE("masonry: a fling with rows that come in any order moves only the ones over or under the row that came") {
  constexpr float kView = 800;
  int slides = 0;
  int frames = 0;
  for (unsigned seed = 1; seed <= 120; seed++) {
    CAPTURE(seed);
    // A few for each frame, or 40 at once in every third one, as React hands them over.
    const bool bursts = seed > 60;
    std::mt19937 random(seed);
    const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
    const int lanes = 2 + static_cast<int>(seed % 3);
    ListLayoutConfig config = wall(lanes);
    config.gridRowGap = 8;
    config.inverted = seed % 5 == 0;
    ListLayout layout;
    layout.configure(config, {});
    layout.reset(500, kOneType);
    std::vector<float> real;
    for (int i = 0; i < 500; i++) real.push_back(40.f + static_cast<float>(pick(200)));
    double offset = 0;
    const auto topOf = [&](int index) { return static_cast<double>(layout.rectOf(index, 400, kView).y); };
    const auto around = [&](double by) { return layout.itemsIn(offset - by, offset + kView + by, kView); };
    const auto clamp = [&] { offset = std::clamp(offset, 0.0, std::max(0.0, layout.contentLength(kView) - kView)); };
    const auto give = [&](int index) {
      offset += layout.setLength(index, real[index], layout.anchorFor(index, offset, kView), kView).anchorMoved;
    };
    const auto draw = [&](bool checks, int most) {
      const auto shown = around(0);
      std::vector<int> fresh;
      for (int at : around(kView)) {
        if (!layout.measured(at)) fresh.push_back(at);
      }
      for (int at : layout.ahead(*std::min_element(shown.begin(), shown.end()), 12)) fresh.push_back(at);
      std::shuffle(fresh.begin(), fresh.end(), random);
      // What the frame before showed with its length, against the next frame.
      std::vector<std::pair<int, double>> there;
      for (int at : shown) {
        if (layout.measured(at)) there.emplace_back(at, topOf(at) - offset);
      }
      std::set<double> changed;
      layout.see(offset, offset + kView, kView);
      for (int at : fresh) {
        if (most-- == 0) break;
        if (layout.measured(at)) continue;
        if (std::find(shown.begin(), shown.end(), at) != shown.end()) changed.insert(layout.rectOf(at, 400, kView).x);
        give(at);
      }
      if (checks && !there.empty()) {
        frames++;
        int moved = 0;
        bool other = false;
        for (const auto& [at, y] : there) {
          if (std::fabs(topOf(at) - offset - y) < 0.6) continue;
          moved++;
          other = other || !changed.contains(layout.rectOf(at, 400, kView).x);
        }
        if (other || moved * 2 > static_cast<int>(there.size())) slides++;
      }
      const auto bound = around(kView / 2);
      layout.place(*std::min_element(bound.begin(), bound.end()), *std::max_element(bound.begin(), bound.end()));
    };
    if (config.inverted) offset = layout.contentLength(kView) - kView;
    for (int i = 0; i < 4; i++) draw(false, 1000);
    for (int i = 0; i < 6; i++) {
      offset = topOf(250);
      clamp();
      draw(false, 1000);
    }
    for (int step = 0; step < 600; step++) {
      offset += config.inverted ? 260 : -260;
      clamp();
      draw(true, bursts ? (pick(3) == 0 ? 40 : 0) : lanes * 2 + pick(6));
      const auto shown = around(0);
      if (*std::min_element(shown.begin(), shown.end()) == 0) break;
    }
  }
  CAPTURE(frames);
  // One that is still empty between two that show has to move one of them.
  CHECK(slides <= frames / 500);
}
