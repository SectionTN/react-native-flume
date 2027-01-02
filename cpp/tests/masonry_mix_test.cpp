#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <map>
#include <random>
#include <set>

#include "core/ListLayout.h"

using namespace flume;

namespace {

constexpr float kView = 800;
constexpr float kAround = 300;
constexpr double kMostRoom = 4;  // in a gap, where the lanes come out even

struct Row {
  int id;
  float real;
};

// A masonry list that scrolls while rows draw late, come, go, move and grow, with a frame after each change.
struct Mix {
  std::mt19937 random;
  int lanes = 2 + pick(3);
  int next = 0;
  float gap = static_cast<float>(pick(2) * 8);
  std::vector<Row> rows;
  ListLayout layout;
  double offset = 0;
  std::set<int> drawn;

  explicit Mix(unsigned seed) : random(seed) {
    const int count = 30 + pick(500);
    for (int i = 0; i < count; i++) rows.push_back(make());
    ListLayoutConfig config;
    config.lanes = lanes;
    config.masonry = true;
    config.gridRowGap = gap;
    config.estimatedItemLength = static_cast<float>(50 + pick(200));
    layout.configure(config, LaneSpans{});
    layout.reset(count, [](int) { return 0; });
    frame();
  }
  int pick(int n) { return static_cast<int>(random() % static_cast<unsigned>(std::max(1, n))); }
  int size() const { return static_cast<int>(rows.size()); }
  Row make() { return {next++, static_cast<float>(pick(40) == 0 ? 900 + pick(900) : 40 + pick(200))}; }
  ItemRect rect(int index) const { return layout.rectOf(index, 400, kView); }
  std::vector<int> seen() const { return layout.itemsIn(offset, offset + kView, kView); }
  std::vector<int> around() const { return layout.itemsIn(offset - kAround, offset + kView + kAround, kView); }
  void frame() {
    offset = std::clamp(offset, 0.0, std::max(0.0, layout.contentLength(kView) - kView));
    const auto bound = around();
    if (bound.empty()) return;
    layout.place(*std::min_element(bound.begin(), bound.end()), *std::max_element(bound.begin(), bound.end()));
    layout.see(offset, offset + kView, kView);
    drawn.clear();
    for (int i : seen()) {
      if (layout.measured(i)) drawn.insert(rows[i].id);
    }
  }
  void scroll() {
    offset += pick(2) == 0 ? pick(700) : -pick(500);
    if (pick(25) == 0) offset = rect(pick(size())).y;
    frame();
  }
  void give(const std::vector<std::pair<int, float>>& lengths) {
    if (!lengths.empty()) offset += layout.setLengths(lengths, layout.anchorAt(offset, kView), kView).anchorMoved;
  }
  // The row that the list holds stays where it is.
  void apply(const ListOps& ops, int held, double y) {
    layout.apply(ops, size(), [](int) { return 0; }, LaneSpans{});
    for (int i = 0; i < size(); i++) {
      if (rows[i].id == held) offset += rect(i).y - y;
    }
  }
  // One change, and the indices it touched.
  std::vector<int> change(int first, int last, int& moved) {
    const int low = std::max(0, first - 100);
    const int high = std::min(size(), last + 40);
    const auto near = [&] { return pick(4) == 0 ? pick(size()) : low + pick(high - low); };
    int held = -1;
    for (int i : seen()) {
      if (layout.stays(i) && (held < 0 || i < held)) held = i;
    }
    const int id = held < 0 ? -1 : rows[held].id;
    const double y = held < 0 ? 0 : rect(held).y;
    const int what = pick(8);
    const int at = near();
    std::vector<std::pair<int, float>> lengths;
    std::vector<int> touched;
    if (what <= 4) {
      if (what == 4) {
        rows[at].real = static_cast<float>(40 + pick(400));
        if (layout.measured(at)) lengths.emplace_back(at, rows[at].real);
      } else {
        std::vector<int> late = layout.ahead(first, pick(20));
        for (int i : around()) {
          if (!layout.measured(i) && pick(3) != 0 && std::find(late.begin(), late.end(), i) == late.end()) late.push_back(i);
        }
        std::shuffle(late.begin(), late.end(), random);
        for (int i : late) lengths.emplace_back(i, rows[i].real);
      }
      for (const auto& [index, length] : lengths) touched.push_back(index);
      give(lengths);
      return touched;
    }
    ListOps ops;
    if (what == 5) {
      const int count = 1 + pick(pick(3) == 0 ? 25 : 3);
      for (int k = 0; k < count; k++) rows.insert(rows.begin() + at, make());
      ops.inserted = {{at, count}};
      touched = {at};
    } else if (what == 6) {
      const int count = std::min(1 + pick(pick(3) == 0 ? 25 : 3), size() - at);
      rows.erase(rows.begin() + at, rows.begin() + at + count);
      ops.removed = {{at, count}};
      touched = {at + count - 1};
    } else {
      const int to = near();
      if (at == to) return {};
      const Row row = rows[at];
      rows.erase(rows.begin() + at);
      rows.insert(rows.begin() + to, row);
      ops.moved = {{at, to}};
      moved = row.id;
      touched = {at, to};
    }
    apply(ops, id, y);
    return touched;
  }
};

}  // namespace

