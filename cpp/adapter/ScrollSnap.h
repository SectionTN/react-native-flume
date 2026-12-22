#pragma once

#include <optional>

#include "core/SnapTarget.h"

namespace flume {

// The scroll view along the scroll axis, with the insets the list rests in.
struct ScrollBox {
  double length;
  double insetStart = 0;
  double insetEnd = 0;
  bool inverted = false;
};

// Where the list comes to rest after a release given in content offsets. None leaves it to UIScrollView.
std::optional<SnapTarget> scrollSnap(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                     const ScrollBox& box, const SnapMeasure& measure = nullptr);
// Whether UIScrollView's own pager turns the same pages from here, a page further each way included.
bool pagesAsScrollView(const SnapConfig& config, double offset, const ListLayout& layout, const ScrollBox& box);
// The content offset that keeps the item aligned.
double scrollSnapOffsetOf(int index, SnapAlign align, const ListLayout& layout, const ScrollBox& box);

}  // namespace flume
