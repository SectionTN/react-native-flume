#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <map>
#include <random>
#include <set>

#include "core/ListLayout.h"
#include "core/Masonry.h"

using namespace flume;

namespace {

constexpr float kView = 800;

// A masonry list as the platforms drive it: what shows is told after each frame, and the list holds a row that stays.
struct Screen {
  ListLayout layout;
  std::vector<float> real;
  std::vector<int> headers;
  int lanes;
  double offset = 0;

  Screen(int lanes, std::vector<float> lengths, std::vector<int> headers = {}) : real(std::move(lengths)), headers(std::move(headers)), lanes(lanes) {
    ListLayoutConfig config;
    config.lanes = lanes;
    config.masonry = true;
    config.gridRowGap = 8;
    layout.configure(config, spans());
    layout.reset(static_cast<int>(real.size()), [](int) { return 0; });
  }
  LaneSpans spans() const { return LaneSpans{headers}; }
  double topOf(int index) const { return layout.rectOf(index, 400, kView).y; }
  std::vector<int> seen() const { return layout.itemsIn(offset, offset + kView, kView); }
  std::vector<int> around() const { return layout.itemsIn(offset - kView, offset + 2 * kView, kView); }
  void clamp() { offset = std::clamp(offset, 0.0, std::max(0.0, layout.contentLength(kView) - kView)); }
  void give(int index) { offset += layout.setLength(index, real[index], layout.anchorFor(index, offset, kView), kView).anchorMoved; }
  void frame() {
    for (int round = 0; round < 6; round++) {
      clamp();
      bool any = false;
      for (int at : around()) {
        if (layout.measured(at)) continue;
        give(at);
        any = true;
      }
      for (int at : layout.ahead(seen().front(), 12)) give(at);
      if (!any) break;
    }
    clamp();
    const auto bound = around();
    layout.place(*std::min_element(bound.begin(), bound.end()), *std::max_element(bound.begin(), bound.end()));
    layout.see(offset, offset + kView, kView);
  }
  void jumpTo(int index) {
    for (int k = 0; k < 5; k++) {
      offset = topOf(index);
      frame();
    }
  }
  void climb(int steps) {
    for (int k = 0; k < steps; k++) {
      offset -= 200;
      frame();
    }
  }
  // How far the rows in view moved against each other in a change. Their new indices come from the change.
  double apart(const std::function<void()>& change, const std::function<int(int)>& next) {
    std::vector<std::pair<int, double>> there;
    for (int at : seen()) {
      if (next(at) >= 0) there.emplace_back(next(at), topOf(at));
    }
    change();
    double least = 1e9;
    double most = -1e9;
    for (const auto& [at, y] : there) {
      least = std::min(least, topOf(at) - y);
      most = std::max(most, topOf(at) - y);
    }
    return most - least;
  }
  void apply(const ListOps& ops) { layout.apply(ops, static_cast<int>(real.size()), [](int) { return 0; }, spans()); }
};

std::vector<float> heights(int count, unsigned seed) {
  std::mt19937 random(seed);
  std::vector<float> out;
  for (int i = 0; i < count; i++) out.push_back(40.f + static_cast<float>(random() % 200));
  return out;
}

const std::function<int(int)> kSame = [](int index) { return index; };

}  // namespace

TEST_CASE("masonry screen: rows that measure on the first screen go under the shortest column") {
  std::vector<float> lengths;
  for (int i = 0; i < 10; i++) lengths.push_back(i % 2 == 0 ? 300.f : 100.f);
  Screen screen(2, lengths);
  // The first frame shows them at their estimate, as React has drawn none yet.
  screen.layout.place(0, 9);
  screen.layout.see(0, kView, kView);
  for (int i = 0; i < 10; i++) screen.give(i);
  double ends[2] = {0, 0};
  for (int i = 0; i < 10; i++) {
    const ItemRect rect = screen.layout.rectOf(i, 400, kView);
    ends[rect.x > 100] = rect.y + rect.height;
  }
  CHECK(std::fabs(ends[0] - ends[1]) <= 300);
}

TEST_CASE("masonry screen: rows that come in at the bottom go under the shortest column too") {
  Screen screen(3, heights(400, 5));
  screen.jumpTo(0);
  for (int k = 0; k < 40; k++) {
    // The next rows show at their estimate for a frame.
    screen.offset += 500;
    screen.clamp();
    screen.layout.see(screen.offset, screen.offset + kView, kView);
    screen.frame();
  }
  double ends[3] = {0, 0, 0};
  for (int at : screen.seen()) {
    const ItemRect rect = screen.layout.rectOf(at, 400, kView);
    double& end = ends[static_cast<int>(rect.x / 130)];
    end = std::max(end, rect.y + rect.height);
  }
  CHECK(*std::max_element(ends, ends + 3) - *std::min_element(ends, ends + 3) <= 260);
}

