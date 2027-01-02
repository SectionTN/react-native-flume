#pragma once

#include <algorithm>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <span>
#include <unordered_map>
#include <utility>
#include <vector>

#include "core/KeyDiff.h"
#include "core/LaneSpans.h"
#include "core/Masonry.h"

namespace flume {

struct ListLayoutConfig {
  bool horizontal = false;
  bool inverted = false;
  int lanes = 1;
  // Items keep their own length and go under the shortest column, or one column after the other. For more than one lane.
  bool masonry = false;
  bool masonryInTurn = false;
  float paddingStart = 0, paddingEnd = 0;  // along the scroll axis, at the visual top or left and bottom or right
  float keyboardRoom = 0;  // the share of paddingEnd that only makes room for the keyboard and is not content
  float paddingCrossStart = 0, paddingCrossEnd = 0;
  float estimatedItemLength = -1;  // estimatedItemSize; negative for the per-type mean
  float estimateFloor = 50;
  float pixel = 0;  // the grid an estimate lands on, 0 for none
  float separator = 0;  // the gap after every data row but the last, along the scroll axis
  float mainGap = 0;  // after every row but the last, after the separator, the header and footer included
  float gridRowGap = 0;  // after the separator of every data row but the last
  float crossGap = 0;  // between the lanes of a grid row
  float laneInsetStart = 0, laneInsetEnd = 0;  // a data row's cross insets, inside the cross padding
  bool rightToLeft = false;  // a vertical list whose starts are on the right, its first column and its insets too
  int dataStart = 0, afterData = 0;  // the items before and after the data rows: the header and the footer
  int emptyIndex = -1;  // the empty row, -1 for none
  bool pinsListHeader = false;  // the header stays at the viewport's start once the list passes it
  float separatorInsetStart = 0, separatorInsetEnd = 0;  // across the scroll axis, from the padded edges
  // startRenderingFromBottom on an upright list; short content sits at the end, sizes keep the last row in view.
  bool stackFromEnd = false;
  // contentContainerStyle flexGrow with justifyContent: short upright content sits in the middle or at the end.
  enum class Justify : uint8_t { Start, Center, End };
  Justify justify = Justify::Start;
  bool growFooter = false;  // the footer takes what the other rows leave of the viewport
  bool contentGrows = false;  // contentContainerStyle flexGrow or alignItemsAtEnd: the content box fills the viewport
};

// Percent padding is a fraction of the list width on every edge, as Yoga resolves it.
inline float paddingOf(float points, float fraction, float listWidth) {
  return points + fraction * std::max(0.f, listWidth);
}

struct ItemRect {
  double x, y, width, height;
  bool operator==(const ItemRect&) const = default;
};

struct Pinned {
  int index;
  double start;  // along the scroll axis, in content coordinates
};

struct IndexRange {
  int first;
  int last;  // inclusive; empty when first > last
  bool operator==(const IndexRange&) const = default;
};

struct LengthChange {
  double anchorMoved;   // how far the anchor's edge moved along the scroll axis
  double contentMoved;  // how far the content length moved
};

struct OffsetLanding {
  int index;  // the first item of the row that holds the offset, -1 with no rows
  double remainder;  // how far the offset is past that row's start in content order, negative inside the leading padding
  bool operator==(const OffsetLanding&) const = default;
};

// Item positions along the scroll axis from measured lengths and per-type estimates, in the platform units: points on iOS, px on Android.
class ListLayout {
 public:
  using TypeOf = std::function<int(int index)>;

