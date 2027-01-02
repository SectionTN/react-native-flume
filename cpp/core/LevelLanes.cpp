#include "core/LevelLanes.h"

#include <algorithm>
#include <numeric>

namespace flume {

namespace {

constexpr int kMostRounds = 200;
constexpr double kBetter = 1e-3;

// The lanes as they are, and how uneven they get when length moves from one to another.
struct Lanes {
  std::vector<double> rooms;

  // By the sum of the squares around the mean, which a move between two lanes changes by their two terms alone.
  double change(int from, int to, double length) const {
    return 2 * length * (rooms[from] - rooms[to] + length);
  }
  void move(int from, int to, double length) {
    rooms[from] += length;
    rooms[to] -= length;
  }
};

}  // namespace

std::vector<int> levelLanes(const std::vector<double>& lengths, std::vector<double> rooms, bool inOrder) {
  const int count = static_cast<int>(lengths.size());
  const int lanes = static_cast<int>(rooms.size());
  std::vector<int> at(lengths.size(), 0);
  if (lanes < 2) return at;
  const int fixed = inOrder ? std::min(count, lanes) : 0;
  Lanes sides{std::move(rooms)};
  for (int i = 0; i < fixed; i++) {
    at[i] = i;
    sides.rooms[i] -= lengths[i];
  }
  std::vector<int> order(static_cast<size_t>(count - fixed));
  std::iota(order.begin(), order.end(), fixed);
  std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return lengths[a] > lengths[b]; });
  for (int i : order) {
    at[i] = static_cast<int>(std::max_element(sides.rooms.begin(), sides.rooms.end()) - sides.rooms.begin());
    sides.rooms[at[i]] -= lengths[i];
  }
  // One item to another lane, two that change lanes, or two for one, whichever helps the most, while it helps.
  for (int round = 0; round < kMostRounds; round++) {
    double best = -kBetter;
    int moves[3] = {-1, -1, -1};
    int to = 0;
    for (int a = fixed; a < count; a++) {
      for (int lane = 0; lane < lanes; lane++) {
        if (lane == at[a]) continue;
        const double change = sides.change(at[a], lane, lengths[a]);
        if (change >= best) continue;
        best = change;
        moves[0] = a;
        moves[1] = moves[2] = -1;
        to = lane;
      }
      for (int b = fixed; b < count; b++) {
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
      for (int a = fixed; a < count; a++) {
        for (int c = a + 1; c < count; c++) {
          if (at[a] != at[c]) continue;
          for (int b = fixed; b < count; b++) {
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
    if (moves[0] < 0) break;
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
  return at;
}

}  // namespace flume
