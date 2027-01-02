#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <random>

#include "core/ListLayout.h"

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
    std::vector<float> lanes;
    for (int at = 0; at < 6; at++) lanes.push_back(screen.layout.rectOf(at, 400, kView).x);
    return lanes;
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
