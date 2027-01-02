#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <optional>
#include <random>

#include "core/Masonry.h"

using flume::Masonry;

namespace {

constexpr double kGuess = 140;
constexpr double kView = 800;

// A list on a phone: it only knows the rows it drew, holds the first one on the screen, and draws a screen ahead.
struct Phone {
  Masonry masonry;
  std::vector<Masonry::Item> real;
  std::vector<bool> drawn;
  double offset = 0;
  double slid = 0;  // the furthest that two rows on the screen moved against each other, in one step
  int slides = 0;
  bool blind = false;  // as a list that does not say what it shows

  Phone(std::vector<Masonry::Item> items, Masonry::Rules rules) : real(std::move(items)), drawn(real.size(), false) {
    masonry.configure(rules);
    masonry.reset(static_cast<int>(real.size()));
    for (int i = 0; i < masonry.count(); i++) masonry.set(i, guessOf(i));
    masonry.place();
    jumpTo(0);
  }
  Masonry::Item guessOf(int index) const { return {kGuess, real[index].span, real[index].data, false}; }
  double most() const { return std::max(0.0, masonry.length() - kView); }
  std::vector<int> seen() const { return masonry.between(offset, offset + kView); }

  void jumpTo(int index) {
    for (int round = 0; round < 8; round++) {
      offset = std::clamp(masonry.start(index), 0.0, most());
      const int near = masonry.meetsFrom(index);
      for (int i = std::max(0, near); near >= 0 && i < index; i++) {
        masonry.set(i, real[i]);
        drawn[i] = true;
      }
      if (!draw() && near < 0) break;
      masonry.place();
    }
    offset = std::clamp(masonry.start(index), 0.0, most());
    look();
  }
  // Gives the rows around the screen their lengths, and says whether there were any.
  bool draw() {
    bool any = false;
    for (int i : masonry.between(offset - kView, offset + 2 * kView)) {
      if (drawn[i]) continue;
      masonry.set(i, real[i]);
      drawn[i] = true;
      any = true;
    }
    return any;
  }
  void look() {
    const auto there = seen();
    const auto bound = masonry.between(offset - kView, offset + 2 * kView);
    for (int i : bound) masonry.show(i);
    if (!there.empty() && !blind) masonry.see(*std::min_element(there.begin(), there.end()), *std::max_element(there.begin(), there.end()));
  }
  void scrollBy(double by) {
    // The rows that the frame before showed. One that comes into view has no place to move from.
    const auto there = seen();
    std::vector<double> before;
    for (int i : there) before.push_back(masonry.start(i));
    offset = std::clamp(offset + by, 0.0, most());
    for (int round = 0; round < 8; round++) {
      std::vector<int> fresh;
      for (int i : masonry.between(offset - kView, offset + 2 * kView)) {
        if (!drawn[i]) fresh.push_back(i);
      }
      if (const int ahead = blind ? -1 : masonry.meetsFrom(there.front()); ahead >= 0) {
        for (int i = ahead; i < there.front(); i++) {
          if (!drawn[i]) fresh.push_back(i);
        }
      }
      if (fresh.empty()) break;
      const double held = masonry.start(there.front());
      for (int i : fresh) {
        masonry.set(i, real[i]);
        drawn[i] = true;
      }
      masonry.place();
      offset += masonry.start(there.front()) - held;
    }
    double least = 1e9;
    double most = -1e9;
    for (size_t k = 0; k < there.size(); k++) {
      const double moved = masonry.start(there[k]) - before[k];
      least = std::min(least, moved);
      most = std::max(most, moved);
    }
    if (most - least > 0.2) slides++;
    slid = std::max(slid, most - least);
    look();
  }
  void resize(int index, double length) {
    real[index].length = length;
    if (drawn[index]) masonry.set(index, real[index]);
    settleData();
  }
  void insert(int index, std::vector<Masonry::Item> fresh) {
    masonry.letGo(index, 0, -1);
    masonry.insert(index, static_cast<int>(fresh.size()));
    drawn.insert(drawn.begin() + index, fresh.size(), false);
    real.insert(real.begin() + index, fresh.begin(), fresh.end());
    for (size_t k = 0; k < fresh.size(); k++) masonry.set(index + static_cast<int>(k), guessOf(index + static_cast<int>(k)));
    settleData();
  }
  void erase(int index, int count) {
    masonry.letGo(index, 0, -1);
    masonry.erase(index, count);
    drawn.erase(drawn.begin() + index, drawn.begin() + index + count);
    real.erase(real.begin() + index, real.begin() + index + count);
    settleData();
  }
  void settleData() {
    masonry.place();
    offset = std::clamp(offset, 0.0, most());
    while (draw()) masonry.place();
    offset = std::clamp(offset, 0.0, most());
    look();
  }
  void checkNoOverlap() const {
    for (int i = 0; i < masonry.count(); i++) {
      for (int j = std::max(0, i - 40); j < i; j++) {
        const bool shares = masonry.lane(j) < masonry.lane(i) + real[i].span && masonry.lane(i) < masonry.lane(j) + real[j].span;
        if (shares) REQUIRE(masonry.start(i) >= masonry.start(j) + lengthOf(j) - 1e-6);
      }
    }
  }
  // Between two rows of a column that are both on the screen.
  double widestGap() const {
    double widest = 0;
    std::vector<double> ends(8, -1);
    for (int i : seen()) {
      double& end = ends[masonry.lane(i)];
      if (end >= 0) widest = std::max(widest, masonry.start(i) - end);
      end = masonry.start(i) + lengthOf(i);
    }
    return widest;
  }
  // Under each header on the screen, the lane whose first row is the furthest down.
  double holeUnderHeader() const {
    double hole = 0;
    for (int i : seen()) {
      if (real[i].span < 2) continue;
      std::vector<bool> passed(static_cast<size_t>(real[i].span), false);
      for (int k = i + 1; k < masonry.count() && real[k].span == 1; k++) {
        const int lane = masonry.lane(k);
        if (!passed[lane]) hole = std::max(hole, masonry.start(k) - masonry.start(i) - lengthOf(i) - 8);
        passed[lane] = true;
      }
    }
    return hole;
  }
  double lengthOf(int index) const { return drawn[index] ? real[index].length : kGuess; }
};

std::vector<Masonry::Item> items(int count, unsigned seed) {
  std::mt19937 random(seed);
  std::vector<Masonry::Item> out;
  for (int i = 0; i < count; i++) out.push_back({40.0 + static_cast<double>(random() % 200)});
  return out;
}

}  // namespace

