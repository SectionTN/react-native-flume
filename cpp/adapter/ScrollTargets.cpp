#include "ScrollTargets.h"

#include <algorithm>
#include <cmath>

namespace flume {

std::optional<int> clampIndex(int index, int count) {
  if (count <= 0) return std::nullopt;
  return std::clamp(index, 0, count - 1);
}

float alignedViewportStart(float itemStart, float itemLength, float viewportLength, float viewPosition, float viewOffset,
                           bool inverted) {
  const float before = viewPosition * (viewportLength - itemLength) + viewOffset;
  if (!inverted) return itemStart - before;
  return itemStart + itemLength + before - viewportLength;
}

std::optional<int> headerOver(const std::vector<int>& sortedSticky, int target, bool inverted) {
  if (inverted) {
    const auto after = std::upper_bound(sortedSticky.begin(), sortedSticky.end(), target);
    return after == sortedSticky.end() ? std::nullopt : std::optional<int>(*after);
  }
  const auto at = std::lower_bound(sortedSticky.begin(), sortedSticky.end(), target);
  return at == sortedSticky.begin() ? std::nullopt : std::optional<int>(*(at - 1));
}

float headerLead(float headerLength, float viewPosition, bool inverted) {
  return inverted ? -viewPosition * headerLength : (1 - viewPosition) * headerLength;
}

float clampOffset(float offset, float contentLength, float boundsLength, float insetStart, float insetEnd) {
  const float low = -insetStart;
  return std::clamp(offset, low, std::max(low, contentLength - boundsLength + insetEnd));
}

float offsetAfterViewportChange(bool keepsEnd, float offset, float oldEnd, float newEnd, float low, float high) {
  return std::clamp(keepsEnd ? offset + oldEnd - newEnd : offset, low, std::max(low, high));
}

float offsetAfterLengthChange(bool following, float offset, float anchorMoved, float low, float high) {
  return following ? std::max(low, high) : offset + anchorMoved;
}

std::optional<VisualEdge> restingEdgeAt(const ListLayout& layout, float viewportStart, float viewportLength) {
  constexpr float slop = 0.5f;
  if (layout.count() == 0 || viewportLength <= 0) return std::nullopt;
  if (!layout.bottomAnchored()) {
    return viewportStart <= slop ? std::optional(VisualEdge::Top) : std::nullopt;
  }
  const bool atEnd = viewportStart + viewportLength >= layout.contentLength(viewportLength) - slop;
  return atEnd ? std::optional(VisualEdge::Bottom) : std::nullopt;
}

float keptViewportStart(float edge, float distance, bool fromEnd, float viewportLength) {
  return fromEnd ? edge + distance - viewportLength : edge - distance;
}

IndexRange landingRows(int targetRow, float viewPosition, float viewportLength, int rowCount,
                       const std::function<float(int row)>& rowLength, float lengthBefore) {
  if (rowCount <= 0) return {0, -1};
  const int target = std::clamp(targetRow, 0, rowCount - 1);
  const float room = viewportLength - rowLength(target);
  const float before = std::clamp(viewPosition * room + lengthBefore, -viewportLength, viewportLength);
  int first = target;
  float above = 0;
  const auto coverAbove = [&](float length) {
    while (first > 0 && above < length) above += rowLength(--first);
  };
  coverAbove(before);
  // The list stops at its ends, where the screen shows more rows on the other side of the target.
  const float after = room - std::min(before, above);
  int last = target;
  float below = 0;
  while (last < rowCount - 1 && below < after) below += rowLength(++last);
  coverAbove(room - below);
  return {std::max(0, first - kJumpMarginRows), std::min(rowCount - 1, last + kJumpMarginRows)};
}

IndexRange landingItems(const ListLayout& layout, int target, float viewPosition, float viewportLength,
                        float lengthBefore) {
  if (layout.count() <= 0) return {0, -1};
  target = std::clamp(target, 0, layout.count() - 1);
  const ItemRect item = layout.rectOf(target, 0, viewportLength);
  const double asked = alignedViewportStart(static_cast<float>(item.y), static_cast<float>(item.height), viewportLength,
                                            viewPosition, lengthBefore, layout.config().inverted);
  const double start = std::clamp(asked, 0.0, std::max(0.0, layout.contentLength(viewportLength) - viewportLength));
  const std::vector<int> shown = layout.itemsIn(start, start + viewportLength, viewportLength);
  const IndexRange items = shown.empty() ? IndexRange{target, target} : IndexRange{shown.front(), shown.back()};
  return {std::max(0, items.first - kJumpMarginRows), std::min(layout.count() - 1, items.last + kJumpMarginRows)};
}

IndexRange batchRows(IndexRange visible, float viewportLength, int rowCount,
                     const std::function<float(int row)>& rowLength) {
  if (rowCount <= 0) return {0, -1};
  int first = std::clamp(visible.first, 0, rowCount - 1);
  for (float covered = 0; first > 0 && covered < viewportLength;) covered += rowLength(--first);
  int last = std::clamp(visible.last, first, rowCount - 1);
  for (float covered = 0; last < rowCount - 1 && covered < viewportLength;) covered += rowLength(++last);
  return {first, last};
}

IndexRange glideWindow(IndexRange from, IndexRange landing) {
  const IndexRange span{std::min(from.first, landing.first), std::max(from.last, landing.last)};
  const int cap = std::max(kMaxJumpRows, from.last - from.first + 1 + landing.last - landing.first + 1);
  if (span.last - span.first + 1 <= cap) return span;
  if (from.first < landing.first) return {span.last - cap + 1, span.last};
  return {span.first, span.first + cap - 1};
}

bool pastJumpDistance(float distance, float viewportLength) { return distance > 2 * viewportLength; }

std::optional<float> preJumpOffset(float current, float target, float viewportLength) {
  if (!pastJumpDistance(std::abs(target - current), viewportLength)) return std::nullopt;
  return current < target ? target - viewportLength : target + viewportLength;
}

std::optional<Landing> openingLanding(int initialIndex, float viewPosition, int count) {
  if (initialIndex < 0 || count <= 0) return std::nullopt;
  if (initialIndex >= count) return Landing{count - 1, 1, true};
  return Landing{initialIndex, viewPosition, false};
}

}  // namespace flume