TEST_CASE("masonry screen: a change in an earlier section moves no column on the screen") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    std::vector<float> lengths = heights(400, seed);
    std::vector<int> headers;
    for (int at = 0; at < 400; at += 70) {
      headers.push_back(at);
      lengths[at] = 48;
    }
    Screen screen(3, lengths, headers);
    screen.jumpTo(0);
    screen.jumpTo(260);
    screen.climb(6);
    const double apart = screen.apart(
        [&] {
          screen.real.insert(screen.real.begin() + 5, 90.f);
          for (int& at : screen.headers) at += at >= 5;
          ListOps ops;
          ops.inserted = {{5, 1}};
          screen.apply(ops);
          screen.give(5);
        },
        [](int index) { return index + 1; });
    CHECK(apart < 0.5);
  }
}

TEST_CASE("masonry screen: a row right above the screen grows, comes or goes without moving a column on it") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    for (int what = 0; what < 3; what++) {
      CAPTURE(seed);
      CAPTURE(what);
      Screen screen(2 + static_cast<int>(seed % 3), heights(400, seed));
      screen.jumpTo(0);
      while (screen.seen().front() < 200) {
        screen.offset += 400;
        screen.frame();
      }
      const auto there = screen.seen();
      const int first = *std::min_element(there.begin(), there.end());
      const auto change = [&] {
        ListOps ops;
        if (what == 0) {
          screen.real[first - 1] += 100;
          screen.give(first - 1);
        } else if (what == 1) {
          screen.real.insert(screen.real.begin() + first, 130.f);
          ops.inserted = {{first, 1}};
          screen.apply(ops);
          screen.give(first);
        } else {
          screen.real.erase(screen.real.begin() + first - 1);
          ops.removed = {{first - 1, 1}};
          screen.apply(ops);
        }
      };
      CHECK(screen.apart(change, [&](int index) { return index + (what == 1) - (what == 2); }) < 0.5);
    }
  }
}

TEST_CASE("masonry screen: a row that moves from below the screen to the top moves no column on it") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    Screen screen(3, heights(400, seed));
    screen.jumpTo(0);
    screen.jumpTo(300);
    screen.climb(8);
    const int last = screen.seen().back();
    const double apart = screen.apart(
        [&] {
          const float moved = screen.real[last + 20];
          screen.real.erase(screen.real.begin() + last + 20);
          screen.real.insert(screen.real.begin(), moved);
          ListOps ops;
          ops.moved = {{last + 20, 0}};
          screen.apply(ops);
        },
        [](int index) { return index + 1; });
    CHECK(apart < 0.5);
    // A row above the screen goes to another place above it, over the place where the wall is split.
    const double reordered = screen.apart(
        [&] {
          const float moved = screen.real[10];
          screen.real.erase(screen.real.begin() + 10);
          screen.real.insert(screen.real.begin() + 200, moved);
          ListOps ops;
          ops.moved = {{10, 200}};
          screen.apply(ops);
        },
        kSame);
    CHECK(reordered < 0.5);
  }
}

TEST_CASE("masonry screen: a row above the screen that comes after a tall one in view moves nothing on it") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    std::vector<float> lengths = heights(400, seed);
    lengths[240] = 1500;
    Screen screen(2, lengths);
    screen.jumpTo(0);
    while (screen.topOf(240) > screen.offset - 700) {
      screen.offset += 100;
      screen.frame();
    }
    int over = -1;
    for (int i = 241; i < 300; i++) {
      if (screen.topOf(i) + screen.real[i] < screen.offset) over = i;
    }
    if (over < 0) continue;
    CHECK(screen.apart(
              [&] {
                screen.real[over] += 150;
                screen.give(over);
              },
              kSame) < 0.5);
  }
}

TEST_CASE("masonry screen: a new estimate for rows of another width is no length of theirs") {
  Screen screen(3, heights(400, 2));
  screen.jumpTo(0);
  screen.jumpTo(60);
  screen.layout.invalidateLengths(true);
  ListLayoutConfig config;
  config.lanes = 3;
  config.masonry = true;
  config.gridRowGap = 8;
  config.estimatedItemLength = 120;
  screen.layout.configure(config, screen.spans());
  CHECK(screen.layout.ahead(60, 1000).size() == 60);
}

TEST_CASE("masonry screen: any changes above it move no column on it") {
  for (unsigned seed = 1; seed <= 150; seed++) {
    std::mt19937 random(seed * 97);
    const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
    std::vector<float> lengths = heights(500, seed);
    for (int k = 0; k < 6; k++) lengths[pick(500)] = 900.f + static_cast<float>(pick(900));
    std::vector<int> headers;
    if (seed % 3 == 0) {
      for (int at = 0; at < 500; at += 60 + pick(60)) headers.push_back(at);
      for (int at : headers) lengths[at] = 48;
    }
    Screen screen(2 + pick(3), lengths, headers);
    screen.jumpTo(0);
    screen.jumpTo(200 + pick(200));
    screen.climb(pick(12));
    for (int step = 0; step < 12; step++) {
      const auto there = screen.seen();
      const int first = *std::min_element(there.begin(), there.end());
      // The rows between a header and the screen are the only ones that can make up for a change among them.
      int under = 0;
      for (int at : screen.headers) under = at <= first ? std::max(under, at) : under;
      const int past = first - under < 30 * screen.lanes ? under : first;
      if (past < 30 * screen.lanes) break;
      const int what = pick(4);
      const int from = 1 + pick(past - 2);
      const int to = 1 + pick(past - 2);
      const bool headed = std::count(screen.headers.begin(), screen.headers.end(), from) > 0;
      if (what != 0 && headed) continue;
      CAPTURE(seed);
      CAPTURE(step);
      CAPTURE(what);
      CAPTURE(from);
      CAPTURE(to);
      CAPTURE(first);
      ListOps ops;
      const double apart = screen.apart(
          [&] {
            if (what == 0) {
              screen.real[from] = 40.f + static_cast<float>(pick(400));
              if (screen.layout.measured(from)) screen.give(from);
              return;
            }
            const float length = what == 1 ? 40.f + static_cast<float>(pick(300)) : screen.real[from];
            if (what != 1) {
              screen.real.erase(screen.real.begin() + from);
              for (int& at : screen.headers) at -= at > from;
            }
            const int place = what == 1 ? from : to;
            if (what != 2) {
              screen.real.insert(screen.real.begin() + place, length);
              for (int& at : screen.headers) at += at >= place;
            }
            if (what == 1) ops.inserted = {{from, 1}};
            if (what == 2) ops.removed = {{from, 1}};
            if (what == 3) ops.moved = {{from, to}};
            screen.apply(ops);
          },
          [&](int index) { return index + (what == 1) - (what == 2); });
      CHECK(apart < 0.5);
      screen.frame();
    }
  }
}