enum class Kind { Mixed, ThreeHeights, TwoHeights, Sections, Wide };

std::vector<Masonry::Item> wallOf(Kind kind, int count, int lanes, unsigned seed) {
  std::mt19937 random(seed);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  std::vector<Masonry::Item> out;
  const double three[] = {160, 200, 260};
  int nextHeader = kind == Kind::Sections ? 0 : -1;
  for (int i = 0; i < count; i++) {
    double length = 40 + pick(200);
    if (kind == Kind::ThreeHeights) length = three[pick(3)];
    if (kind == Kind::TwoHeights) length = pick(2) == 0 ? 120 : 180;
    Masonry::Item item{length};
    if (i == nextHeader) {
      item = {48, lanes};
      nextHeader += 3 + pick(pick(2) == 0 ? 20 : 150);
    } else if (kind == Kind::Wide && lanes > 2 && pick(12) == 0) {
      item.span = 2;
    }
    out.push_back(item);
  }
  return out;
}

TEST_CASE("after a far jump, no column moves against another on the way back up") {
  for (int lanes = 2; lanes <= 4; lanes++) {
    for (unsigned seed = 1; seed <= 20; seed++) {
      Phone phone(items(600, seed), {.lanes = lanes, .gap = 8});
      phone.jumpTo(300);
      phone.checkNoOverlap();
      while (phone.offset > 0) {
        phone.scrollBy(-120);
        phone.checkNoOverlap();
      }
      CAPTURE(lanes);
      CAPTURE(seed);
      CAPTURE(phone.slid);
      CHECK(phone.slides == 0);
      CHECK(phone.slid < 0.2);
      // The rows at the top are where they were before the jump.
      for (int lane = 0; lane < lanes; lane++) {
        CHECK(phone.masonry.start(lane) == 0);
        CHECK(phone.masonry.lane(lane) == lane);
      }
    }
  }
}

