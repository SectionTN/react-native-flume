#include "core/LayoutReading.h"

#include <algorithm>
#include <cmath>

namespace flume {

namespace {

struct Span {
  double start;
  double end;
};

// A row from the content's start, in the layout's units.
Span spanOf(const ListLayout& layout, const LayoutWindow& window, int position) {
  const ItemRect rect = layout.rectOf(position, window.cross, window.length);
  const bool horizontal = layout.config().horizontal;
  const double start = horizontal ? rect.x : rect.y;
  const double length = horizontal ? rect.width : rect.height;
  if (!layout.config().inverted) return {start, start + length};
  const double end = layout.contentLength(window.length) - start;
  return {end - length, end};
}

// Where the content ends, before its padding. Short content can end before the viewport does.
double contentEnd(const ListLayout& layout, const LayoutWindow& window) {
  const ListLayoutConfig& config = layout.config();
  const auto [first, last] = layout.contentSpan(window.length);
  if (config.inverted) return layout.contentLength(window.length) - first - config.paddingStart;
  return last - (config.paddingEnd - config.keyboardRoom);
}

// With no rows, where the first one would go.
double firstRowStart(const ListLayout& layout, const LayoutWindow& window) {
  const int first = layout.config().dataStart;
  return first < layout.count() ? spanOf(layout, window, first).start : contentEnd(layout, window);
}

bool isRow(const ListLayout& layout, int position) {
  const ListLayoutConfig& config = layout.config();
  return position >= config.dataStart && position < layout.count() - config.afterData && position != config.emptyIndex;
}

// The first and the last data row in view, -1 for none.
std::pair<int, int> rowsInView(const ListLayout& layout, const LayoutWindow& window) {
  const ListLayoutConfig& config = layout.config();
  int first = -1;
  int last = -1;
  for (const int position : layout.itemsIn(window.start, window.start + window.length, window.length)) {
    if (!isRow(layout, position)) continue;
    // As viewability counts it, without the gap after the row and without a fraction of a point or a pixel.
    const ItemRect rect = layout.rectOf(position, window.cross, window.length);
    const double top = std::floor((config.horizontal ? rect.x : rect.y) - window.start);
    const double bottom = std::floor(top + (config.horizontal ? rect.width : rect.height));
    if (bottom <= 0 || top >= window.length) continue;
    const int index = position - config.dataStart;
    first = first < 0 ? index : std::min(first, index);
    last = std::max(last, index);
  }
  return {first, last};
}

}  // namespace

LayoutReading readLayout(const ListLayout& layout, const LayoutWindow& window) {
  const ListLayoutConfig& config = layout.config();
  const double below = layout.contentLength(window.length) - window.length - window.start;
  const double fromStart = (config.inverted ? below : window.start) + window.ahead;
  const double toLast = window.left >= 0 ? window.left : (config.inverted ? window.start : below) - window.ahead;
  const double fromEnd = toLast - config.keyboardRoom;  // FlatList's content length does not count it
  const auto [first, last] = window.rows ? *window.rows : rowsInView(layout, window);
  const double start = firstRowStart(layout, window);
  const int footer = layout.count() - config.afterData;
  const double end = !isRow(layout, config.dataStart) ? start
                     : config.afterData > 0           ? spanOf(layout, window, footer).start - config.mainGap
                                                      : contentEnd(layout, window);
  const double scale = window.scale;
  LayoutReading reading;
  reading.offset = (fromStart - (config.inverted ? window.after : window.before)) / scale;
  reading.length = (window.length + window.before + window.after) / scale;
  reading.cross = window.cross / scale;
  reading.content = layout.contentBox(window.length) / scale;
  reading.fromStart = fromStart / scale;
  reading.fromEnd = std::max(0.0, fromEnd) / scale;
  reading.firstItem = start / scale;
  reading.items = std::max(0.0, end - start) / scale;
  reading.itemsCross = std::max(0.f, window.cross - config.paddingCrossStart - config.paddingCrossEnd) / scale;
  reading.first = first;
  reading.last = last;
  return reading;
}

std::optional<ItemRect> readRow(const ListLayout& layout, const LayoutWindow& window, int index) {
  const ListLayoutConfig& config = layout.config();
  if (index < 0 || index >= layout.count() || !isRow(layout, config.dataStart + index)) return std::nullopt;
  const int position = config.dataStart + index;
  const ItemRect rect = layout.rectOf(position, window.cross, window.length);
  const double main = (spanOf(layout, window, position).start - firstRowStart(layout, window)) / window.scale;
  const bool turned = config.rightToLeft && !config.horizontal;
  const float before = turned ? config.paddingCrossEnd : config.paddingCrossStart;
  const double cross = ((config.horizontal ? rect.y : rect.x) - before) / window.scale;
  return ItemRect{config.horizontal ? main : cross, config.horizontal ? cross : main, rect.width / window.scale,
                  rect.height / window.scale};
}

}  // namespace flume