TEST_CASE("masonry mix: rows never overlap or leave a hole, a drawn one keeps its column, and changes above the screen move none") {
  int changesAbove = 0;
  for (unsigned seed = 1; seed <= 80; seed++) {
    CAPTURE(seed);
    Mix mix(seed);
    for (int step = 0; step < 120 && mix.size() > 30; step++) {
      CAPTURE(step);
      if (mix.pick(3) != 0) mix.scroll();
      const auto view = mix.seen();
      if (view.empty()) continue;
      const auto [first, last] = std::minmax_element(view.begin(), view.end());
      std::map<int, ItemRect> before;
      for (int i : view) {
        if (mix.drawn.count(mix.rows[i].id) > 0) before[mix.rows[i].id] = mix.rect(i);
      }
      int moved = -1;
      const std::vector<int> touched = mix.change(*first, *last, moved);
      // An empty row between two drawn ones has to move one of them, and a few rows at the top cannot make up for a change.
      const bool above = before.size() == view.size() && *first > 30 * mix.lanes && std::all_of(touched.begin(), touched.end(), [&](int i) { return i < *first; });
      changesAbove += above && !touched.empty();
      double least = 1e12;
      double most = -1e12;
      int columns = 0;
      int overlaps = 0;
      int holes = 0;
      const auto shown = mix.seen();
      bool all = std::all_of(shown.begin(), shown.end(), [&](int i) { return mix.layout.measured(i); });
      // Close to the top the columns wait for the lengths of the rows over the screen, and move once.
      for (int i = 0; i < std::min(*last, mix.size()) && *first <= 30 * mix.lanes; i++) all = all && mix.layout.measured(i);
      const int from = std::max(0, *first - 60);
      const int to = std::min(mix.size(), *last + 60);
      std::vector<double> ends(static_cast<size_t>(mix.lanes), -1e12);
      for (int i = from; i < to; i++) {
        const ItemRect at = mix.rect(i);
        double& end = ends[static_cast<size_t>(std::lround(at.x * static_cast<float>(mix.lanes) / 400))];
        overlaps += at.y < end - 0.1;
        holes += all && end > -1e12 && at.y > mix.offset && at.y < mix.offset + kView && at.y - end > mix.gap + kMostRoom + 0.1;
        end = at.y + at.height;
      }
      for (int i = 0; i < mix.size(); i++) {
        const auto was = before.find(mix.rows[i].id);
        if (was == before.end() || was->first == moved) continue;
        columns += std::fabs(mix.rect(i).x - was->second.x) > 1;
        least = std::min(least, mix.rect(i).y - was->second.y);
        most = std::max(most, mix.rect(i).y - was->second.y);
      }
      CHECK(overlaps == 0);
      CHECK(holes == 0);
      CHECK(columns == 0);
      if (above && !touched.empty()) CHECK(most - least < 1);
      mix.frame();
    }
  }
  CHECK(changesAbove > 300);
}