TEST_CASE("no column moves whatever the heights, and no gap on the screen grows by more than a few points") {
  for (const Kind kind : {Kind::ThreeHeights, Kind::TwoHeights, Kind::Mixed}) {
    for (int lanes = 2; lanes <= 4; lanes++) {
      for (unsigned seed = 1; seed <= 15; seed++) {
        CAPTURE(static_cast<int>(kind));
        CAPTURE(lanes);
        CAPTURE(seed);
        Phone phone(wallOf(kind, 600, lanes, seed), {.lanes = lanes, .gap = 8});
        for (const int target : {60, 90, 300, 120, 500}) {
          phone.jumpTo(target);
          CHECK(phone.widestGap() <= 12.01);
          for (int step = 0; step < 900 && phone.offset > 0; step++) {
            phone.scrollBy(-120);
            REQUIRE(phone.widestGap() <= 12.01);
          }
          phone.checkNoOverlap();
          CHECK(phone.offset == 0);
          CHECK(phone.slid < 0.2);
          for (int lane = 0; lane < lanes; lane++) CHECK(phone.masonry.start(lane) == 0);
        }
      }
    }
  }
}

TEST_CASE("back at the top after a jump, the rows go on under it without a hole") {
  for (int lanes = 2; lanes <= 4; lanes++) {
    for (unsigned seed = 1; seed <= 20; seed++) {
      CAPTURE(lanes);
      CAPTURE(seed);
      Phone phone(wallOf(Kind::Mixed, 600, lanes, seed), {.lanes = lanes, .gap = 8});
      phone.jumpTo(300);
      for (int step = 0; step < 12; step++) phone.scrollBy(-120);
      phone.jumpTo(0);
      phone.slid = 0;
      while (phone.offset < phone.most()) {
        phone.scrollBy(120);
        REQUIRE(phone.widestGap() <= 12.01);
      }
      phone.checkNoOverlap();
      CHECK(phone.slid < 0.2);
    }
  }
}

TEST_CASE("sections and wide rows end level under each header") {
  for (const Kind kind : {Kind::Sections, Kind::Wide}) {
    for (int lanes = 2; lanes <= 4; lanes++) {
      for (unsigned seed = 1; seed <= 20; seed++) {
        CAPTURE(static_cast<int>(kind));
        CAPTURE(lanes);
        CAPTURE(seed);
        Phone phone(wallOf(kind, 600, lanes, seed), {.lanes = lanes, .gap = 8});
        phone.jumpTo(300);
        while (phone.offset > 0) {
          phone.scrollBy(-120);
          if (kind == Kind::Sections) REQUIRE(phone.holeUnderHeader() <= 4.01);
        }
        phone.checkNoOverlap();
        CHECK(phone.slid < 0.2);
      }
    }
  }
}

TEST_CASE("random walls: rows never overlap, a search finds them, and the top is level") {
  std::mt19937 random(5);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  const Kind kinds[] = {Kind::Mixed, Kind::ThreeHeights, Kind::TwoHeights, Kind::Sections, Kind::Wide};
  for (int round = 0; round < 60; round++) {
    const int lanes = 2 + pick(3);
    const Kind kind = kinds[pick(5)];
    CAPTURE(round);
    Phone phone(wallOf(kind, 80 + pick(300), lanes, static_cast<unsigned>(round)), {.lanes = lanes, .gap = 8, .dataGap = pick(2) * 3.0});
    for (int step = 0; step < 60; step++) {
      CAPTURE(step);
      const int count = phone.masonry.count();
      const int what = pick(10);
      if (what < 5) {
        for (int k = 0; k < 6; k++) phone.scrollBy((pick(3) == 0 ? 1 : -1) * (40 + pick(900)));
      } else if (what < 7) {
        phone.jumpTo(pick(count));
      } else if (what == 7) {
        phone.resize(pick(count), 40 + pick(200));
      } else if (what == 8) {
        phone.insert(pick(count + 1), wallOf(Kind::Mixed, 1 + pick(12), lanes, static_cast<unsigned>(step)));
      } else if (count > 40) {
        const int from = pick(count - 12);
        phone.erase(from, 1 + pick(12));
      }
      phone.checkNoOverlap();
      const double from = pick(static_cast<int>(phone.masonry.length()) + 1);
      std::vector<int> there;
      for (int i = 0; i < phone.masonry.count(); i++) {
        if (phone.masonry.start(i) < from + 500 && phone.masonry.start(i) + phone.lengthOf(i) > from) there.push_back(i);
      }
      REQUIRE(phone.masonry.between(from, from + 500) == there);
      double least = 1e9;
      for (int i = 0; i < phone.masonry.count(); i++) least = std::min(least, phone.masonry.start(i));
      CHECK(least == doctest::Approx(0));
    }
  }
}
