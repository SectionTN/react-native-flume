#pragma once

#include <optional>
#include <utility>

#include "core/ListLayout.h"

namespace flume {

// What the list shows of its content, in the layout's units.
struct LayoutWindow {
  double start = 0;  // along the scroll axis, in content coordinates
  float length = 0;  // between the view's insets, none before the first layout
  float cross = 0;
  float scale = 1;   // the layout's units in a point
  float before = 0;  // the view's insets on both sides of it, iOS only
  float after = 0;
  // Android's views are whole px and the lengths here are not. How far the reported offset is ahead, what the screen can still scroll
  // and the first and last data row in view, for the ones the view tells.
  double ahead = 0;
  double left = -1;
  std::optional<std::pair<int, int>> rows;
};

// What JS is told about a list, in points and from the content's start, which is the visual bottom of an inverted list.
struct LayoutReading {
  double offset;     // how far the list has scrolled, as onScroll reports it
  double length;     // of the whole view along the scroll axis
  double cross;      // and across it
  double content;    // the content's length, as onScroll reports it
  double fromStart;  // what is left to scroll to each end
  double fromEnd;
  double firstItem;  // where the first data row starts, after the padding and the header
  double items;      // the data rows' length, and their width inside the padding
  double itemsCross;
  int first;  // the data rows in view, -1 for none
  int last;
};

LayoutReading readLayout(const ListLayout& layout, const LayoutWindow& window);

// A data row's place from where the first one starts, as FlashList and LegendList count it. Nothing out of range.
std::optional<ItemRect> readRow(const ListLayout& layout, const LayoutWindow& window, int index);

}  // namespace flume
