#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <functional>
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
  std::vector<char> drawn;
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
      const std::vector<int> near = masonry.ahead(index, 1000);
      for (int i : near) {
        masonry.set(i, real[i]);
        drawn[i] = true;
      }
      if (!draw() && near.empty()) break;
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
      for (int i : blind ? std::vector<int>() : masonry.ahead(there.front(), 12)) fresh.push_back(i);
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
  // A change before the rows on the screen, which returns by how many their indices move. The list holds the first one.
  template <typename Change>
  void above(const Change& change) {
    const auto there = seen();
    std::vector<double> before;
    for (int i : there) before.push_back(masonry.start(i));
    const int by = change();
    masonry.place();
    double least = 1e9;
    double most = -1e9;
    for (size_t k = 0; k < there.size(); k++) {
      const double moved = masonry.start(there[k] + by) - before[k];
      least = std::min(least, moved);
      most = std::max(most, moved);
    }
    slid = std::max(slid, most - least);
    offset += masonry.start(there.front() + by) - before.front();
    look();
    // The rows that came measure while nobody scrolls.
    for (int k = 0; k < 4; k++) scrollBy(0);
  }
  void settleData() {
    masonry.place();
    offset = std::clamp(offset, 0.0, most());
    while (draw()) masonry.place();
    offset = std::clamp(offset, 0.0, most());
    look();
  }
  // A fling that is faster than the rows draw: a few of them at a time get their length, the ones nearest to the others first.
  void flingBy(double by, int rows) {
    offset = std::clamp(offset + by, 0.0, most());
    std::vector<int> fresh;
    for (int i : masonry.between(offset - kView, offset + 2 * kView)) {
      if (!drawn[i]) fresh.push_back(i);
    }
    const auto sight = seen();
    for (int i : masonry.ahead(sight.front(), 1000)) fresh.push_back(i);
    std::sort(fresh.begin(), fresh.end(), std::greater<>());
    fresh.erase(std::unique(fresh.begin(), fresh.end()), fresh.end());
    for (int i : fresh) {
      if (rows-- == 0) break;
      const auto there = seen();
      int first = -1;
      for (int at : there) {
        if (!drawn[at]) first = -1;
        if (drawn[at] && first < 0) first = at;
      }
      masonry.see(first < 0 ? there.front() : first, there.back(), there.front());
      std::vector<double> before;
      for (int at : there) before.push_back(masonry.start(at));
      masonry.set(i, real[i]);
      drawn[i] = true;
      masonry.place();
      double least = 1e9;
      double most = -1e9;
      double held = 0;
      for (size_t k = 0; k < there.size(); k++) {
        if (!drawn[there[k]] || there[k] == i) continue;
        const double moved = masonry.start(there[k]) - before[k];
        least = std::min(least, moved);
        most = std::max(most, moved);
        held = moved;
      }
      if (most >= least) slid = std::max(slid, most - least);
      offset += held;
    }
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
  double topOf(int lane) const {
    for (int i = 0; i < masonry.count(); i++) {
      if (masonry.lane(i) > lane || lane >= masonry.lane(i) + real[i].span) continue;
      // A first section of a few rows can leave a column empty.
      return real[i].span == 1 ? masonry.start(i) : 0;
    }
    return -1;
  }
  // Between two rows of a column that are both on the screen. Over a wide one there is as much as its columns differ.
  double widestGap() const {
    double widest = 0;
    std::vector<double> ends(8, -1);
    for (int i : seen()) {
      for (int lane = masonry.lane(i); lane < masonry.lane(i) + real[i].span; lane++) {
        if (ends[lane] >= 0 && real[i].span == 1) widest = std::max(widest, masonry.start(i) - ends[lane]);
        ends[lane] = real[i].span == 1 ? masonry.start(i) + lengthOf(i) : -1;
      }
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

TEST_CASE("what comes, goes and grows above the screen moves no column on it") {
  std::mt19937 random(9);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  for (const Kind kind : {Kind::Mixed, Kind::ThreeHeights, Kind::TwoHeights, Kind::Sections}) {
    for (int lanes = 2; lanes <= 4; lanes++) {
      for (unsigned seed = 1; seed <= 12; seed++) {
        CAPTURE(static_cast<int>(kind));
        CAPTURE(lanes);
        CAPTURE(seed);
        Phone phone(wallOf(kind, 400, lanes, seed), {.lanes = lanes, .gap = 8});
        while (phone.seen().front() < 200) phone.scrollBy(300);
        for (int step = 0; step < 12; step++) {
          CAPTURE(step);
          const int first = phone.seen().front();
          const int index = pick(first - 30 * lanes);
          const int what = step % 3;
          phone.above([&] {
            if (what == 0) {
              const auto fresh = wallOf(Kind::Mixed, 1 + pick(14), lanes, seed + static_cast<unsigned>(step));
              phone.masonry.insert(index, static_cast<int>(fresh.size()));
              phone.drawn.insert(phone.drawn.begin() + index, fresh.size(), false);
              phone.real.insert(phone.real.begin() + index, fresh.begin(), fresh.end());
              for (size_t k = 0; k < fresh.size(); k++) phone.masonry.set(index + static_cast<int>(k), phone.guessOf(index + static_cast<int>(k)));
              return static_cast<int>(fresh.size());
            }
            if (what == 1) {
              const int gone = 1 + pick(8);
              phone.masonry.erase(index, gone);
              phone.drawn.erase(phone.drawn.begin() + index, phone.drawn.begin() + index + gone);
              phone.real.erase(phone.real.begin() + index, phone.real.begin() + index + gone);
              return -gone;
            }
            if (phone.real[index].span == 1) phone.real[index].length = 40 + pick(300);
            if (phone.drawn[index]) phone.masonry.set(index, phone.real[index]);
            return 0;
          });
          CHECK(phone.slid < 0.2);
          phone.checkNoOverlap();
        }
        // And nothing of it shows on the way to the top.
        while (phone.offset > 0) {
          phone.scrollBy(-200);
          REQUIRE(phone.widestGap() <= 12.01);
        }
        CHECK(phone.slid < 0.2);
        for (int lane = 0; lane < lanes; lane++) CHECK(phone.topOf(lane) == 0);
      }
    }
  }
}

TEST_CASE("a fling that gets ahead of the rows moves none that is there, also where the two parts meet") {
  std::vector<double> fast;
  for (const Kind kind : {Kind::Mixed, Kind::TwoHeights, Kind::ThreeHeights}) {
    for (int lanes = 2; lanes <= 4; lanes++) {
      for (unsigned seed = 1; seed <= 20; seed++) {
        CAPTURE(static_cast<int>(kind));
        CAPTURE(lanes);
        CAPTURE(seed);
        Phone phone(wallOf(kind, 500, lanes, seed), {.lanes = lanes, .gap = 8});
        phone.jumpTo(250);
        for (int step = 0; step < 4000 && phone.offset > 0; step++) phone.flingBy(-280, lanes + 1);
        phone.checkNoOverlap();
        CHECK(phone.offset == 0);
        fast.push_back(phone.slid);
        if (kind == Kind::Mixed) CHECK(phone.slid < 0.2);
      }
    }
  }
  // With only a few heights there has to be enough out of view to come out even, which a fling this fast does not always leave.
  CHECK(std::count_if(fast.begin(), fast.end(), [](double slid) { return slid > 0.2; }) <= 20);
}

TEST_CASE("any changes in any order, several before the rows are placed: none overlaps and the first ones start at the top") {
  std::mt19937 random(21);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  for (int round = 0; round < 250; round++) {
    CAPTURE(round);
    int lanes = 2 + pick(3);
    Masonry masonry;
    std::vector<Masonry::Item> items;
    const auto itemOf = [&] { return Masonry::Item{20.0 + pick(200), pick(8) == 0 ? lanes : pick(6) == 0 ? 2 : 1, pick(20) != 0, pick(3) != 0}; };
    masonry.configure({.lanes = lanes, .inTurn = pick(8) == 0, .gap = 6, .dataGap = pick(2) * 2.0});
    const int count = 1 + pick(120);
    for (int i = 0; i < count; i++) items.push_back(itemOf());
    masonry.reset(count);
    for (int i = 0; i < count; i++) masonry.set(i, items[i]);
    masonry.place();
    for (int step = 0; step < 60; step++) {
      CAPTURE(step);
      for (int many = 1 + pick(5); many > 0; many--) {
        const int size = static_cast<int>(items.size());
        const int what = pick(20);
        if (what < 9 && size > 0) {
          const int index = pick(size);
          Masonry::Item next = items[index];
          next.length = 20 + pick(200);
          next.known = pick(4) != 0;
          if (pick(5) == 0) next.span = itemOf().span;
          masonry.set(index, items[index] = next);
        } else if (what < 12) {
          const int index = pick(size + 1);
          const int fresh = 1 + pick(6);
          masonry.insert(index, fresh);
          for (int k = 0; k < fresh; k++) {
            items.insert(items.begin() + index + k, itemOf());
            masonry.set(index + k, items[index + k]);
          }
        } else if (what < 15 && size > 8) {
          const int index = pick(size - 7);
          const int gone = 1 + pick(7);
          masonry.erase(index, gone);
          items.erase(items.begin() + index, items.begin() + index + gone);
        } else if (what < 17 && size > 1) {
          const int from = pick(size);
          const int to = pick(size);
          const Masonry::Item moved = items[from];
          masonry.move(from, to);
          items.erase(items.begin() + from);
          items.insert(items.begin() + to, moved);
        } else if (what == 17 && size > 0) {
          const int first = pick(size);
          masonry.letGo(pick(size), first, std::min(size - 1, first + pick(20)));
        } else if (what == 18 && pick(6) == 0) {
          lanes = 2 + pick(3);
          masonry.configure({.lanes = lanes, .gap = 6});
        } else if (size > 0) {
          const int first = pick(size);
          masonry.see(first, std::min(size - 1, first + pick(20)), std::max(0, first - pick(4)));
        }
      }
      masonry.place();
      REQUIRE(masonry.count() == static_cast<int>(items.size()));
      if (items.empty()) continue;
      const int first = pick(static_cast<int>(items.size()));
      const int last = std::min(static_cast<int>(items.size()) - 1, first + pick(20));
      for (int i = first; i <= last; i++) masonry.show(i);
      if (pick(3) != 0) masonry.see(first, last, std::max(0, first - pick(4)));
      double least = 1e9;
      std::vector<double> ends(8, 0);
      for (size_t i = 0; i < items.size(); i++) {
        const int lane = masonry.lane(static_cast<int>(i));
        const int span = std::min(items[i].span, lanes);
        REQUIRE(lane >= 0);
        REQUIRE(lane + span <= lanes);
        const double start = masonry.start(static_cast<int>(i));
        for (int k = lane; k < lane + span; k++) {
          REQUIRE(start >= ends[k] - 1e-6);
          ends[k] = start + items[i].length;
        }
        least = std::min(least, start);
      }
      CHECK(least == doctest::Approx(0));
      CHECK(masonry.length() == doctest::Approx(*std::max_element(ends.begin(), ends.end())));
    }
  }
}

TEST_CASE("rows that were drawn wait to be shared out until the last one in view has its length") {
  for (unsigned seed = 1; seed <= 40; seed++) {
    CAPTURE(seed);
    const int lanes = 2 + static_cast<int>(seed % 3);
    const std::vector<Masonry::Item> real = items(300, seed);
    Masonry masonry;
    masonry.configure({.lanes = lanes, .gap = 8});
    masonry.reset(300);
    for (int i = 0; i < 300; i++) masonry.set(i, {kGuess, 1, true, false});
    for (int i = 0; i < 30; i++) masonry.set(i, real[i]);
    for (int i = 150; i < 190; i++) masonry.set(i, real[i]);
    masonry.place();
    for (int i = 0; i < 30; i++) masonry.show(i);
    for (int i = 150; i < 190; i++) masonry.show(i);
    // Rows 145 to 149 are in view too, and get their lengths after all the ones above them.
    for (int i = 30; i < 145; i++) {
      masonry.see(150, 165, 145);
      masonry.set(i, real[i]);
      masonry.place();
      for (int k = 31; k <= i; k++) masonry.show(k);
    }
    for (int i = 149; i >= 145; i--) {
      std::vector<double> before;
      for (int k = 150; k <= 165; k++) before.push_back(masonry.start(k));
      masonry.see(150, 165, 145);
      masonry.set(i, real[i]);
      masonry.place();
      for (int k = 151; k <= 165; k++) CHECK(masonry.start(k) - before[k - 150] == doctest::Approx(masonry.start(150) - before[0]).epsilon(0.001));
      for (int k = 30; k < 190; k++) {
        if (k >= i || k < 145) masonry.show(k);
      }
    }
    for (int lane = 0; lane < lanes; lane++) CHECK(masonry.start(lane) == 0);
  }
}
