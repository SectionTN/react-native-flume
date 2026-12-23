#pragma once

#include <cstdint>
#include <functional>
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
  bool byInterval() const { return interval > 0 && offsets.empty() && indices.empty(); }
  bool pages() const { return paging && interval <= 0 && offsets.empty() && indices.empty(); }
  bool oneStep() const { return pages() || disableIntervalMomentum; }  // momentum never passes the next point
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
  SnapAlign align = SnapAlign::Start;  // and where, the End at the bottom of a row longer than the viewport
};

// An item's length before the list shows it, negative while nobody can tell.
using SnapMeasure = std::function<float(int index)>;

// None leaves the list to its momentum. An item no one has measured counts at the mean of its type, and the ones on the
// way at what measure answers. The offset holds for the layout as it is, from the row the release is on.
std::optional<SnapTarget> snapTarget(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                     float viewportLength, const SnapMeasure& measure = nullptr);
// The offset that places the item's row in the viewport, inside the content.
double snapOffsetOf(int index, SnapAlign align, const ListLayout& layout, float viewportLength);
// The card a list rests on and where, so the list finds it again at another size or with other snap props.
struct SnapPoint {
  int index;
  SnapAlign align = SnapAlign::Start;  // where an offset of the app put it, or the nearer edge of a row longer than the viewport
  bool padded = false;  // an offset that leaves the content's first padding in view
  double past = 0;  // from the point to the item, in intervals, or from the viewport's start when free
  bool free = false;  // on no point of the props, as a jump can leave it
};

// None past the content's edges.
std::optional<SnapPoint> snapPointAt(const SnapConfig& config, double offset, const ListLayout& layout, float viewportLength);
// From where the list is, as a row longer than the viewport may rest anywhere along it. None once the item is gone.
std::optional<double> snapPointOffset(const SnapPoint& point, const SnapConfig& config, double offset, const ListLayout& layout,
                                      float viewportLength);
// How far the item's rest is from the offset, by the lengths snapTarget goes by.
double snapDistance(int index, SnapAlign align, double offset, const ListLayout& layout, float viewportLength);

}  // namespace flume
