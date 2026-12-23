#include "core/SnapTarget.h"

#include <algorithm>
#include <array>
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

// Where the intervals count from: the first data row, as a header puts the first card in the middle.
double dataStartOf(const ListLayout& layout, float viewportLength) {
  return layout.contentStartOf(std::min(layout.dataStart(), layout.count() - 1), viewportLength);
}

// How far an item can be from the app's own numbers. Each row and gap before it was rounded to the pixel grid.
double roundedBy(int index, const ListLayout& layout) {
  return std::min(kOnPoint + index * layout.pixel(), layout.rowLength(layout.rowOf(index)) / 4.0);
}

// The first item of the row that starts nearest to a place in the content.
int itemNear(double at, const ListLayout& layout, float viewportLength) {
  const int row = layout.rowOf(layout.landingAt(at, viewportLength).index);
  const int item = layout.itemsOfRows(row, row).first;
  if (row + 1 >= layout.rowCount()) return item;
  const int next = layout.itemsOfRows(row + 1, row + 1).first;
  return at - layout.contentStartOf(item, viewportLength) <= layout.contentStartOf(next, viewportLength) - at ? item : next;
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
      const float length = ahead.fresh(item) ? -1 : measure(item);
      if (length >= 0) ahead.setLength(item, length, -1, viewportLength);
    }
    target = pickAhead();
  }
  return target;
}

std::optional<double> snapPointOffset(const SnapPoint& point, const SnapConfig& config, double offset, const ListLayout& layout,
                                      float viewportLength) {
  if (point.index < 0 || point.index >= layout.count()) return std::nullopt;
  const double start = layout.contentStartOf(point.index, viewportLength);
  const double last = lastOffset(layout, viewportLength);
  if (point.free) return std::clamp(start - point.past, 0.0, last);
  const SnapAlign align = config.align.value_or(SnapAlign::Start);
  if (config.byInterval()) {
    const double shift = shiftOf(align, config.interval, viewportLength);
    const double at = start - dataStartOf(layout, viewportLength) - point.past * config.interval;
    const double interval = std::round(at / config.interval) * config.interval;
    return std::clamp((std::abs(interval - at) <= roundedBy(point.index, layout) ? interval : at) - shift, 0.0, last);
  }
  if (!config.offsets.empty()) {
    const double lead = point.padded ? layout.contentStartOf(0, viewportLength) : 0;
    const double shift = shiftOf(point.align, layout.rowLength(layout.rowOf(point.index)), viewportLength);
    const double at = start - lead - shift;
    const auto nearer = [&](double a, double b) { return std::abs(a - at) < std::abs(b - at); };
    const double given = *std::min_element(config.offsets.begin(), config.offsets.end(), nearer);
    return std::clamp(std::abs(given - at) <= roundedBy(point.index, layout) ? given : at, 0.0, last);
  }
  const Stop stop = stopOf(point.index, align, layout, viewportLength);
  if (stop.covers(offset, kOnPoint)) return offset;
  return point.align == SnapAlign::End ? stop.end.offset : stop.start.offset;
}

namespace {

// The row that one of the snap points in the props places here.
std::optional<SnapPoint> alignedPointAt(const SnapConfig& config, double offset, const ListLayout& layout, float viewportLength) {
  const double last = lastOffset(layout, viewportLength);
  const auto near = [&](double at) { return std::abs(at - offset) <= kOnPoint; };
  // Several points can end at an edge. The first row holds the content's start, and the last one its end.
  const bool atStart = near(0);
  const bool atEnd = !atStart && near(last);
  const auto holds = [&](const SnapPoint& point) {
    return near(snapPointOffset(point, config, offset, layout, viewportLength).value_or(-INFINITY));
  };
  const SnapAlign align = config.align.value_or(SnapAlign::Start);
  if (config.byInterval()) {
    const double shift = shiftOf(align, config.interval, viewportLength);
    double number = atStart ? 0 : std::round((offset + shift) / config.interval);
    if (atEnd) number = std::ceil((last + std::max(0.0, shift) - kOnPoint) / config.interval);
    const double start = dataStartOf(layout, viewportLength) + number * config.interval;
    const int item = itemNear(start, layout, viewportLength);
    double past = (layout.contentStartOf(item, viewportLength) - start) / config.interval;
    // Less than the pixel rounding is no distance.
    if (std::abs(past - std::round(past)) * config.interval <= roundedBy(item, layout)) past = std::round(past);
    const SnapPoint point{item, align, true, past};
    return holds(point) ? std::optional(point) : std::nullopt;
  }
  const int first = layout.rowOf(layout.landingAt(offset, viewportLength).index);
  const int end = layout.rowOf(layout.landingAt(offset + viewportLength, viewportLength).index);
  // The first row in view the point holds for.
  const auto find = [&](auto pointOf) -> std::optional<SnapPoint> {
    for (int i = first; i <= end; i++) {
      const IndexRange items = layout.itemsOfRows(atEnd ? first + end - i : i, atEnd ? first + end - i : i);
      const std::optional<SnapPoint> point = pointOf(items);
      if (point && holds(*point)) return point;
    }
    return std::nullopt;
  };
  if (!config.offsets.empty()) {
    if (!atStart && !atEnd && std::none_of(config.offsets.begin(), config.offsets.end(), near)) return std::nullopt;
    std::array<std::pair<SnapAlign, bool>, 4> edges{
        {{SnapAlign::Start, true}, {SnapAlign::Start, false}, {SnapAlign::Center, false}, {SnapAlign::End, false}}};
    // The app's own alignment first, as an offset can fit the start of one card and the end of another.
    std::stable_partition(edges.begin(), edges.end(), [&](const auto& it) { return it.first == config.align; });
    for (const auto& [edge, padded] : edges) {
      if (const auto point = find([&](IndexRange items) { return std::optional(SnapPoint{items.first, edge, padded}); })) return point;
    }
    return std::nullopt;
  }
  return find([&](IndexRange items) -> std::optional<SnapPoint> {
    const auto listed = std::lower_bound(config.indices.begin(), config.indices.end(), items.first);
    const bool counts = config.indices.empty() || (listed != config.indices.end() && *listed <= items.last);
    if (!counts && !atStart && !atEnd) return std::nullopt;
    const Stop stop = stopOf(items.first, align, layout, viewportLength);
    if (!stop.covers(offset, kOnPoint)) return SnapPoint{items.first, align};
    return SnapPoint{items.first, offset - stop.start.offset <= stop.end.offset - offset ? SnapAlign::Start : SnapAlign::End};
  });
}

}  // namespace

std::optional<SnapPoint> snapPointAt(const SnapConfig& config, double offset, const ListLayout& layout, float viewportLength) {
  if (!config.active() || layout.count() == 0) return std::nullopt;
  if (offset < -kOnPoint || offset > lastOffset(layout, viewportLength) + kOnPoint) return std::nullopt;
  if (const auto point = alignedPointAt(config, offset, layout, viewportLength)) return point;
  // The first row that starts in view, or the one that covers it.
  int row = layout.rowOf(layout.landingAt(offset, viewportLength).index);
  const auto startOf = [&](int at) { return layout.contentStartOf(layout.itemsOfRows(at, at).first, viewportLength); };
  const bool cut = startOf(row) < offset - kOnPoint;
  if (cut && row + 1 < layout.rowCount() && startOf(row + 1) < offset + viewportLength) row++;
  return SnapPoint{.index = layout.itemsOfRows(row, row).first, .past = startOf(row) - offset, .free = true};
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
