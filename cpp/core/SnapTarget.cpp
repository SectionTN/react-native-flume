#include "core/SnapTarget.h"

#include <algorithm>
#include <cmath>

namespace flume {

namespace {

// A list resting on a snap point can sit a pixel off it, and one step from there still takes the next point.
constexpr double kOnPoint = 1;
constexpr int kMaxMeasuredRows = 48;  // on the way to a target, the ones nearest to it
constexpr int kMaxMeasuredWays = 3;   // how often the lengths found may make another row the target

double lastOffset(const ListLayout& layout, float viewportLength) {
  return std::max(0.0, layout.contentLength(viewportLength) - viewportLength);
}

double shiftOf(SnapAlign align, double length, float viewportLength) {
  if (align == SnapAlign::Center) return (viewportLength - length) / 2;
  return align == SnapAlign::End ? viewportLength - length : 0;
}

// Where the list may rest for one point: a single offset, or any from start to end while a longer row covers the viewport.
struct Stop {
  SnapTarget start;
  SnapTarget end;
  bool covers(double offset, double slop = 0) const {
    return end.offset > start.offset && offset >= start.offset - slop && offset <= end.offset + slop;
  }
};

Stop stopAt(double offset) { return Stop{{offset, -1}, {offset, -1}}; }

Stop stopOf(int index, SnapAlign align, const ListLayout& layout, float viewportLength) {
  const auto at = [&](SnapAlign edge) { return SnapTarget{snapOffsetOf(index, edge, layout, viewportLength), index, edge}; };
  if (layout.rowLength(layout.rowOf(index)) <= viewportLength) return Stop{at(align), at(align)};
  return Stop{at(SnapAlign::Start), at(SnapAlign::End)};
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
  double landing;
  double velocity;
  bool oneStep;  // leaves the point it starts from, where momentum may end on one
  double last;
};

// The point the list goes on to, the nearest one from a still release. Past the outer points stand the content's edges.
template <typename StopAt>
std::optional<SnapTarget> pick(const Travel& travel, int count, StopAt stopAt) {
  const double skip = travel.oneStep && travel.velocity != 0 ? kOnPoint : 0;
  const int after = firstPoint(count, [&](int i) { return stopAt(i).end.offset >= travel.origin + skip; });
  const int before = firstPoint(count, [&](int i) { return stopAt(i).start.offset > travel.origin - skip; }) - 1;
  const Stop next = after < count ? stopAt(after) : Stop{{travel.last, -1}, {travel.last, -1}};
  const Stop previous = before >= 0 ? stopAt(before) : Stop{{0, -1}, {0, -1}};
  if (travel.velocity > 0) {
    if (!next.covers(travel.origin, skip)) return next.start;
    return travel.landing <= next.end.offset ? std::nullopt : std::optional(next.end);
  }
  if (travel.velocity < 0) {
    if (!previous.covers(travel.origin, skip)) return previous.end;
    return travel.landing >= previous.start.offset ? std::nullopt : std::optional(previous.start);
  }
  if (next.covers(travel.origin)) return std::nullopt;
  return travel.origin - previous.end.offset < next.start.offset - travel.origin ? previous.end : next.start;
}

// Free past an outer point whose edge does not count, and a scroll that comes from between the points stops on it.
template <typename StopAt>
std::optional<SnapTarget> pickListed(const SnapConfig& config, const SnapRelease& release, const Travel& travel, int count,
                                     StopAt stopAt) {
  if (count > 0) {
    const SnapTarget first = stopAt(0).start;
    const SnapTarget end = stopAt(count - 1).end;
    if (!config.toEnd && travel.origin >= end.offset) {
      return release.offset >= end.offset ? std::nullopt : std::optional(end);
    }
    if (!config.toStart && travel.origin <= first.offset) {
      return release.offset <= first.offset ? std::nullopt : std::optional(first);
    }
  }
  return pick(travel, count, stopAt);
}

std::optional<SnapTarget> targetIn(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                   float viewportLength) {
  const double last = lastOffset(layout, viewportLength);
  const bool pages = config.pages();
  const bool oneStep = config.oneStep();
  const double landing = std::clamp(release.landing, 0.0, last);
  const Travel travel{oneStep ? std::clamp(release.offset, 0.0, last) : landing, landing, release.velocity, oneStep, last};
  const SnapAlign align = config.align.value_or(SnapAlign::Start);
  const auto itemAt = [&](int index) { return stopOf(index, align, layout, viewportLength); };

  if (!config.offsets.empty()) {
    const auto offsetAt = [&](int i) { return stopAt(std::clamp(config.offsets[i], 0.0, last)); };
    return pickListed(config, release, travel, static_cast<int>(config.offsets.size()), offsetAt);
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
  return pick(travel, count, [&](int i) { return stopAt(std::clamp(i * interval - shift, 0.0, last)); });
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
                                     float viewportLength, const SnapMeasure& measure) {
  if (!config.active()) return std::nullopt;
  const int from = layout.landingAt(release.offset, viewportLength).index;
  if (from < 0) return targetIn(config, release, layout, viewportLength);
  // On a copy, as better lengths move every row after them and the list shows its rows where they are.
  ListLayout ahead = layout;
  ahead.takeMeans();
  const double start = layout.contentStartOf(from, viewportLength);
  const auto pickAhead = [&] {
    const double moved = ahead.contentStartOf(from, viewportLength) - start;
    auto target = targetIn(config, {release.offset + moved, release.landing + moved, release.velocity}, ahead, viewportLength);
    if (target) target->offset -= moved;
    return target;
  };
  std::optional<SnapTarget> target = pickAhead();
  int measured = -1;
  for (int way = 0; measure && target && way < kMaxMeasuredWays; way++) {
    const double moved = ahead.contentStartOf(from, viewportLength) - start;
    const int to = target->index >= 0 ? target->index : ahead.landingAt(target->offset + moved, viewportLength).index;
    if (to < 0 || to == measured) break;
    measured = to;
    int first = std::min(ahead.rowOf(from), ahead.rowOf(to));
    int last = std::max(ahead.rowOf(from), ahead.rowOf(to));
    if (to > from) first = std::max(first, last - kMaxMeasuredRows + 1);
    if (to < from) last = std::min(last, first + kMaxMeasuredRows - 1);
    const IndexRange items = ahead.itemsOfRows(first, last);
    for (int item = items.first; item <= items.last; item++) {
      const float length = ahead.measured(item) ? -1 : measure(item);
      if (length >= 0) ahead.setLength(item, length, -1, viewportLength);
    }
    target = pickAhead();
  }
  return target;
}

double snapDistance(int index, SnapAlign align, double offset, const ListLayout& layout, float viewportLength) {
  const int from = layout.landingAt(offset, viewportLength).index;
  if (from < 0) return 0;
  ListLayout ahead = layout;
  ahead.takeMeans();
  const double moved = ahead.contentStartOf(from, viewportLength) - layout.contentStartOf(from, viewportLength);
  return snapOffsetOf(index, align, ahead, viewportLength) - offset - moved;
}

}  // namespace flume