TEST_CASE("masonry screen: a row in view stays in its column while others draw late and in any order") {
  for (unsigned seed = 1; seed <= 150; seed++) {
    std::mt19937 random(seed * 31);
    const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
    std::vector<float> lengths = heights(500, seed);
    std::vector<int> headers;
    if (seed % 2 == 0) {
      for (int at = 0; at < 500; at += 4 + pick(50)) headers.push_back(at);
      for (int at : headers) lengths[at] = 48;
    }
    Screen screen(2 + pick(3), lengths, headers);
    screen.jumpTo(0);
    screen.jumpTo(250 + pick(100));
    for (int step = 0; step < 150 && screen.offset > 0; step++) {
      std::vector<std::pair<int, float>> there;
      for (int at : screen.seen()) {
        if (screen.layout.measured(at)) there.emplace_back(at, screen.layout.rectOf(at, 400, kView).x);
      }
      std::vector<int> missing;
      for (int at : screen.around()) {
        if (!screen.layout.measured(at)) missing.push_back(at);
      }
      for (int at : screen.layout.ahead(screen.seen().front(), 12)) missing.push_back(at);
      std::shuffle(missing.begin(), missing.end(), random);
      for (int k = 0; k < static_cast<int>(missing.size()) && k < pick(3); k++) screen.give(missing[k]);
      CAPTURE(seed);
      CAPTURE(step);
      for (const auto& [at, x] : there) {
        CAPTURE(at);
        CHECK(screen.layout.rectOf(at, 400, kView).x == doctest::Approx(x));
      }
      const auto bound = screen.around();
      screen.layout.place(*std::min_element(bound.begin(), bound.end()), *std::max_element(bound.begin(), bound.end()));
      screen.offset -= 60 + pick(200);
      screen.clamp();
      screen.layout.see(screen.offset, screen.offset + kView, kView);
    }
  }
}

TEST_CASE("masonry screen: the first rows of the list and of each section start the columns in order") {
  for (unsigned seed = 1; seed <= 60; seed++) {
    CAPTURE(seed);
    std::vector<float> lengths = heights(300, seed);
    std::vector<int> headers;
    for (int at = 30 + static_cast<int>(seed % 20); seed % 2 == 0 && at < 300; at += 45) headers.push_back(at);
    for (int at : headers) lengths[at] = 48;
    Screen screen(2 + static_cast<int>(seed % 3), lengths, headers);
    screen.jumpTo(seed % 4 == 1 ? 40 : 200);
    while (screen.offset > 0) screen.climb(1);
    std::vector<int> starts{0};
    for (int at : headers) {
      if (at < 200) starts.push_back(at + 1);
    }
    for (int start : starts) {
      for (int lane = 0; lane < screen.lanes; lane++) {
        CAPTURE(start + lane);
        CHECK(screen.topOf(start + lane) == doctest::Approx(screen.topOf(start)));
        CHECK(screen.layout.rectOf(start + lane, 400, kView).x == doctest::Approx(400.0 / screen.lanes * lane));
      }
    }
  }
}

namespace {

// Two or more columns, with a tall row that reaches into the screen while the rows after it are still over it.
Screen besideTall(int lanes, int& over, unsigned seed = 3) {
  std::vector<float> lengths = heights(400, seed);
  lengths[240] = 1500;
  Screen screen(lanes, lengths);
  screen.jumpTo(0);
  while (screen.topOf(240) > screen.offset - 700) {
    screen.offset += 100;
    screen.frame();
  }
  over = -1;
  for (int i = 241; i < 300; i++) {
    if (screen.topOf(i) + screen.real[i] < screen.offset) over = i;
  }
  return screen;
}

}  // namespace

