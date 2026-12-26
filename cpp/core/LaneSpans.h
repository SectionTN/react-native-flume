#pragma once

#include <utility>
#include <vector>

namespace flume {

// The lanes each item of a grid takes: the items that take all of them, and the others that take more than one. Both ascending.
struct LaneSpans {
  std::vector<int> full;
  std::vector<std::pair<int, int>> wide;  // index and span

  LaneSpans() = default;
  LaneSpans(std::vector<int> full, std::vector<std::pair<int, int>> wide = {})
      : full(std::move(full)), wide(std::move(wide)) {}
  bool operator==(const LaneSpans&) const = default;

  bool isFull(int index) const;
  int of(int index, int lanes) const;  // 1 to lanes
};

// The pairs JS sends as one flat list, ascending by index, without the ones out of range.
std::vector<std::pair<int, int>> widePairs(const std::vector<int>& flat, int count);

// The first index of the last grid row, whose items draw no separator.
int lastRowStart(int count, int lanes, const LaneSpans& spans);

}  // namespace flume
