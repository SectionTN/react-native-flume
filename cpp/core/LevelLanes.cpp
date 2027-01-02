#include "core/LevelLanes.h"

#include <algorithm>

namespace flume {

namespace {

constexpr int kMostRounds = 200;
constexpr double kBetter = 1e-3;
// What each gap can take without anyone seeing it.
constexpr double kGoodGap = 0.5;
// From each lane, the last ones that can change lanes first. The order of those before them stays right.
constexpr int kLastItems = 4;

// The lanes as they are, and how uneven they get when length moves from one to another.
struct Lanes {
  std::vector<double> rooms;
  std::vector<int> at;

  // By the sum of the squares around the mean, which a move between two lanes changes by their two terms alone.
  double change(int from, int to, double length) const {
    return 2 * length * (rooms[from] - rooms[to] + length);
  }
  void move(int from, int to, double length) {
    rooms[from] += length;
    rooms[to] -= length;
  }
  // The most that one gap has to take. A lane with a single tall item has only one or two.
  double most(int more) const {
    const double least = *std::min_element(rooms.begin(), rooms.end());
    double out = 0;
    for (size_t lane = 0; lane < rooms.size(); lane++) {
      const auto gaps = std::count(at.begin(), at.end(), static_cast<int>(lane)) + more;
      out = std::max(out, (rooms[lane] - least) / static_cast<double>(std::max<long>(1, static_cast<long>(gaps))));
    }
    return out;
  }
};

// One item to another lane, two that change lanes, or two for one, whichever helps the most, while it helps.
void even(Lanes& sides, const std::vector<double>& lengths, int first) {
  std::vector<int>& at = sides.at;
  const int count = static_cast<int>(lengths.size());
  const int lanes = static_cast<int>(sides.rooms.size());
  for (int round = 0; round < kMostRounds; round++) {
    double best = -kBetter;
    int moves[3] = {-1, -1, -1};
    int to = 0;
    for (int a = first; a < count; a++) {
      for (int lane = 0; lane < lanes; lane++) {
        if (lane == at[a]) continue;
        const double change = sides.change(at[a], lane, lengths[a]);
        if (change >= best) continue;
        best = change;
        moves[0] = a;
        moves[1] = moves[2] = -1;
        to = lane;
      }
      for (int b = first; b < count; b++) {
        if (at[a] == at[b]) continue;
        const double change = sides.change(at[a], at[b], lengths[a] - lengths[b]);
        if (change >= best) continue;
        best = change;
        moves[0] = a;
        moves[1] = -1;
        moves[2] = b;
        to = at[b];
      }
    }
    if (moves[0] < 0) {
      for (int a = first; a < count; a++) {
        for (int c = a + 1; c < count; c++) {
          if (at[a] != at[c]) continue;
          for (int b = first; b < count; b++) {
            if (at[a] == at[b]) continue;
            const double change = sides.change(at[a], at[b], lengths[a] + lengths[c] - lengths[b]);
            if (change >= best) continue;
            best = change;
            moves[0] = a;
            moves[1] = c;
            moves[2] = b;
            to = at[b];
          }
        }
      }
    }
    if (moves[0] < 0) return;
    const int from = at[moves[0]];
    for (int k : {moves[0], moves[1]}) {
      if (k < 0) continue;
      sides.move(from, to, lengths[k]);
      at[k] = to;
    }
    if (moves[2] >= 0) {
      sides.move(to, from, lengths[moves[2]]);
      at[moves[2]] = from;
    }
  }
}

}  // namespace

std::vector<int> levelLanes(const std::vector<double>& lengths, std::vector<double> starts, std::vector<double> rooms, bool inOrder) {
  const int count = static_cast<int>(lengths.size());
  const int lanes = static_cast<int>(rooms.size());
  Lanes sides{std::move(rooms), std::vector<int>(lengths.size(), 0)};
  if (lanes < 2) return sides.at;
  const int fixed = inOrder ? std::min(count, lanes) : 0;
  // Each to the lane that ends first, as in the rest of the list.
  for (int i = 0; i < count; i++) {
    const int lane = i < fixed ? i : static_cast<int>(std::min_element(starts.begin(), starts.end()) - starts.begin());
    sides.at[i] = lane;
    sides.rooms[lane] -= lengths[i];
    starts[lane] += lengths[i];
  }
  // At the top of a list nothing is over the first one.
  const int more = inOrder ? 0 : 1;
  Lanes best = sides;
  for (int last = kLastItems * lanes; best.most(more) > kGoodGap; last *= 2) {
    const int first = std::max(fixed, count - last);
    Lanes next = sides;
    even(next, lengths, first);
    if (next.most(more) < best.most(more)) best = std::move(next);
    if (first == fixed) break;
  }
  return best.at;
}

}  // namespace flume