TEST_CASE("masonry screen: many rows that come in beside a tall one go to all the other columns") {
  int over = 0;
  Screen screen = besideTall(3, over);
  REQUIRE(over > 240);
  const float tall = screen.layout.rectOf(240, 400, kView).x;
  const double apart = screen.apart(
      [&] {
        screen.real.insert(screen.real.begin() + over, 20, 150.f);
        ListOps ops;
        ops.inserted = {{over, 20}};
        screen.apply(ops);
        for (int i = over; i < over + 20; i++) screen.give(i);
      },
      [&](int index) { return index >= over ? index + 20 : index; });
  CHECK(apart < 0.5);
  int count[3] = {0, 0, 0};
  for (int i = over; i < over + 20; i++) count[std::lround(screen.layout.rectOf(i, 400, kView).x / (400.0 / 3))]++;
  const int beside = static_cast<int>(std::lround(tall / (400.0 / 3)));
  CHECK(count[beside] == 0);
  CHECK(count[(beside + 1) % 3] >= 7);
  CHECK(count[(beside + 2) % 3] >= 7);
}

TEST_CASE("masonry screen: a tall row in view and one above the screen that grow at once move one column only") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    int over = 0;
    Screen screen = besideTall(2, over, seed);
    if (over < 0) continue;
    const float tall = screen.layout.rectOf(240, 400, kView).x;
    std::vector<std::pair<int, double>> beside;
    for (int at : screen.seen()) {
      if (screen.layout.rectOf(at, 400, kView).x != tall) beside.emplace_back(at, screen.topOf(at) - screen.topOf(240));
    }
    screen.layout.setLengths(std::vector<std::pair<int, float>>{{240, 1600.f}, {over, screen.real[over] + 130}}, 240, kView);
    for (const auto& [at, y] : beside) CHECK(screen.topOf(at) - screen.topOf(240) == doctest::Approx(y));
  }
}

TEST_CASE("masonry screen: late rows that get their lengths together move no drawn row to another height than one by one") {
  const std::vector<float> lengths{400, 100, 120, 130, 90, 110, 100, 100, 100, 100};
  const auto run = [&](bool together) {
    Screen screen(2, lengths);
    ListLayoutConfig config;
    config.lanes = 2;
    config.masonry = true;
    config.gridRowGap = 8;
    config.estimatedItemLength = 150;
    screen.layout.configure(config, screen.spans());
    screen.layout.reset(10, [](int) { return 0; });
    screen.layout.place(0, 9);
    for (int at : {4, 5}) screen.give(at);
    screen.layout.place(0, 9);
    screen.layout.see(0, kView, kView);
    if (together) {
      screen.layout.setLengths(std::vector<std::pair<int, float>>{{0, 400.f}, {1, 100.f}, {2, 120.f}, {3, 130.f}}, 0, kView);
    } else {
      for (int at : {0, 1, 2, 3}) screen.give(at);
    }
    std::vector<double> places;
    for (int at = 0; at < 6; at++) {
      places.push_back(screen.layout.rectOf(at, 400, kView).x);
      places.push_back(screen.topOf(at));
    }
    return places;
  };
  CHECK(run(true) == run(false));
}

TEST_CASE("masonry screen: late rows in view keep their column when others come in above the screen") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    Screen screen(3, heights(400, seed));
    screen.jumpTo(0);
    screen.offset = screen.topOf(200);
    const std::vector<int> there = screen.seen();
    for (size_t k = 0; k < there.size(); k++) {
      if (k % 4 != 1) screen.give(there[k]);
    }
    screen.layout.place(there.front(), there.back());
    screen.layout.see(screen.offset, screen.offset + kView, kView);
    std::vector<std::pair<int, float>> lanes;
    for (int at : screen.seen()) {
      if (at + 1 < there.back()) lanes.emplace_back(at, screen.layout.rectOf(at, 400, kView).x);
    }
    screen.real.insert(screen.real.begin(), 50, 90.f);
    ListOps ops;
    ops.inserted = {{0, 50}};
    screen.apply(ops);
    std::vector<std::pair<int, float>> late;
    for (const auto& [at, x] : lanes) {
      if (!screen.layout.measured(at + 50)) late.emplace_back(at + 50, screen.real[at + 50]);
    }
    screen.layout.setLengths(late, there.front() + 50, kView);
    for (const auto& [at, x] : lanes) {
      CAPTURE(at);
      CHECK(screen.layout.rectOf(at + 50, 400, kView).x == doctest::Approx(x));
    }
  }
}

TEST_CASE("masonry screen: a far row that moves into view goes under the shortest column") {
  std::vector<float> lengths = heights(600, 4);
  Screen screen(3, lengths);
  screen.jumpTo(0);
  while (screen.seen().front() < 100) {
    screen.offset += 300;
    screen.frame();
  }
  const int to = screen.seen()[screen.seen().size() / 2];
  for (int from = 500; from < 506; from++) {
    Screen other = screen;
    ListOps ops;
    ops.moved = {{from, to}};
    other.apply(ops);
    double ends[3] = {0, 0, 0};
    for (int i = 0; i < to; i++) ends[std::lround(other.layout.rectOf(i, 400, kView).x / (400.0 / 3))] = other.topOf(i) + other.layout.rectOf(i, 400, kView).height;
    CHECK(other.topOf(to) - *std::min_element(ends, ends + 3) < 9);
  }
}