  void configure(const ListLayoutConfig& config, LaneSpans spans);
  // The data rows that draw no separator after them, ascending. Set before the apply of the data they belong to.
  void setBreaks(std::vector<int> breaks);
  const std::vector<int>& breaks() const { return breaks_; }
  // The lengths the app gave its data rows, by data index and negative for one to measure. The next reset or apply takes them
  // with the rows they belong to. When only they changed, takeKnown does, and says whether a row has another length.
  void setKnown(std::vector<float> lengths) { known_ = std::move(lengths); }
  bool takeKnown();
  void reset(int count, const TypeOf& typeOf);
  // Returns the changed items whose type changed (they need a reload). The spans are the new data's.
  std::vector<int> apply(const ListOps& ops, int count, const TypeOf& typeOf, LaneSpans spans);
  // The anchor's move is its top edge's, or its bottom edge's when inverted. ahead is a length with the content the next
  // apply brings.
  LengthChange setLength(int index, float length, int anchor, float viewportLength = 0, bool ahead = false);
  // Many at once, which a masonry list places once.
  LengthChange setLengths(std::span<const std::pair<int, float>> lengths, int anchor, float viewportLength, bool ahead = false);
  // What setLengths would answer, without taking the lengths. The content's move leaves out new estimates.
  LengthChange changeWith(std::span<const std::pair<int, float>> lengths, int anchor, float viewportLength) const;
  // Position and length pairs, with no anchor. Skips a position out of range and an unchanged measured length, returns how many changed.
  // The estimates up to laidOut stay, as the rows on screen were laid out at them.
  // Views holds the whole px each row takes on screen, where that is not its length.
  int setLengths(const int* indices, const float* lengths, int size, int laidOut = -1, const int* views = nullptr);
  // An item that measured its estimate, give or take slop. It counts as measured and nothing moves.
  void confirm(int index, float length, float slop);
  // The items on screen of a masonry list, which keep their columns from now on. place tells it too.
  void show(int first, int last);
  // What the user sees of a masonry list, before rows change. Nothing above it then moves a column on the screen. Nothing with no
  // length, for a list that does not hold the rows it shows.
  void see(double start, double end, float viewportLength);
  // Whether an item keeps its start while others change, as they all do when nobody said what shows.
  bool stays(int index) const { return !walls() || masonry().stays(index); }
  // The items to measure before one shows at the top of a masonry list, the nearest first. See Masonry.
  std::vector<int> ahead(int index, int most) const;
  // The items before this one whose length is a guess, or from before a change.
  std::vector<int> unmeasuredBefore(int index) const;
  // The rows the platform holds frames for. They keep their estimate until they measure, since it asks nothing about a row
  // whose own length is the frame it holds.
  void place(int first, int last);
  // An offset counted from the content start in content order, which is the visual bottom when inverted.
  OffsetLanding landingAt(double contentOffset, float viewportLength) const;
  double contentStartOf(int index, float viewportLength) const;  // in content order from the content start
  // Every item no one has measured takes the mean of its type, the ones before the first measured one too. Without a
  // measured row yet, they do as soon as one is.
  void takeMeans();
  // The lengths hold as guesses until the items measure again. Without a resize, they are expected to stay.
  void invalidateLengths(bool resized = true);
  // A scroll of the user. What a row measures after the end of one is its own, and tells nothing about the others.
  void scrollBegan() { scrollEvent_ = event_; }
  void scrollEnded();
  // The rows no one measured since a resize or their new content change by as much as the ones that were.
  // So does one that left the screen before they did, as the ones shown keep the length they have. Whether any length moved.
  bool catchUp(int firstShown = 0, int lastShown = -1);
  int count() const { return static_cast<int>(items_.size()); }
  const LaneSpans& spans() const { return spans_; }
  int rowCount() const { return static_cast<int>(rows_.size()); }
  int rowOf(int index) const { return rowOf_[index]; }
  float rowLength(int row) const { return rows_[row].length; }
  // From one item's row to another's, or to the end for count(), as the views take it: each row, line and gap in whole px.
  int wholeBetween(int from, int to) const;
  // How much longer an item's row is on screen than here.
  double viewError(int index) const;
  float rowStride(int row) const;  // the row's length with the separator and the gaps after it, or an item's share of masonry
  float itemLength(int index) const { return items_[index].length; }  // its own, measured or estimated
  IndexRange itemsOfRows(int firstRow, int lastRow) const;
  bool given(int index) const { return items_[index].given; }  // its length is the app's
  bool measured(int index) const;
  bool anyRowMeasured() const { return rowMeasured_; }  // a data row, ever, so the others have a good guess
  bool fresh(int index) const;  // measured since the last resize and with the content it has
  float pixel() const { return config_.pixel > 0 ? config_.pixel : 1; }  // the grid lengths land on, whole ones without one
  const ListLayoutConfig& config() const { return config_; }
  // A masonry list with columns. Each item is a row of its own then.
  bool walls() const { return config_.masonry && config_.lanes > 1 && !config_.horizontal; }
  int dataStart() const { return config_.dataStart; }  // the first data row, after a header
  bool isData(int index) const;  // not the header, the footer or the empty row
  bool measuredWithin(float length) const;  // every row that starts in the content's first length, so nothing there is an estimate
  float estimate(int type) const;
  // Whether an unmeasured row takes a new estimate now. A placed one is held back.
  bool takesEstimate(int index);
  bool readKnown();
  void forgetPlaced();
  double contentLength(float viewportLength) const;
  // FlatList's content container: its own length, or the viewport's when the content grows. FlashList counts the space above a list that starts at the bottom.
  double contentBox(float viewportLength) const;
  // From the start of the padding to the end of it, at the bottom of a short list that sits there.
  std::pair<double, double> contentSpan(float viewportLength) const;
  float crossLength(int index, float listCrossLength) const;  // the size a cell binds at across the scroll axis
  // The same with the spans of data the layout does not have yet.
  float crossLength(int index, float listCrossLength, const LaneSpans& spans) const;
  bool mirrored() const { return config_.rightToLeft && !config_.horizontal; }
  float laneLength(float listCrossLength) const;  // one column of a grid, the whole width with one lane
  ItemRect rectOf(int index, float listCrossLength, float viewportLength) const;
  int indexAt(double offset, float viewportLength) const;
  // The item whose edge stays put while rows measure, for setLength.
  int anchorAt(double viewportStart, float viewportLength) const;
  // What stays in place while an item takes a new length: the item itself when it was empty and the content starts with it at
  // that edge, so it grows into view.
  int anchorFor(int index, double viewportStart, float viewportLength) const;
  // For a row that the start of the viewport cuts and that takes this length: how far the list scrolls with it when it is what
  // the user reads. Not at all while it fills half of the viewport or more, before and after. To its start when it covered the
  // rest of the viewport and got shorter than that. Nothing when the rows after it stay in place instead.
  // In a list anchored at its bottom, for a row that the end of the viewport cuts. Its start stays, and what is above it. It goes
  // to its start when nothing of it is left in the viewport.
  std::optional<double> readingMove(int index, float length, double viewportStart, float viewportLength) const;
  // The edge that stays in place, its bottom when inverted or stacking from the end, in content coordinates.
  double anchorEdgeOf(int index, float viewportLength) const;
  std::vector<int> itemsIn(double start, double end, float viewportLength) const;
  double emptyMinLength(float viewportLength) const;  // the viewport the padding and the other rows leave
  double growMinLength(float viewportLength) const;  // the same for a growing footer
  // The sticky row at the viewport's start, or at the end of a pinned list header.
  std::optional<Pinned> pinned(const std::vector<int>& sticky, double viewportStart, float viewportLength) const;
  // None while the header is in its place, where a scroll moves it with the rows.
  std::optional<Pinned> pinnedListHeader(double viewportStart, float viewportLength) const;
  // Relative to the item's origin: the gap after its row in content order, none after the last row.
  std::optional<ItemRect> separatorRect(int index, float listCrossLength) const;
  // Inverted or stacked from the end: the list keeps its end where it was.
  bool bottomAnchored() const { return config_.inverted || config_.stackFromEnd; }
  bool justified() const { return !config_.inverted && config_.justify != ListLayoutConfig::Justify::Start; }

