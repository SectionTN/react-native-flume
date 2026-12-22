#pragma once

#include <cstdint>
#include <optional>
#include <vector>

#include "core/ListLayout.h"

namespace flume {

enum class SnapAlign : uint8_t { Start, Center, End };

// The paging and snap props. The first one set decides: offsets, indices, interval, paging.
struct SnapConfig {
  bool paging = false;  // one viewport per swipe, one row with an alignment
  double interval = 0;  // 0 for none
  std::vector<double> offsets;  // ascending
  std::vector<int> indices;  // list items, the header counted, ascending
  std::optional<SnapAlign> align;
  bool toStart = true, toEnd = true;  // whether the content's edges count beside offsets and indices
  bool disableIntervalMomentum = false;
  bool active() const { return paging || interval > 0 || !offsets.empty() || !indices.empty(); }
};

// Where the finger left the list and where its momentum would end, in content order from the content start.
struct SnapRelease {
  double offset;
  double landing;
  double velocity;  // positive toward the content end, 0 for a still release
};

struct SnapTarget {
  double offset;
  int index;  // the item it keeps aligned as rows measure, -1 for a plain offset
};

// None leaves the list to its momentum.
std::optional<SnapTarget> snapTarget(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                     float viewportLength);
// The offset that places the item's row in the viewport, inside the content.
double snapOffsetOf(int index, SnapAlign align, const ListLayout& layout, float viewportLength);

}  // namespace flume
