#include "core/SnapTarget.h"

#include <algorithm>
#include <cmath>

namespace flume {

namespace {

// A list resting on a snap point can sit a pixel off it, and one step from there still takes the next point.
constexpr double kOnPoint = 1;

double lastOffset(const ListLayout& layout, float viewportLength) {
  return std::max(0.0, layout.contentLength(viewportLength) - viewportLength);
}

double shiftOf(SnapAlign align, double length, float viewportLength) {
  if (align == SnapAlign::Center) return (viewportLength - length) / 2;
  return align == SnapAlign::End ? viewportLength - length : 0;
}

// The first of count ascending points that holds, count when none does.
template <typename Holds>
int firstPoint(int count, Holds holds) {
  int low = 0;
  int high = count;
  while (low < high) {
    const int middle = low + (high - low) / 2;
    if (holds(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

struct Travel {
  double origin;
  double velocity;
  bool oneStep;  // leaves the point it starts from, where momentum may end on one
  double last;
};

// The point the list goes on to, the nearest one from a still release. Past the outer points stand the content's edges.
template <typename PointAt>
SnapTarget pick(const Travel& travel, int count, PointAt pointAt) {
  const double skip = travel.oneStep && travel.velocity != 0 ? kOnPoint : 0;
  const int after = firstPoint(count, [&](int i) { return pointAt(i).offset >= travel.origin + skip; });
  const int before = firstPoint(count, [&](int i) { return pointAt(i).offset > travel.origin - skip; }) - 1;
  const SnapTarget next = after < count ? pointAt(after) : SnapTarget{travel.last, -1};
  const SnapTarget previous = before >= 0 ? pointAt(before) : SnapTarget{0, -1};
  if (travel.velocity > 0) return next;
  if (travel.velocity < 0) return previous;
  return travel.origin - previous.offset < next.offset - travel.origin ? previous : next;
}

// Free past an outer point whose edge does not count, and a scroll that comes from between the points stops on it.
template <typename PointAt>
std::optional<SnapTarget> pickListed(const SnapConfig& config, const SnapRelease& release, const Travel& travel, int count,
                                     PointAt pointAt) {
  if (count > 0) {
    const SnapTarget first = pointAt(0);
    const SnapTarget end = pointAt(count - 1);
    if (!config.toEnd && travel.origin >= end.offset) {
      return release.offset >= end.offset ? std::nullopt : std::optional(end);
    }
    if (!config.toStart && travel.origin <= first.offset) {
      return release.offset <= first.offset ? std::nullopt : std::optional(first);
    }
  }
  return pick(travel, count, pointAt);
}

}  // namespace

double snapOffsetOf(int index, SnapAlign align, const ListLayout& layout, float viewportLength) {
  if (index < 0 || index >= layout.count()) return 0;
  const int row = layout.rowOf(index);
  const double last = lastOffset(layout, viewportLength);
  // The outer rows rest with the content's padding in view, so no swipe goes over the padding alone.
  if (align == SnapAlign::Start && row == 0) return 0;
  if (align == SnapAlign::End && row == layout.rowCount() - 1) return last;
  const double shift = shiftOf(align, layout.rowLength(row), viewportLength);
  return std::clamp(layout.contentStartOf(index, viewportLength) - shift, 0.0, last);
}

std::optional<SnapTarget> snapTarget(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                     float viewportLength) {
  if (!config.active()) return std::nullopt;
  const double last = lastOffset(layout, viewportLength);
  const bool pages = config.offsets.empty() && config.indices.empty() && config.interval <= 0;
  const bool oneStep = pages || config.disableIntervalMomentum;
  const double origin = std::clamp(oneStep ? release.offset : release.landing, 0.0, last);
  const Travel travel{origin, release.velocity, oneStep, last};
  const SnapAlign align = config.align.value_or(SnapAlign::Start);
  const auto itemAt = [&](int index) { return SnapTarget{snapOffsetOf(index, align, layout, viewportLength), index}; };

  if (!config.offsets.empty()) {
    const auto pointAt = [&](int i) { return SnapTarget{std::clamp(config.offsets[i], 0.0, last), -1}; };
    return pickListed(config, release, travel, static_cast<int>(config.offsets.size()), pointAt);
  }
  if (!config.indices.empty()) {
    // An index past the data has no row to snap to.
    const auto end = std::lower_bound(config.indices.begin(), config.indices.end(), layout.count());
    const int count = static_cast<int>(end - config.indices.begin());
    return pickListed(config, release, travel, count, [&](int i) { return itemAt(config.indices[i]); });
  }
  if (pages && config.align) {
    return pick(travel, layout.rowCount(), [&](int row) { return itemAt(layout.itemsOfRows(row, row).first); });
  }
  const double interval = pages ? viewportLength : config.interval;
  if (interval <= 0) return std::nullopt;
  const double shift = pages ? 0 : shiftOf(align, interval, viewportLength);
  const int count = static_cast<int>(std::ceil((last + std::max(0.0, shift)) / interval)) + 1;
  return pick(travel, count, [&](int i) { return SnapTarget{std::clamp(i * interval - shift, 0.0, last), -1}; });
}

}  // namespace flume