TEST_CASE("masonry screen: a header above the screen that measures last moves no column on it") {
  for (unsigned seed = 1; seed <= 40; seed++) {
    // Two or three rows cannot make up for the difference, so a column moves once then.
    for (int rows : {30, 40, 90}) {
      CAPTURE(seed);
      CAPTURE(rows);
      std::vector<float> lengths = heights(300, seed);
      lengths[21] = 48;
      Screen screen(3, lengths, {21});
      for (int i = 0; i < 21; i++) screen.give(i);
      screen.layout.place(0, 20);
      const int first = 22 + rows;
      const auto see = [&] { screen.layout.see(screen.offset, screen.offset + kView, kView); };
      screen.offset = screen.topOf(first) + 1;
      see();
      for (int i = first; i < first + 20; i++) screen.give(i);
      screen.layout.place(first, first + 19);
      see();
      for (int i = first - 1; i > 21; i--) {
        screen.give(i);
        screen.layout.place(i, first + 19);
        see();
      }
      CHECK(screen.apart([&] { screen.give(21); }, kSame) < 0.5);
    }
  }
}

namespace {

// A far jump and a fast way back up: row 204 has no length yet, so the wall is split at 205, and both sides of that are in view.
Masonry splitInView(int lanes, unsigned seed, std::vector<Masonry::Item>& items, int first) {
  const std::vector<float> lengths = heights(300, seed);
  Masonry masonry;
  masonry.configure({.lanes = lanes, .gap = 8});
  masonry.reset(300);
  items.clear();
  for (int i = 0; i < 300; i++) items.push_back({lengths[i], 1, true, i != 204});
  for (int i = 0; i < 300; i++) masonry.set(i, items[i]);
  masonry.place();
  for (int i = 0; i < 300; i++) masonry.show(i);
  // The split is at least 12 rows for each lane over the screen.
  const int top = 206 + 12 * lanes;
  masonry.see(top, top + 15, top, top + 16, masonry.start(top));
  items[150].length += 90;
  masonry.set(150, items[150]);
  masonry.place();
  for (int i = 195; i < top; i++) masonry.show(i);
  const double line = masonry.start(200) + 1;
  masonry.see(first, 218, 199, 219, line);
  CHECK(masonry.splitAt() == 205);
  return masonry;
}

}  // namespace

TEST_CASE("masonry screen: a row in view that grows over the split of the wall moves its own column only") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 206);
    std::vector<double> before;
    for (int i = 205; i < 219; i++) before.push_back(masonry.start(i));
    items[203].length += 200;
    masonry.set(203, items[203]);
    masonry.place();
    for (int i = 205; i < 219; i++) {
      CAPTURE(i);
      if (masonry.lane(i) != masonry.lane(203)) CHECK(masonry.start(i) == doctest::Approx(before[i - 205]));
    }
  }
}

TEST_CASE("masonry screen: a row in view gets wider under the split of the wall while one over it grows") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 209);
    int wide = -1;
    for (int i = 205; i < 209; i++) wide = masonry.lane(i) == 2 ? i : wide;
    if (wide < 0) continue;
    items[203].length += 60;
    items[wide].span = 2;
    masonry.set(203, items[203]);
    masonry.set(wide, items[wide]);
    masonry.place();
    CHECK(masonry.lane(wide) >= 0);
    CHECK(masonry.lane(wide) <= 1);
  }
}

TEST_CASE("masonry screen: rows that load over a footer in view go under the shortest column") {
  std::vector<float> lengths;
  for (int i = 0; i < 12; i++) lengths.push_back(i % 2 == 0 ? 300.f : 100.f);
  lengths.push_back(40);
  Screen screen(2, lengths, {12});
  screen.give(12);
  screen.layout.place(0, 12);
  screen.layout.see(0, kView, kView);
  std::vector<std::pair<int, float>> all;
  for (int i = 0; i < 12; i++) all.emplace_back(i, lengths[i]);
  screen.layout.setLengths(all, 0, kView);
  double ends[2] = {0, 0};
  for (int i = 0; i < 12; i++) {
    const ItemRect rect = screen.layout.rectOf(i, 400, kView);
    ends[rect.x > 100] = rect.y + rect.height;
  }
  CHECK(std::fabs(ends[0] - ends[1]) <= 300);
}

TEST_CASE("masonry screen: the row that stays is the one in view that grew") {
  Masonry masonry;
  masonry.configure({.lanes = 2, .gap = 8});
  masonry.reset(200);
  for (int i = 0; i < 200; i++) masonry.set(i, {100, 1, true, i != 101});
  masonry.place();
  for (int i = 90; i < 120; i++) masonry.show(i);
  masonry.see(102, 115, 100, 116, masonry.start(100) + 1);
  const double top = masonry.start(100);
  masonry.set(100, {250, 1, true, true});
  masonry.place();
  CHECK(masonry.stays(100));
  CHECK_FALSE(masonry.stays(101));
  CHECK(masonry.start(100) == top);
  masonry.see(102, 115, 100, 116, masonry.start(100) + 1);
  CHECK_FALSE(masonry.stays(100));
  CHECK(masonry.stays(102));
}