 private:
  struct Item {
    int type;
    float length;
    bool measured;
    bool guessed;  // never measured, so the length is its type's estimate
    bool given = false;  // never measured, so the length is the app's
    float told = 0;  // the last length the app gave it, 0 for none
    int view = -1;  // the whole px of its view, -1 for none
    bool aged = false;  // no one measured it since its event
    int event = 0;  // the last resize or change of its content
    float before = 0;  // the length it had before that event, 0 when no one had measured it
    // Its length is no guess. One that measured keeps it while only what draws it changes.
    bool known() const { return measured || given || (!guessed && !aged); }
    int turn = 0;  // when it last measured, by turns_
    int since = 0;  // when it first had its length
    bool fresh() const { return measured && !aged; }
  };
  struct Row {
    int first;
    int count;
    float length;
  };
  struct Mean {
    double sum = 0;
    int count = 0;
  };

  Item make(int index, const TypeOf& typeOf) const;
  bool record(int index, float length, bool ahead = false);  // a measured length and its type's mean, false when nothing changed
  void settleEstimates(int laidOut = -1);  // the rows after the last measured or laid out one take their type's mean
  void spreadMeans();
  // How the rows of a type changed with an event: the new length over the one before, and the new mean.
  struct Growth {
    double share = 0;
    float mean = 0;
    size_t agree = 0;  // the rows that changed by that share
    int since = 0;  // when the first of them did
    bool fits(const Item& item) const;
  };
  using Growths = std::map<std::pair<int, int>, Growth>;  // by event and type
  // From the rows that measured since. A row can change on its own, so two have to agree.
  Growths growths(int first, int last) const;
  Growths growths() const { return growths(0, count() - 1); }
  void age(Item& item, const Growths& growths);  // for the event that comes
  float onGrid(double length) const;
  void letGo(const ListOps& ops);
  void letGo(int from);
  int spanOf(int index) const { return spans_.of(index, config_.lanes); }
  int laneOf(int index) const;  // the first lane it takes
  const Masonry& masonry() const;  // with every item placed
  void tellMasonry(int index);
  // From the start of the first item, in content order.
  double insideOf(double offset, float viewportLength) const;
  void rebuildRows();
  void updateRow(int row);
  bool gapAfter(int row) const;
  double viewLength(int row) const;
  float lineAfter(int row) const;  // the separator after the row, 0 when it has none
  double rowStart(int row) const;  // from the start of item 0, inside the padding
  double ownLength() const;  // the padding and every row
  double slack(float viewportLength) const;  // the space short content leaves above its rows: all of it at the end, half centered
  bool growsFooter() const;
  // What the other rows leave of the viewport, split evenly between the empty row and a growing footer, as two flex: 1 rows.
  double growShare(float viewportLength) const;
  double startOf(int row, float viewportLength) const;  // in content coordinates
  double anchorEdge(int row, float viewportLength) const;
  int rowAt(double offset, float viewportLength) const;  // offset in content coordinates

