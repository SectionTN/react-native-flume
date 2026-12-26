#include "core/LaneSpans.h"

#include <algorithm>

namespace flume {

bool LaneSpans::isFull(int index) const { return std::binary_search(full.begin(), full.end(), index); }

int LaneSpans::of(int index, int lanes) const {
  if (isFull(index)) return lanes;
  const auto it = std::lower_bound(wide.begin(), wide.end(), std::pair(index, 0));
  return it == wide.end() || it->first != index ? 1 : std::clamp(it->second, 1, lanes);
}

std::vector<std::pair<int, int>> widePairs(const std::vector<int>& flat, int count) {
  std::vector<std::pair<int, int>> out;
  for (size_t i = 0; i + 1 < flat.size(); i += 2) {
    if (flat[i] >= 0 && flat[i] < count && flat[i + 1] > 1) out.emplace_back(flat[i], flat[i + 1]);
  }
  std::sort(out.begin(), out.end());
  return out;
}

int lastRowStart(int count, int lanes, const LaneSpans& spans) {
  if (count <= 0) return 0;
  const int last = count - 1;
  lanes = std::max(lanes, 1);
  // Only the last full-width item at or before the last index decides where the last run of rows starts.
  const auto after = std::upper_bound(spans.full.begin(), spans.full.end(), last);
  int start = 0;
  if (after != spans.full.begin()) {
    const int full = *(after - 1);
    if (full == last) return last;
    start = full + 1;
  }
  if (spans.wide.empty()) return start + (last - start) / lanes * lanes;
  int used = 0;
  for (int i = start; i <= last; i++) {
    const int span = spans.of(i, lanes);
    if (used + span > lanes) {
      start = i;
      used = 0;
    }
    used += span;
  }
  return start;
}

}  // namespace flume