TEST_CASE("masonry screen: a row that just got its length in view keeps its column until it is drawn") {
  Masonry masonry;
  masonry.configure({.lanes = 2, .gap = 8});
  masonry.reset(20);
  for (int i = 0; i < 20; i++) masonry.set(i, {100, 1, true, i != 2});
  masonry.place();
  for (int i : {0, 1, 3, 4, 5}) masonry.show(i);
  masonry.see(0, 5, 0, 6, 0);
  const int lane = masonry.lane(2);
  masonry.set(2, {90, 1, true, true});
  masonry.place();
  masonry.see(0, 5, 0, 6, 0);
  masonry.set(lane == 0 ? 0 : 1, {400, 1, true, true});
  masonry.place();
  CHECK(masonry.lane(2) == lane);
}

TEST_CASE("masonry screen: on the way back up an item stays close to the ones next to it") {
  double sum = 0;
  for (unsigned seed = 1; seed <= 30; seed++) {
    Screen screen(3, heights(600, seed));
    screen.jumpTo(0);
    screen.jumpTo(300);
    double most = 0;
    while (screen.offset > 0) {
      screen.climb(1);
      const auto there = screen.seen();
      const auto [first, last] = std::minmax_element(there.begin(), there.end());
      double least = screen.topOf(*last);
      for (int i = *last; i >= *first; i--) {
        most = std::max(most, screen.topOf(i) - least);
        least = std::min(least, screen.topOf(i));
      }
    }
    sum += most;
  }
  // How far one starts under a later one, at most, on the average. Two columns end up to one item apart.
  CHECK(sum / 30 < 350);
}

TEST_CASE("masonry screen: a header that comes in above the screen moves no column on it") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    Screen screen(3, heights(400, seed));
    screen.jumpTo(0);
    while (screen.seen().front() < 150) {
      screen.offset += 300;
      screen.frame();
    }
    const int at = screen.seen().front() - 45;
    const double apart = screen.apart(
        [&] {
          screen.real.insert(screen.real.begin() + at, 48.f);
          screen.headers = {at};
          ListOps ops;
          ops.inserted = {{at, 1}};
          screen.apply(ops);
          screen.give(at);
        },
        [&](int index) { return index + 1; });
    CHECK(apart < 0.5);
  }
}

TEST_CASE("masonry screen: a new row close to the top moves the columns once, when it has its length") {
  Screen screen(3, heights(60, 7));
  screen.jumpTo(0);
  screen.offset = screen.topOf(6) + 1;
  screen.frame();
  screen.real.insert(screen.real.begin(), 130.f);
  ListOps ops;
  ops.inserted = {{0, 1}};
  CHECK(screen.apart([&] { screen.apply(ops); }, [](int index) { return index + 1; }) < 0.5);
  screen.give(0);
  for (int lane = 0; lane < 3; lane++) CHECK(screen.topOf(lane) == doctest::Approx(0));
  CHECK(screen.apart([&] { screen.frame(); }, kSame) < 0.5);
}

TEST_CASE("masonry screen: a new row in a short section over the screen leaves no hole once it has its length") {
  for (unsigned seed = 1; seed <= 20; seed++) {
    CAPTURE(seed);
    std::vector<float> lengths = heights(400, seed);
    lengths[200] = 48;
    Screen screen(3, lengths, {200});
    screen.jumpTo(0);
    while (screen.seen().front() < 212) {
      screen.offset += 50;
      screen.frame();
    }
    screen.real.insert(screen.real.begin() + 206, 130.f);
    ListOps ops;
    ops.inserted = {{206, 1}};
    CHECK(screen.apart([&] { screen.apply(ops); }, [](int index) { return index + (index >= 206); }) < 0.5);
    screen.give(206);
    std::map<long, double> ends;
    for (int i = 201; i < 240; i++) {
      const ItemRect rect = screen.layout.rectOf(i, 400, kView);
      const auto end = ends.find(std::lround(rect.x));
      if (end != ends.end()) CHECK(rect.y - end->second < 8 + 4.1);
      ends[std::lround(rect.x)] = rect.y + rect.height;
    }
  }
}

TEST_CASE("masonry screen: a row in view that gets wider and loses its length holds none of the rows it pushes") {
  Masonry masonry;
  masonry.configure({.lanes = 3, .gap = 8});
  masonry.reset(200);
  for (int i = 0; i < 200; i++) masonry.set(i, {i == 99 ? 900.f : 100.f, 1, true, true});
  masonry.place();
  for (int i = 90; i < 130; i++) masonry.show(i);
  const double line = masonry.start(99) + 400;
  int first = 100;
  for (int i = 100; i < 125; i++) {
    if (masonry.end(i) <= line) first = i + 1;
  }
  masonry.see(first, 125, 99, 126, line);
  std::vector<double> before;
  for (int i = first; i <= 125; i++) before.push_back(masonry.start(i));
  masonry.set(99, {900, 2, true, false});
  masonry.place();
  CHECK_FALSE(masonry.stays(99));
  for (int i = first; i <= 125; i++) {
    CAPTURE(i);
    if (masonry.stays(i)) CHECK(masonry.start(i) == doctest::Approx(before[i - first]));
  }
}