  ListLayoutConfig config_;
  LaneSpans spans_;
  mutable Masonry masonry_;  // each item is a row of its own then
  std::vector<int> breaks_;  // data indices
  std::vector<float> known_;  // by data index, empty without any
  bool knows_ = false;  // a row was told a length
  std::vector<Item> items_;
  std::unordered_map<int, Mean> means_;
  std::unordered_map<int, float> settled_;  // the mean each type's rows last took
  bool awaitsMeans_ = false;  // takeMeans came before any row measured
  int placedFirst_ = 0;  // from place, none once placedLast_ is before it
  int placedLast_ = -1;
  int shownFirst_ = 0;  // from show, none once shownLast_ is before it
  int shownLast_ = -1;
  int heldFirst_ = 0;  // the placed rows that a new estimate skipped, none once heldLast_ is before it
  int heldLast_ = -1;
  int event_ = 0;  // the resizes and the changes of the data
  int scrollEvent_ = 0;  // the last one before the scroll under way
  bool rowMeasured_ = false;
  int turns_ = 0;  // the lengths measured
  bool told_ = false;  // a row told how it changed since the last catchUp
  std::vector<Row> rows_;
  std::vector<int> rowOf_;
  mutable std::vector<double> starts_;  // rows_.size() + 1 prefix sums, valid up to dirtyFrom_
  float viewError_ = 0;  // the last view's whole px less its length
  mutable int dirtyFrom_ = 0;
};

}  // namespace flume
