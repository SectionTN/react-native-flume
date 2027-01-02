#pragma once

#include <cstdint>
#include <functional>
#include <optional>
#include <vector>

#include "core/ListLayout.h"

namespace flume {

enum class VisualEdge { Top, Bottom };  // the left and right edges of a horizontal list

constexpr int kJumpMarginRows = 2;
constexpr int kMaxJumpRows = 48;
constexpr int64_t kJumpWaitMs = 1000;  // how long a jump waits for its React rows to render

std::optional<int> clampIndex(int index, int count);
// Where the viewport starts so the item sits as FlatList's scrollToIndex places it, viewPosition in content order.
float alignedViewportStart(float itemStart, float itemLength, float viewportLength, float viewPosition, float viewOffset,
                           bool inverted);
// The sticky row that covers the top of the list with the target in view: the one before it, or after it when inverted.
std::optional<int> headerOver(const std::vector<int>& sortedSticky, int target, bool inverted);
// The view offset that places an item in the area a pinned header of this length leaves free.
float headerLead(float headerLength, float viewPosition, bool inverted);
// UIScrollView's range, from the start inset to the content end past the end inset.
float clampOffset(float offset, float contentLength, float boundsLength, float insetStart, float insetEnd);
// After the viewport's end moves (a resize or an end inset), a list anchored at its end keeps that end in place.
float offsetAfterViewportChange(bool keepsEnd, float offset, float oldEnd, float newEnd, float low, float high);
// The offset after a row's new length: the anchor's move, or the content end while the list follows it.
float offsetAfterLengthChange(bool following, float offset, float anchorMoved, float low, float high);
// The edge a list rests at (the top, the bottom when inverted or stacked) when the viewport sits on it, else none.
std::optional<VisualEdge> restingEdgeAt(const ListLayout& layout, float viewportStart, float viewportLength);
// Where the viewport starts so an anchor edge keeps its distance from the viewport start, or from its end.
float keptViewportStart(float edge, float distance, bool fromEnd, float viewportLength);
// The rows a landing shows, two past each side; rowLength may measure the row it is asked for. lengthBefore is the room a
// view offset and a header keep before the target.
IndexRange landingRows(int targetRow, float viewPosition, float viewportLength, int rowCount,
                       const std::function<float(int row)>& rowLength, float lengthBefore = 0);
// The same for a masonry list, where the columns are not level: the items whose places are on the screen.
IndexRange landingItems(const ListLayout& layout, int target, float viewPosition, float viewportLength,
                        float lengthBefore = 0);
// The rows a batch can bring into view, one viewport past each edge of the visible rows; rowLength may measure the row.
IndexRange batchRows(IndexRange visible, float viewportLength, int rowCount,
                     const std::function<float(int row)>& rowLength);
// An animated scroll's rows from where it starts to its landing; past the cap, the rows nearest the landing. The cap has
// room for both screens.
IndexRange glideWindow(IndexRange from, IndexRange landing);
// A distance past two viewports, where an animated scroll jumps before it glides.
bool pastJumpDistance(float distance, float viewportLength);
// Past two viewports an animated scroll first jumps to one viewport before its target.
std::optional<float> preJumpOffset(float current, float target, float viewportLength);

struct Landing {
  int index;
  float viewPosition;
  bool contentEnd;
  bool operator==(const Landing&) const = default;
};

// FlatList's initialScrollIndex: none while negative or empty; past the data, the content end.
std::optional<Landing> openingLanding(int initialIndex, float viewPosition, int count);

}  // namespace flume