TEST_CASE("masonry screen: a wide row and a narrow one under it that grow over the split leave no hole") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 206);
    items[202].span = 2;
    masonry.set(202, items[202]);
    masonry.place();
    masonry.see(206, 218, 199, 219, masonry.start(200) + 1);
    const int lane = masonry.lane(202);
    if (masonry.lane(203) != lane && masonry.lane(203) != lane + 1) continue;
    const int beside = masonry.lane(203) == lane ? lane + 1 : lane;
    double before = 0;
    int under = -1;
    for (int i = 205; i < 219 && under < 0; i++) under = masonry.lane(i) == beside ? i : -1;
    if (under < 0) continue;
    before = masonry.start(under);
    items[202].length += 20;
    items[203].length += 50;
    masonry.set(202, items[202]);
    masonry.set(203, items[203]);
    masonry.place();
    CHECK(masonry.start(under) - before <= 20.01);
  }
}

TEST_CASE("masonry screen: a row cut by the top of the screen does not hold the list when its content changes") {
  int over = 0;
  Screen screen = besideTall(2, over);
  ListOps ops;
  ops.changed = {240};
  screen.apply(ops);
  CHECK_FALSE(screen.layout.stays(240));
  CHECK(screen.layout.stays(screen.seen().back()));
}

TEST_CASE("masonry screen: a wide row in view that grows over the split moves what is under it as one") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 206);
    items[203].span = 2;
    masonry.set(203, items[203]);
    masonry.place();
    masonry.see(206, 218, 199, 219, masonry.start(200) + 1);
    std::vector<double> before;
    for (int i = 205; i < 219; i++) before.push_back(masonry.start(i));
    items[203].length += 60;
    masonry.set(203, items[203]);
    masonry.place();
    std::set<long> moves;
    for (int i = 205; i < 219; i++) {
      const bool under = masonry.lane(i) >= masonry.lane(203) && masonry.lane(i) < masonry.lane(203) + 2;
      if (under) moves.insert(std::lround(masonry.start(i) - before[i - 205]));
    }
    CHECK(moves.size() <= 1);
  }
}

namespace {

// Three columns of rows of 100, with row 99 of 900 points, which reaches into the screen. Row first is the first one that stays.
Masonry cutByTop(int& first, int span = 1, int rows = 200) {
  Masonry masonry;
  masonry.configure({.lanes = 3, .gap = 8});
  masonry.reset(rows);
  for (int i = 0; i < rows; i++) masonry.set(i, {i == 99 ? 900.f : 100.f, i == 99 ? span : 1, true, true});
  masonry.place();
  for (int i = 90; i < 130; i++) masonry.show(i);
  const double line = masonry.start(99) + 400;
  first = 100;
  for (int i = 100; i < 125; i++) {
    if (masonry.end(i) <= line) first = i + 1;
  }
  masonry.see(first, 125, 99, 126, line);
  return masonry;
}

}  // namespace

TEST_CASE("masonry screen: a row that grew in view and then moves does not hold the list") {
  int first = 0;
  Masonry masonry = cutByTop(first);
  masonry.set(99, {950, 1, true, true});
  masonry.place();
  CHECK(masonry.stays(99));
  masonry.move(99, first - 1);
  masonry.place();
  CHECK_FALSE(masonry.stays(first - 1));
}

TEST_CASE("masonry screen: a row that took another guess does not hold the list once it has its length") {
  int first = 0;
  Masonry masonry = cutByTop(first);
  masonry.set(99, {700, 1, true, false});
  masonry.place();
  CHECK_FALSE(masonry.stays(99));
  masonry.set(99, {720, 1, true, true});
  masonry.place();
  CHECK_FALSE(masonry.stays(99));
}

TEST_CASE("masonry screen: no row that moved up holds the list when one over it gets narrower") {
  int first = 0;
  Masonry masonry = cutByTop(first, 2);
  std::vector<double> before;
  for (int i = 0; i < 200; i++) before.push_back(masonry.start(i));
  masonry.set(99, {900, 1, true, false});
  masonry.place();
  int moved = 0;
  for (int i = first; i < 200; i++) {
    CAPTURE(i);
    if (std::fabs(masonry.start(i) - before[i]) < 0.5) continue;
    moved++;
    CHECK_FALSE(masonry.stays(i));
  }
  CHECK(moved > 0);
}

TEST_CASE("masonry screen: a row under the screen that a shorter one lets in does not hold the list") {
  int first = 0;
  Masonry masonry = cutByTop(first);
  const int lane = masonry.lane(99);
  masonry.set(99, {450, 1, true, true});
  masonry.place();
  int after = 0;
  for (int i = 126; i < 200; i++) {
    CAPTURE(i);
    if (masonry.lane(i) != lane) continue;
    after++;
    CHECK_FALSE(masonry.stays(i));
  }
  CHECK(after > 0);
}

TEST_CASE("masonry screen: the rows that a grown one pushed hold nothing after it is gone") {
  int first = 0;
  Masonry masonry = cutByTop(first);
  const int lane = masonry.lane(99);
  masonry.set(99, {1100, 1, true, true});
  masonry.place();
  masonry.erase(99, 1);
  masonry.place();
  int pushed = 0;
  for (int i = first; i < 124; i++) {
    if (masonry.lane(i) != lane) continue;
    pushed++;
    CHECK_FALSE(masonry.stays(i));
  }
  CHECK(pushed > 0);
}

