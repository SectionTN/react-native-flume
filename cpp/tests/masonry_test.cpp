#include "doctest.h"

#include <algorithm>
#include <random>
#include <set>

#include "core/Masonry.h"

using flume::Masonry;

namespace {

struct Wall {
  Masonry masonry;
  std::vector<Masonry::Item> items;

  explicit Wall(std::vector<double> lengths, Masonry::Rules rules = {.lanes = 3}) {
    for (double length : lengths) items.push_back({length});
    masonry.configure(rules);
    masonry.reset(static_cast<int>(items.size()));
    place();
  }
  void place() {
    for (int i = 0; i < masonry.count(); i++) masonry.set(i, items[i]);
    masonry.place();
  }
  void show(int first, int last) {
    for (int i = first; i <= last; i++) masonry.show(i);
  }
  void set(int index, double length) {
    items[index].length = length;
    place();
  }
  std::vector<int> lanes() const {
    std::vector<int> out;
    for (int i = 0; i < masonry.count(); i++) out.push_back(masonry.lane(i));
    return out;
  }
  std::vector<double> starts() const {
    std::vector<double> out;
    for (int i = 0; i < masonry.count(); i++) out.push_back(masonry.start(i));
    return out;
  }
  // No two items overlap, and none hangs lower than the one above it needs.
  void checkPlaces(double gap) const {
    for (int i = 0; i < masonry.count(); i++) {
      double above = 0;
      bool any = false;
      for (int j = 0; j < i; j++) {
        const bool shares = masonry.lane(j) < masonry.lane(i) + items[i].span && masonry.lane(i) < masonry.lane(j) + items[j].span;
        if (!shares) continue;
        above = std::max(above, masonry.start(j) + items[j].length);
        any = true;
      }
      CHECK(masonry.start(i) == doctest::Approx(any ? above + gap : 0));
    }
  }
};

}  // namespace

TEST_CASE("each item goes under the shortest column, the first one of equals") {
  const Wall wall({50, 100, 70, 10, 10, 60});
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 0, 0, 0});
  CHECK(wall.starts() == std::vector<double>{0, 0, 0, 50, 60, 70});
  CHECK(wall.masonry.length() == 130);
}

TEST_CASE("in turn, each item goes to the next column") {
  const Wall wall({50, 100, 70, 10, 10}, {.lanes = 3, .inTurn = true});
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 0, 1});
  CHECK(wall.starts() == std::vector<double>{0, 0, 0, 50, 100});
}

TEST_CASE("a wide item goes where its columns end first, and a full one ends them all") {
  Wall wall({50, 100, 70, 0, 0, 0});
  wall.items[3] = {30, 2};
  wall.items[4] = {20, 3};
  wall.items[5] = {10};
  wall.masonry.reset(6);
  wall.place();
  // Columns 1 and 2 and columns 2 and 3 both end at 100, so the first pair takes it.
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 0, 0, 0});
  CHECK(wall.starts() == std::vector<double>{0, 0, 0, 100, 130, 150});
}

TEST_CASE("gaps are between the items of a column, wider between data items") {
  Wall wall({40, 50, 60, 10, 30}, {.lanes = 2, .gap = 4, .dataGap = 6});
  // The first and the last are the header and the footer.
  wall.items[0] = {40, 2, false};
  wall.items[4] = {30, 2, false};
  wall.masonry.reset(5);
  wall.place();
  CHECK(wall.starts() == std::vector<double>{0, 44, 44, 104, 118});
  CHECK(wall.masonry.length() == 148);
}

TEST_CASE("a shown item keeps its column when lengths change, and only its column moves") {
  Wall wall({50, 100, 70, 40, 40, 40});
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 0, 2, 0});
  wall.show(0, 5);
  wall.set(0, 200);
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 0, 2, 0});
  CHECK(wall.starts() == std::vector<double>{0, 0, 0, 200, 70, 240});
}