TEST_CASE("masonry screen: a full-width row under the split moves only as far as the longest column over it") {
  for (const float by : {-60.f, -20.f, 20.f, 60.f, 250.f}) {
    for (unsigned seed = 1; seed <= 30; seed++) {
      CAPTURE(seed);
      CAPTURE(by);
      std::vector<Masonry::Item> items;
      Masonry masonry = splitInView(3, seed, items, 206);
      items[205].span = 3;
      masonry.set(205, items[205]);
      masonry.place();
      masonry.see(206, 218, 199, 219, masonry.start(200) + 1);
      const auto ends = [&] {
        std::vector<double> out(3, -1e12);
        for (int i = 150; i < 205; i++) out[masonry.lane(i)] = std::max(out[masonry.lane(i)], masonry.end(i));
        return *std::max_element(out.begin(), out.end());
      };
      const double before = ends();
      const double start = masonry.start(205);
      items[203].length = std::max<decltype(items[203].length)>(30, items[203].length + by);
      masonry.set(203, items[203]);
      masonry.place();
      CHECK(masonry.start(205) - start == doctest::Approx(ends() - before).epsilon(0.001));
    }
  }
}

TEST_CASE("masonry screen: what is under a wide row moves as one when a narrow one over it grows at the split") {
  int count = 0;
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 206);
    items[203].span = 2;
    masonry.set(203, items[203]);
    masonry.place();
    masonry.see(206, 218, 199, 219, masonry.start(200) + 1);
    const int lane = masonry.lane(203);
    if (masonry.lane(202) != lane && masonry.lane(202) != lane + 1) continue;
    count++;
    std::vector<double> before;
    for (int i = 205; i < 219; i++) before.push_back(masonry.start(i));
    items[202].length += 50;
    masonry.set(202, items[202]);
    masonry.place();
    std::set<long> moves;
    for (int i = 205; i < 219; i++) {
      if (masonry.lane(i) == lane || masonry.lane(i) == lane + 1) moves.insert(std::lround(masonry.start(i) - before[i - 205]));
    }
    CHECK(moves.size() <= 1);
  }
  CHECK(count > 0);
}

TEST_CASE("masonry screen: a row at the split that gets narrow again is not drawn over the one above it") {
  for (unsigned seed = 1; seed <= 30; seed++) {
    CAPTURE(seed);
    std::vector<Masonry::Item> items;
    Masonry masonry = splitInView(3, seed, items, 206);
    const auto see = [&] { masonry.see(206, 218, 199, 219, masonry.start(200) + 1); };
    const auto set = [&](int index, double length, int span) {
      items[index].length = length;
      items[index].span = span;
      masonry.set(index, items[index]);
      masonry.place();
    };
    set(205, items[205].length, 3);
    see();
    set(203, items[203].length + 60, 1);
    set(205, items[205].length, 1);
    for (int a = 195; a < 219; a++) {
      for (int b = a + 1; b < 219; b++) {
        if (masonry.lane(a) == masonry.lane(b)) CHECK(masonry.start(b) >= masonry.end(a) - 0.01);
      }
    }
  }
}

TEST_CASE("masonry screen: a row that was pushed and then moves does not hold the list") {
  int first = 0;
  Masonry masonry = cutByTop(first, 3);
  masonry.set(99, {950, 3, true, true});
  masonry.place();
  masonry.move(118, 108);
  masonry.place();
  CHECK_FALSE(masonry.stays(108));
}

TEST_CASE("masonry screen: a wide row with room over it does not hold the list while the one over it grows") {
  Masonry masonry;
  masonry.configure({.lanes = 3, .gap = 8});
  masonry.reset(120);
  // Row 99 ends 50 before row 100, and the wide row 102 goes under both.
  for (int i = 0; i < 120; i++) masonry.set(i, {i == 99 ? 850.f : i == 100 ? 900.f : i == 101 ? 1500.f : 100.f, i == 102 ? 2 : 1, true, true});
  masonry.place();
  for (int i = 90; i < 110; i++) masonry.show(i);
  const double line = masonry.start(99) + 400;
  masonry.see(102, 108, 99, 109, line);
  REQUIRE(masonry.lane(102) == std::min(masonry.lane(99), masonry.lane(100)));
  const double start = masonry.start(102);
  masonry.set(99, {880, 1, true, true});
  masonry.place();
  CHECK(masonry.start(102) == doctest::Approx(start));
  CHECK_FALSE(masonry.stays(102));
}

TEST_CASE("masonry screen: a row that grew upwards does not hold the list, nor the ones it pushed up") {
  int first = 0;
  Masonry masonry;
  masonry.configure({.lanes = 3, .gap = 8});
  masonry.reset(200);
  for (int i = 0; i < 200; i++) masonry.set(i, {i == 99 ? 900.f : 100.f, 1, true, i != 99});
  masonry.place();
  for (int i = 90; i < 130; i++) masonry.show(i);
  const double line = masonry.start(99) + 400;
  first = 100;
  for (int i = 100; i < 125; i++) {
    if (masonry.end(i) <= line) first = i + 1;
  }
  masonry.see(first, 125, 99, 126, line);
  masonry.set(99, {1000, 1, true, true});
  masonry.place();
  masonry.set(99, {1050, 1, true, true});
  masonry.place();
  CHECK_FALSE(masonry.stays(99));
  CHECK(masonry.stays(first));
}