TEST_CASE("an item nobody saw is placed again, so the columns stay even") {
  Wall wall({50, 100, 70, 40, 40, 40});
  wall.show(0, 2);
  wall.set(0, 200);
  CHECK(wall.lanes() == std::vector<int>{0, 1, 2, 2, 1, 2});
}

TEST_CASE("the order lengths arrive in does not matter while nothing shows") {
  std::mt19937 random(7);
  std::vector<double> lengths;
  for (int i = 0; i < 60; i++) lengths.push_back(20 + static_cast<double>(random() % 180));
  const Wall known(lengths);
  Wall learns(std::vector<double>(60, 90));
  std::vector<int> order(60);
  for (int i = 0; i < 60; i++) order[i] = i;
  std::shuffle(order.begin(), order.end(), random);
  for (int i : order) learns.set(i, lengths[i]);
  CHECK(learns.lanes() == known.lanes());
  CHECK(learns.starts() == known.starts());
}

TEST_CASE("items that come, leave and move take their columns along") {
  Wall wall({50, 100, 70, 40, 40, 40});
  wall.show(0, 5);
  wall.items.insert(wall.items.begin() + 1, {30.0});
  wall.masonry.insert(1, 1);
  wall.place();
  CHECK(wall.lanes() == std::vector<int>{0, 1, 1, 2, 0, 2, 0});
  wall.show(1, 1);
  wall.items.erase(wall.items.begin());
  wall.masonry.erase(0, 1);
  wall.place();
  CHECK(wall.lanes() == std::vector<int>{1, 1, 2, 0, 2, 0});
  std::rotate(wall.items.begin(), wall.items.begin() + 1, wall.items.begin() + 3);
  wall.masonry.move(0, 2);
  wall.place();
  CHECK(wall.lanes() == std::vector<int>{1, 2, 1, 0, 2, 0});
}

TEST_CASE("another number of columns places everything again") {
  Wall wall({50, 100, 70, 40});
  wall.show(0, 3);
  wall.masonry.configure({.lanes = 2});
  wall.place();
  CHECK(wall.lanes() == std::vector<int>{0, 1, 0, 1});
}

TEST_CASE("random walls: no overlap, no hole, and a search finds what is there") {
  std::mt19937 random(11);
  const auto pick = [&](int n) { return static_cast<int>(random() % static_cast<unsigned>(n)); };
  for (int round = 0; round < 40; round++) {
    const int lanes = 2 + pick(3);
    std::vector<double> lengths(static_cast<size_t>(5 + pick(60)), 80);
    Wall wall(lengths, {.lanes = lanes, .inTurn = pick(4) == 0, .gap = 5});
    for (auto& item : wall.items) item.span = pick(6) == 0 ? lanes : pick(5) == 0 ? 2 : 1;
    wall.masonry.reset(static_cast<int>(wall.items.size()));
    wall.place();
    for (int step = 0; step < 12; step++) {
      const int count = wall.masonry.count();
      const int first = pick(count);
      const int last = std::min(count - 1, first + pick(9));
      wall.show(first, last);
      std::vector<int> kept;
      for (int i = first; i <= last; i++) kept.push_back(wall.masonry.lane(i));
      wall.set(pick(count), 20 + pick(200));
      for (int i = first; i <= last; i++) CHECK(wall.masonry.lane(i) == kept[i - first]);
      wall.checkPlaces(5);
      const double from = pick(static_cast<int>(wall.masonry.length()) + 1);
      const double to = from + 300;
      std::vector<int> there;
      int past = count - 1;
      double end = 0;
      for (int i = count - 1; i >= 0; i--) {
        const double start = wall.masonry.start(i);
        end = std::max(end, start + wall.items[i].length);
        if (start < to && start + wall.items[i].length > from) there.insert(there.begin(), i);
        if (start + wall.items[i].length > from) past = i;
      }
      CHECK(wall.masonry.between(from, to) == there);
      CHECK(wall.masonry.firstPast(from) == past);
      CHECK(wall.masonry.length() == doctest::Approx(end));
    }
  }
}
