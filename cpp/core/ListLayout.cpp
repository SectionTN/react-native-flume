#include "core/ListLayout.h"

#include <algorithm>
#include <cmath>
#include <tuple>

namespace flume {

namespace {

// A row edge within half a point of the viewport's edge counts as on it.
constexpr float kEdgeSlop = 0.5f;
// A mean that moved by less is not worth a pass over every row.
constexpr float kSettledShare = 0.01f;
// Of the floor, the least a mean gives, so rows that measure near nothing do not put a whole list on one screen.
constexpr float kLeastEstimateShare = 1.0f / 3;
// Of the floor, the most a masonry list adds to a gap so that its columns end level: 4 points, as the floor is 50.
constexpr double kMostRoomShare = 0.08;
// Rows whose lengths changed by the same share, give or take a rounded length.
constexpr double kSameGrowthShare = 0.05;
constexpr int kFewRows = 4;  // in each lane

}  // namespace

void ListLayout::configure(const ListLayoutConfig& config, LaneSpans spans) {
  const bool newEstimate =
      config.estimatedItemLength != config_.estimatedItemLength || config.estimateFloor != config_.estimateFloor;
  config_ = config;
  config_.lanes = std::max(1, config.lanes);
  spans_ = std::move(spans);
  // An item that never measured takes the new estimate, as one made now would.
  if (newEstimate) {
    for (auto& item : items_) {
      if (item.measured || item.given) continue;
      item.length = estimate(item.type);
      item.guessed = true;
      item.aged = false;
    }
  }
  rebuildRows();
}

void ListLayout::setBreaks(std::vector<int> breaks) {
  if (breaks == breaks_) return;
  breaks_ = std::move(breaks);
  dirtyFrom_ = 0;
}

ListLayout::Item ListLayout::make(int index, const TypeOf& typeOf) const {
  const int type = typeOf(index);
  return Item{type, estimate(type), false, true};
}

void ListLayout::reset(int count, const TypeOf& typeOf) {
  awaitsMeans_ = told_ = false;
  forgetPlaced();
  if (walls()) masonry_.reset(std::max(0, count));
  items_.clear();
  settled_.clear();
  items_.reserve(std::max(0, count));
  for (int i = 0; i < count; i++) items_.push_back(make(i, typeOf));
  readKnown();
  rebuildRows();
}

std::vector<int> ListLayout::apply(const ListOps& ops, int count, const TypeOf& typeOf, LaneSpans spans) {
  if (ops.reset) {
    reset(count, typeOf);
    return {};
  }
  forgetPlaced();
  spans_ = std::move(spans);
  letGo(ops);
  for (const auto& range : ops.removed) {
    if (range.index < 0 || range.index + range.count > this->count()) continue;
    items_.erase(items_.begin() + range.index, items_.begin() + range.index + range.count);
    if (walls()) masonry_.erase(range.index, range.count);
  }
  for (const auto& range : ops.inserted) {
    if (range.index < 0 || range.index > this->count()) continue;
    std::vector<Item> fresh;
    for (int i = 0; i < range.count; i++) fresh.push_back(make(range.index + i, typeOf));
    items_.insert(items_.begin() + range.index, fresh.begin(), fresh.end());
    if (walls()) masonry_.insert(range.index, range.count);
  }
  for (const auto& [from, to] : ops.moved) {
    if (from < 0 || from >= this->count() || to < 0 || to >= this->count()) continue;
    Item item = items_[from];
    items_.erase(items_.begin() + from);
    items_.insert(items_.begin() + to, item);
    if (walls()) masonry_.move(from, to);
  }
  if (this->count() != count) {
    reset(count, typeOf);
    return {};
  }
  std::vector<int> retyped;
  const bool waited = std::any_of(ops.changed.begin(), ops.changed.end(), [&](int index) {
    return index >= 0 && index < count && items_[index].aged;
  });
  const Growths growths = waited ? this->growths() : Growths();
  event_++;
  for (int index : ops.changed) {
    if (index < 0 || index >= count) continue;
    Item& item = items_[index];
    const int type = typeOf(index);
    if (type == item.type) {
      // One measured ahead has its new length.
      if (item.event != event_) age(item, growths);
      continue;
    }
    // Its measured length leaves the old type's mean; the new cell measures it again.
    if (item.measured) {
      Mean& mean = means_[item.type];
      mean.sum -= item.length;
      mean.count--;
      item.measured = false;
    }
    item.type = type;
    item.aged = false;
    item.before = 0;
    retyped.push_back(index);
  }
  readKnown();
  rebuildRows();
  return retyped;
}

LengthChange ListLayout::setLength(int index, float length, int anchor, float viewportLength, bool ahead) {
  const std::pair<int, float> one[] = {{index, length}};
  return setLengths(one, anchor, viewportLength, ahead);
}

LengthChange ListLayout::setLengths(std::span<const std::pair<int, float>> lengths, int anchor, float viewportLength,
                                    bool ahead) {
  const bool hasAnchor = anchor >= 0 && anchor < count();
  // Justified short content moves with its slack, which the offset must not chase. Stacking from the end wins.
  const bool recenters = justified() && !config_.stackFromEnd;
  const auto edge = [&] { return anchorEdge(rowOf_[anchor], viewportLength) - (recenters ? slack(viewportLength) : 0); };
  const double before = hasAnchor ? edge() : 0;
  const double contentBefore = contentLength(viewportLength);
  bool changed = false;
  bool data = false;
  for (const auto& [index, length] : lengths) {
    if (index < 0 || index >= count() || !record(index, length, ahead)) continue;
    changed = true;
    data = data || isData(index);
  }
  if (changed) {
    settleEstimates();
    if (awaitsMeans_ && data) spreadMeans();
  }
  const double moved = hasAnchor ? edge() - before : 0;
  return LengthChange{moved, contentLength(viewportLength) - contentBefore};
}

LengthChange ListLayout::changeWith(std::span<const std::pair<int, float>> lengths, int anchor, float viewportLength) const {
  double total = 0;
  double moved = 0;
  for (const auto& [index, length] : lengths) {
    if (index < 0 || index >= count()) continue;
    const double change = static_cast<double>(length) - items_[index].length;
    total += change;
    // Inverted rows run up from item 0, and the anchor's bottom edge moves with its own length.
    if (config_.inverted ? index >= anchor : config_.stackFromEnd ? index <= anchor : index < anchor) moved += change;
  }
  const bool fills = ownLength() >= viewportLength && ownLength() + total >= viewportLength;
  if (config_.lanes == 1 && fills && !growsFooter() && config_.emptyIndex < 0) {
    return LengthChange{anchor >= 0 && anchor < count() ? moved : 0, total};
  }
  // A grid row is as long as its longest item, and short content is placed anew.
  ListLayout after = *this;
  return after.setLengths(lengths, anchor, viewportLength);
}

bool ListLayout::record(int index, float length, bool ahead) {
  Item& item = items_[index];
  const int event = ahead ? event_ + 1 : event_;
  if (ahead && item.event != event) {
    age(item, item.aged ? growths() : Growths());
    item.event = event;
  } else if (item.event > event && item.length != length) {
    // Its old cell measured it once more.
    item.event = event;
    item.before = 0;
  }
  item.turn = ++turns_;
  rowMeasured_ = rowMeasured_ || item.type >= 0;
  if (item.aged || item.length != length) item.since = item.turn;
  told_ = told_ || (item.before > 0 && item.since == item.turn);
  item.aged = false;
  if (item.measured && item.length == length) return false;
  Mean& mean = means_[item.type];
  if (item.measured) {
    mean.sum -= item.length;
  } else {
    mean.count++;
  }
  mean.sum += length;
  item.length = length;
  item.measured = true;
  item.guessed = false;
  item.given = false;
  updateRow(rowOf_[index]);
  return true;
}

int ListLayout::setLengths(const int* indices, const float* lengths, int size, int laidOut, const int* views) {
  int changed = 0;
  for (int i = 0; i < size; i++) {
    if (indices[i] < 0 || indices[i] >= count()) continue;
    if (record(indices[i], lengths[i])) changed++;
    if (views == nullptr) continue;
    items_[indices[i]].view = views[i];
    viewError_ = static_cast<float>(views[i]) - lengths[i];
  }
  if (changed > 0) {
    settleEstimates(laidOut);
    if (awaitsMeans_) takeMeans();
  }
  return changed;
}

void ListLayout::confirm(int index, float length, float slop) {
  if (index < 0 || index >= count() || std::fabs(length - items_[index].length) > slop) return;
  record(index, items_[index].length);
}

void ListLayout::show(int first, int last) {
  if (!walls() || first > last) return;
  shownFirst_ = first;
  shownLast_ = last;
  masonry();
  // One that has not measured is where a guess put it, and can still go under another column.
  for (int i = std::max(0, first); i <= std::min(last, count() - 1); i++) {
    if (items_[i].measured) masonry_.show(i);
  }
}

void ListLayout::see(double start, double end, float viewportLength) {
  if (!walls()) return;
  const std::vector<int> items = itemsIn(start, end, viewportLength);
  if (start >= end || items.empty()) {
    masonry_.see(0, -1);
    return;
  }
  const Masonry& wall = masonry();
  const auto known = [&](int index) { return items_[index].known(); };
  const auto [top, last] = std::minmax_element(items.begin(), items.end());
  const double line = insideOf(config_.inverted ? end : start, viewportLength);
  int measured = -1;
  for (int index : items) {
    // A full-width one goes under all columns, wherever the ones over it are.
    if (known(index) && spanOf(index) < config_.lanes) measured = std::max(measured, index);
  }
  // At the start of the list there is nothing above to grow into, so all of them count from there.
  if (*top == 0 || line <= kEdgeSlop) {
    masonry_.see(0, *last, 0, measured + 1);
    return;
  }
  // A tall row can reach into the screen while rows after it are still over it in the other columns. Those make room for each other.
  int first = *top;
  for (int index = *top; index < *last; index++) {
    if (wall.end(index) <= line) first = index + 1;
  }
  // With only a few rows between a full-width one and the screen nothing can make up for a row that grows upwards, so the first one
  // there that has no length grows down.
  const int few = kFewRows * config_.lanes;
  int wide = *top - 1;
  while (wide >= 0 && *top - wide <= few && spanOf(wide) < config_.lanes) wide--;
  int most = *last;
  for (int index = *top; index <= *last && most == *last; index++) {
    if (spanOf(index) == config_.lanes) {
      wide = index;
    } else if (!known(index) && *top - wide <= few) {
      most = index;
    }
  }
  first = std::min(first, most);
  // A row that the scroll reached before it measured makes room in its column, over it or under it. The rows from first on stay, so
  // first is where that moves the fewest rows that have their length.
  const auto moved = [&](int from) {
    int rows = 0;
    for (int guess = *top; guess <= *last; guess++) {
      if (known(guess)) continue;
      for (int index : items) {
        if (!known(index) || (guess < from ? index > guess : index < guess)) continue;
        if (wall.lane(index) < wall.lane(guess) + spanOf(guess) && wall.lane(guess) < wall.lane(index) + spanOf(index)) rows++;
      }
    }
    return rows;
  };
  int least = moved(first);
  for (int index : items) {
    if (least == 0 || index > most || !known(index)) continue;
    const int rows = moved(index);
    if (rows > least || (rows == least && index < first)) continue;
    first = index;
    least = rows;
  }
  masonry_.see(first, *last, *top, measured + 1, line);
}

std::vector<int> ListLayout::ahead(int index, int most) const { return walls() ? masonry().ahead(index, most) : std::vector<int>(); }

void ListLayout::place(int first, int last) {
  show(first, last);
  placedFirst_ = first;
  placedLast_ = last;
}

// An item that went off screen can go under another column once the data before it changes, or a filter would leave a column
// empty. The ones on screen stay in theirs.
void ListLayout::letGo(const ListOps& ops) {
  int from = count();
  for (const auto& range : ops.removed) from = std::min(from, range.index);
  for (const auto& range : ops.inserted) from = std::min(from, range.index);
  for (const auto& [old, next] : ops.moved) from = std::min({from, old, next});
  letGo(from);
}

void ListLayout::letGo(int from) {
  if (!walls() || from >= count() || shownFirst_ > shownLast_) return;
  masonry_.letGo(from, shownFirst_, shownLast_);
  // Until the next frame says which ones are, as the positions are new.
  shownFirst_ = 0;
  shownLast_ = -1;
}

std::vector<int> ListLayout::unmeasuredBefore(int index) const {
  std::vector<int> out;
  for (int i = 0; i < std::min(index, count()); i++) {
    if (!items_[i].measured && (items_[i].guessed || items_[i].aged)) out.push_back(i);
  }
  return out;
}

void ListLayout::forgetPlaced() {
  place(0, -1);
  heldFirst_ = 0;
  heldLast_ = -1;
}

bool ListLayout::takesEstimate(int index) {
  if (!items_[index].guessed) return false;
  if (index < placedFirst_ || index > placedLast_) return true;
  if (heldFirst_ > heldLast_) heldFirst_ = index;
  heldLast_ = index;
  return false;
}

// Only the rows after the visible ones, so a scroll offset holds. An inverted list counts its offset from the far end, so it takes no mean.
void ListLayout::settleEstimates(int laidOut) {
  if (config_.estimatedItemLength >= 0 || config_.inverted) return;
  bool moved = false;
  for (const auto& [type, mean] : means_) {
    if (mean.count == 0) continue;
    const float now = estimate(type);
    auto [it, first] = settled_.try_emplace(type, now);
    if (!first && std::fabs(now - it->second) <= kSettledShare * it->second) continue;
    it->second = now;
    moved = true;
  }
  // The placed rows that a new estimate skipped take it once they left without measuring.
  const bool left = heldFirst_ <= heldLast_ && (heldFirst_ < placedFirst_ || heldLast_ > placedLast_);
  if (!moved && !left) return;
  int last = count() - 1;
  while (last >= 0 && !(isData(last) && items_[last].measured)) last--;
  if (last < 0) return;
  last = std::clamp(laidOut, last, count() - 1);
  const int from = moved ? last + 1 : std::max(last + 1, heldFirst_);
  const int to = moved ? count() - 1 : std::min(count() - 1, heldLast_);
  heldFirst_ = 0;
  heldLast_ = -1;
  int type = 0;
  float length = -1;
  for (int i = from; i <= to; i++) {
    if (!isData(i) || !takesEstimate(i)) continue;
    if (length < 0 || items_[i].type != type) length = estimate(type = items_[i].type);
    items_[i].length = length;
    items_[i].aged = false;
  }
  if (from > to) return;
  for (int row = rowOf_[from]; row <= rowOf_[to]; row++) updateRow(row);
}

double ListLayout::contentStartOf(int index, float viewportLength) const {
  if (index < 0 || index >= count()) return 0;
  const int row = rowOf_[index];
  return config_.inverted ? config_.paddingEnd + rowStart(row) : startOf(row, viewportLength);
}

OffsetLanding ListLayout::landingAt(double contentOffset, float viewportLength) const {
  if (rows_.empty()) return OffsetLanding{-1, 0};
  if (walls()) {
    const double inside = contentOffset - (config_.inverted ? config_.paddingEnd : config_.paddingStart + slack(viewportLength));
    int index = masonry().firstPast(inside);
    if (index > 0 && masonry_.start(index) > inside) index--;
    return OffsetLanding{index, inside - masonry_.start(index)};
  }
  const int rows = static_cast<int>(rows_.size());
  rowStart(rows);
  // Inverted content starts at the visual bottom, after the bottom padding, with no slack.
  const double lead = config_.inverted ? config_.paddingEnd : config_.paddingStart + slack(viewportLength);
  auto it = std::upper_bound(starts_.begin(), starts_.begin() + rows, contentOffset - lead);
  const int row = std::max(0, static_cast<int>(it - starts_.begin()) - 1);
  return OffsetLanding{rows_[row].first, contentOffset - lead - starts_[row]};
}

void ListLayout::takeMeans() {
  awaitsMeans_ = true;
  for (int i = 0; i < count() && awaitsMeans_; i++) awaitsMeans_ = !(isData(i) && items_[i].measured);
  if (!awaitsMeans_) spreadMeans();
}

void ListLayout::spreadMeans() {
  awaitsMeans_ = false;
  int first = count();
  for (int i = 0; i < count(); i++) {
    const float length = takesEstimate(i) ? estimate(items_[i].type) : items_[i].length;
    if (length == items_[i].length) continue;
    items_[i].length = length;
    first = std::min(first, i);
  }
  if (first == count()) return;
  for (int row = rowOf_[first]; row < rowCount(); row++) updateRow(row);
}

void ListLayout::age(Item& item, const Growths& growths) {
  // The app's length is not one that a change could have moved.
  if (item.given) {
    item.event = event_;
    return;
  }
  const auto growth = item.aged ? growths.find({item.event, item.type}) : growths.end();
  if (growth != growths.end()) {
    item.before *= static_cast<float>(growth->second.share);
  } else {
    item.before = item.guessed ? 0 : item.length;
  }
  item.aged = true;
  item.event = event_;
}

ListLayout::Growths ListLayout::growths(int from, int to) const {
  struct Told {
    int event;
    double share;
    int type;
    float length;
    int since;
    bool operator<(const Told& other) const { return std::tie(event, share) < std::tie(other.event, other.share); }
    bool agrees(const Told& other) const {
      return event == other.event && std::fabs(share - other.share) <= kSameGrowthShare * share;
    }
  };
  std::vector<Told> told;
  for (int i = std::max(0, from); i <= std::min(to, count() - 1); i++) {
    const Item& item = items_[i];
    if (item.fresh() && item.before > 0) told.push_back({item.event, item.length / item.before, item.type, item.length, item.since});
  }
  std::sort(told.begin(), told.end());
  Growths growths;
  size_t first = 0;
  size_t end = 0;
  for (size_t i = 0; i < told.size(); i++) {
    const Told& row = told[i];
    while (!row.agrees(told[first])) first++;
    end = std::max(end, i + 1);
    while (end < told.size() && row.agrees(told[end])) end++;
    const size_t agree = end - first;
    if (agree < 2) continue;
    Growth& growth = growths[{row.event, row.type}];
    // Of two that as many agree on, the smaller change.
    if (agree < growth.agree || (agree == growth.agree && std::fabs(row.share - 1) >= std::fabs(growth.share - 1))) continue;
    double sum = 0;
    int count = 0;
    int since = turns_;
    for (size_t other = first; other < end; other++) {
      if (told[other].type != row.type) continue;
      sum += told[other].length;
      count++;
      since = std::min(since, told[other].since);
    }
    growth = Growth{row.share, static_cast<float>(sum / count), agree, since};
  }
  return growths;
}

bool ListLayout::Growth::fits(const Item& item) const {
  return std::fabs(item.length / item.before - share) <= kSameGrowthShare * share;
}

bool ListLayout::catchUp(int firstShown, int lastShown) {
  if (!std::exchange(told_, false)) return false;
  // The rows shown now know best. The others tell where too few of them show.
  Growths growths = this->growths(firstShown, lastShown);
  growths.merge(this->growths());
  const float least = config_.estimateFloor * kLeastEstimateShare;
  int first = count();
  for (int i = 0; i < count(); i++) {
    Item& item = items_[i];
    const bool shown = i >= firstShown && i <= lastShown;
    if (!item.aged && (shown || !item.fresh() || item.before <= 0)) continue;
    const auto found = growths.find({item.event, item.type});
    // It measured its old content once more, and the turn then pushed it out of view.
    const bool left = !item.aged && found != growths.end() && item.turn < found->second.since &&
                      std::fabs(item.length - item.before) <= pixel() && !found->second.fits(item);
    item.aged = item.aged || left;
    if (!item.aged) continue;
    if (found == growths.end()) continue;
    const Growth& growth = found->second;
    const float grown = onGrid(item.guessed ? growth.mean : item.before * growth.share);
    const float length = std::max(std::min(item.before, least), grown);
    if (length == item.length) continue;
    if (item.measured) means_[item.type].sum += length - item.length;
    item.length = length;
    first = std::min(first, i);
  }
  if (first == count()) return false;
  for (int row = rowOf_[first]; row < rowCount(); row++) updateRow(row);
  // Their mean had old lengths in it.
  settleEstimates();
  return true;
}

void ListLayout::invalidateLengths(bool resized) {
  const Growths growths = resized ? this->growths() : Growths();
  if (resized) {
    event_++;
    letGo(0);
  }
  for (Item& item : items_) {
    if (resized) {
      age(item, growths);
    } else if (!item.aged) {
      item.before = 0;
    }
    item.measured = false;
  }
  means_.clear();
  settled_.clear();
  for (int i = 0; walls() && i < count(); i++) tellMasonry(i);
}

// One that came during the scroll waits for the end of the next, as JS can still answer it.
void ListLayout::scrollEnded() {
  for (Item& item : items_) {
    if (item.fresh() && item.event <= scrollEvent_) item.before = 0;
  }
}

bool ListLayout::measuredWithin(float length) const {
  if (walls()) {
    for (int index = 0; index < count(); index++) {
      if (!items_[index].measured && config_.paddingStart + masonry().start(index) < length) return false;
    }
    return true;
  }
  for (int index = 0; index < count(); index++) {
    if (config_.paddingStart + rowStart(rowOf_[index]) >= length) return true;
    if (!items_[index].measured) return false;
  }
  return true;
}

bool ListLayout::measured(int index) const { return index >= 0 && index < count() && items_[index].measured; }

bool ListLayout::fresh(int index) const { return index >= 0 && index < count() && items_[index].fresh(); }

IndexRange ListLayout::itemsOfRows(int firstRow, int lastRow) const {
  if (firstRow > lastRow) return {0, -1};
  return {rows_[firstRow].first, rows_[lastRow].first + rows_[lastRow].count - 1};
}

// A positive length keeps at least a pixel, so its rows still take cells.
float ListLayout::onGrid(double length) const {
  if (config_.pixel <= 0 || length <= 0) return static_cast<float>(length);
  return static_cast<float>(std::max(1.0, std::round(length / config_.pixel)) * config_.pixel);
}

float ListLayout::estimate(int type) const {
  if (config_.estimatedItemLength >= 0) return onGrid(config_.estimatedItemLength);
  auto it = means_.find(type);
  Mean mean = it != means_.end() ? it->second : Mean{};
  // A row that React draws is of another type than the same row as a cell, so a type nobody measured takes the mean of
  // the others. The list's header, footer and empty row have types below zero.
  if (mean.count == 0 && type >= 0) {
    for (const auto& [other, one] : means_) {
      if (other < 0) continue;
      mean.sum += one.sum;
      mean.count += one.count;
    }
  }
  if (mean.count == 0) return config_.estimateFloor;
  return onGrid(std::max<double>(config_.estimateFloor * kLeastEstimateShare, mean.sum / mean.count));
}

double ListLayout::ownLength() const {
  return config_.paddingStart + rowStart(static_cast<int>(rows_.size())) + config_.paddingEnd;
}

double ListLayout::contentLength(float viewportLength) const {
  const double length = ownLength();
  if (!bottomAnchored() && !justified()) return length;
  return std::max<double>(viewportLength, length - config_.keyboardRoom) + config_.keyboardRoom;
}

double ListLayout::contentBox(float viewportLength) const {
  const double length = ownLength() - config_.keyboardRoom;
  return config_.contentGrows || config_.stackFromEnd ? std::max(static_cast<double>(viewportLength), length) : length;
}

std::pair<double, double> ListLayout::contentSpan(float viewportLength) const {
  const double length = ownLength() - config_.keyboardRoom;
  if (!config_.inverted) return {slack(viewportLength), slack(viewportLength) + length};
  const double end = contentLength(viewportLength) - config_.keyboardRoom;
  return {end - length, end};
}

float ListLayout::crossLength(int index, float listCrossLength) const {
  return crossLength(index, listCrossLength, spans_);
}

float ListLayout::crossLength(int index, float listCrossLength, const LaneSpans& spans) const {
  if (!spans.isFull(index)) {
    const int span = spans.of(index, config_.lanes);
    return laneLength(listCrossLength) * span + config_.crossGap * static_cast<float>(span - 1);
  }
  const float insets = isData(index) ? config_.laneInsetStart + config_.laneInsetEnd : 0;
  return std::max(0.f, listCrossLength - config_.paddingCrossStart - config_.paddingCrossEnd - insets);
}

float ListLayout::laneLength(float listCrossLength) const {
  const float row = listCrossLength - config_.paddingCrossStart - config_.paddingCrossEnd - config_.laneInsetStart -
                    config_.laneInsetEnd - config_.crossGap * static_cast<float>(config_.lanes - 1);
  return std::max(0.f, row) / config_.lanes;
}

ItemRect ListLayout::rectOf(int index, float listCrossLength, float viewportLength) const {
  if (index < 0 || index >= count()) return ItemRect{0, 0, 0, 0};
  const int row = rowOf_[index];
  const double main = startOf(row, viewportLength);
  const float cross = crossLength(index, listCrossLength);
  const int lane = laneOf(index);
  float crossAt = config_.paddingCrossStart + (isData(index) ? config_.laneInsetStart : 0) +
                  (lane == 0 ? 0 : (laneLength(listCrossLength) + config_.crossGap) * static_cast<float>(lane));
  if (mirrored()) crossAt = listCrossLength - crossAt - cross;
  const float length = rows_[row].length;  // a grid row's cells all take its longest
  if (config_.horizontal) return ItemRect{main, crossAt, length, cross};
  return ItemRect{crossAt, main, cross, length};
}

int ListLayout::indexAt(double offset, float viewportLength) const {
  if (rows_.empty()) return -1;
  return rows_[rowAt(offset, viewportLength)].first;
}

// The first row that starts in the viewport, or the last that ends in it when bottom-anchored; a cut row grows unseen.
int ListLayout::anchorAt(double viewportStart, float viewportLength) const {
  if (rows_.empty()) return -1;
  if (walls()) {
    // By place, since the items in view are not in the order of their edges. One cut by the edge comes last.
    const double edge = bottomAnchored() ? viewportStart + viewportLength : viewportStart;
    const std::vector<int> items = itemsIn(viewportStart, viewportStart + viewportLength, viewportLength);
    // One that what comes before it moves only holds the list when no other does.
    int best = -1;
    double least = 0;
    bool stays = false;
    for (int index : items) {
      const double inside = (bottomAnchored() ? -1 : 1) * (anchorEdge(index, viewportLength) - edge);
      const bool still = index >= masonry_.stays();
      if (inside < -kEdgeSlop || (stays && !still) || (best >= 0 && stays == still && inside >= least)) continue;
      best = index;
      least = inside;
      stays = still;
    }
    return best >= 0 ? best : items.empty() ? rowAt(viewportStart, viewportLength) : items.front();
  }
  const int last = static_cast<int>(rows_.size()) - 1;
  if (bottomAnchored()) {
    const double end = viewportStart + viewportLength;
    const int row = rowAt(end - kEdgeSlop, viewportLength);
    if (anchorEdge(row, viewportLength) <= end + kEdgeSlop) return rows_[row].first;
    // The row above it: the next one inverted, the previous one upright.
    return rows_[config_.inverted ? std::min(row + 1, last) : std::max(row - 1, 0)].first;
  }
  const int row = rowAt(viewportStart, viewportLength);
  if (startOf(row, viewportLength) >= viewportStart - kEdgeSlop) return rows_[row].first;
  // The first one after the row the edge cuts. A list at rest can be a hair before an empty one, which then grows out of sight.
  int next = std::min(row + 1, last);
  while (next < last && rows_[next].length == 0 && startOf(next, viewportLength) <= viewportStart + 1) next++;
  return rows_[next].first;
}

int ListLayout::anchorFor(int index, double viewportStart, float viewportLength) const {
  const bool leads = index >= 0 && index < count() && items_[index].length == 0 &&
                     (config_.stackFromEnd ? index == count() - 1 : rowStart(rowOf_[index]) <= kEdgeSlop);
  if (leads) {
    const double edge = bottomAnchored() ? viewportStart + viewportLength : viewportStart;
    if (std::fabs(anchorEdgeOf(index, viewportLength) - edge) <= kEdgeSlop) return index;
  }
  return anchorAt(viewportStart, viewportLength);
}

std::optional<double> ListLayout::readingMove(int index, float length, double viewportStart, float viewportLength) const {
  if (index < 0 || index >= count() || walls()) return std::nullopt;
  const int row = rowOf_[index];
  const double start = startOf(row, viewportLength);
  const double end = start + rows_[row].length;
  if (bottomAnchored()) {
    const double viewportEnd = viewportStart + viewportLength;
    if (start >= viewportEnd || end <= viewportEnd + kEdgeSlop) return std::nullopt;
    return start + length > viewportStart ? 0 : start - viewportStart;
  }
  if (start >= viewportStart - kEdgeSlop || end <= viewportStart) return std::nullopt;
  if (std::min(end, start + length) - viewportStart >= viewportLength / 2) return 0;
  if (end > viewportStart + viewportLength + kEdgeSlop) return start - viewportStart;
  return std::nullopt;
}

double ListLayout::anchorEdgeOf(int index, float viewportLength) const {
  if (index < 0 || index >= count()) return 0;
  return anchorEdge(rowOf_[index], viewportLength);
}

std::vector<int> ListLayout::itemsIn(double start, double end, float viewportLength) const {
  std::vector<int> out;
  if (rows_.empty()) return out;
  if (walls()) {
    const double from = insideOf(config_.inverted ? end : start, viewportLength);
    return masonry().between(from, from + (end - start));
  }
  const int a = rowAt(start, viewportLength);
  const int b = rowAt(end, viewportLength);
  for (int row = std::min(a, b); row <= std::max(a, b); row++) {
    // An inverted row's separator sits above it; either way a row whose separator shows is listed.
    const double rowFrom = startOf(row, viewportLength) - (config_.inverted ? rowStride(row) - rows_[row].length : 0);
    if (rowFrom >= end || rowFrom + rowStride(row) <= start) continue;
    for (int i = 0; i < rows_[row].count; i++) out.push_back(rows_[row].first + i);
  }
  return out;
}

std::optional<Pinned> ListLayout::pinnedListHeader(double viewportStart, float viewportLength) const {
  if (!config_.pinsListHeader || config_.inverted || config_.dataStart == 0 || rows_.empty()) return std::nullopt;
  if (startOf(0, viewportLength) > viewportStart) return std::nullopt;
  return Pinned{0, viewportStart};
}

std::optional<Pinned> ListLayout::pinned(const std::vector<int>& sticky, double viewportStart,
                                         float viewportLength) const {
  if (const auto header = pinnedListHeader(viewportStart, viewportLength)) viewportStart += items_[header->index].length;
  const int top = indexAt(viewportStart, viewportLength);
  if (top < 0) return std::nullopt;
  std::optional<int> index;
  std::optional<int> pusher;
  for (int s : sticky) {
    if (s < 0 || s >= count()) continue;
    if (config_.inverted ? s >= top && (!index || s < *index) : s <= top && (!index || s > *index)) index = s;
  }
  if (!index || startOf(rowOf_[*index], viewportLength) > viewportStart) return std::nullopt;
  for (int s : sticky) {
    if (s < 0 || s >= count()) continue;
    if (config_.inverted ? s < *index && (!pusher || s > *pusher) : s > *index && (!pusher || s < *pusher)) pusher = s;
  }
  double start = viewportStart;
  if (pusher) {
    // The pinned row ends at the pusher with the line between them, which is its own upright and the pusher's inverted.
    const float line = lineAfter(rowOf_[config_.inverted ? *pusher : *index]);
    start = std::min(start, startOf(rowOf_[*pusher], viewportLength) - line - items_[*index].length);
  }
  return Pinned{*index, start};
}

std::optional<ItemRect> ListLayout::separatorRect(int index, float listCrossLength) const {
  if (index < 0 || index >= count() || config_.separator <= 0) return std::nullopt;
  const int row = rowOf_[index];
  if (lineAfter(row) == 0) return std::nullopt;
  const ItemRect item = rectOf(index, listCrossLength, 0);
  const float crossAt = static_cast<float>(config_.horizontal ? item.y : item.x);
  const float turnedAt = mirrored() ? listCrossLength - crossAt - static_cast<float>(item.width) : crossAt;
  // Each cell draws its share of the padded width, so the row's line runs across the column gaps and lane insets.
  const float padded = std::max(0.f, listCrossLength - config_.paddingCrossStart - config_.paddingCrossEnd);
  const float share = padded / config_.lanes;
  const float slot = share * static_cast<float>(spanOf(index));
  const float slotAt = config_.paddingCrossStart + share * static_cast<float>(laneOf(index));
  const float from = std::max(slotAt, config_.paddingCrossStart + config_.separatorInsetStart) - turnedAt;
  const float to =
      std::min(slotAt + slot, listCrossLength - config_.paddingCrossEnd - config_.separatorInsetEnd) - turnedAt;
  if (to <= from) return std::nullopt;
  const float main = config_.inverted ? -config_.separator : rows_[row].length;
  if (config_.horizontal) return ItemRect{main, from, config_.separator, to - from};
  return ItemRect{mirrored() ? item.width - to : from, main, to - from, config_.separator};
}

double ListLayout::emptyMinLength(float viewportLength) const {
  return config_.emptyIndex >= 0 && config_.emptyIndex < count() ? growShare(viewportLength) : 0;
}

double ListLayout::growMinLength(float viewportLength) const {
  return growsFooter() ? growShare(viewportLength) : 0;
}

bool ListLayout::growsFooter() const { return config_.growFooter && config_.afterData > 0 && count() > 0; }

double ListLayout::growShare(float viewportLength) const {
  int growers = 0;
  float grown = 0;
  for (int index : {config_.emptyIndex, growsFooter() ? count() - 1 : -1}) {
    if (index < 0 || index >= count()) continue;
    growers++;
    grown += rows_[rowOf_[index]].length;
  }
  if (growers == 0) return 0;
  const double used = ownLength() - config_.keyboardRoom - grown;
  return std::max(0.0, viewportLength - used) / static_cast<double>(growers);
}

int ListLayout::laneOf(int index) const {
  if (walls()) return masonry().lane(index);
  const int first = rows_[rowOf_[index]].first;
  if (spans_.wide.empty()) return index - first;
  int lane = 0;
  for (int i = first; i < index; i++) lane += spanOf(i);
  return lane;
}

const Masonry& ListLayout::masonry() const {
  masonry_.place();
  return masonry_;
}

void ListLayout::tellMasonry(int index) {
  masonry_.set(index, {items_[index].length, spanOf(index), isData(index), items_[index].known()});
}

double ListLayout::insideOf(double offset, float viewportLength) const {
  if (config_.inverted) return contentLength(viewportLength) - config_.paddingEnd - offset;
  return offset - config_.paddingStart - slack(viewportLength);
}

bool ListLayout::takeKnown() {
  if (!readKnown()) return false;
  rebuildRows();
  return true;
}

// A row that measured once keeps its length until the app gives another one than before.
bool ListLayout::readKnown() {
  if (known_.empty() && !knows_) return false;
  knows_ = !known_.empty();
  bool changed = false;
  for (int i = config_.dataStart; i < count() - config_.afterData; i++) {
    const size_t row = static_cast<size_t>(i - config_.dataStart);
    Item& item = items_[i];
    const float told = isData(i) && row < known_.size() && known_[row] > 0 ? onGrid(known_[row]) : 0;
    const bool news = told != item.told;
    item.told = told;
    if (!news || (item.measured && !item.aged) || (told == 0 && !item.given)) continue;
    if (item.measured) {
      // With other content since, which no one measured.
      Mean& mean = means_[item.type];
      mean.sum -= item.length;
      mean.count--;
      item.measured = false;
    }
    item.given = told > 0;
    item.guessed = !item.given;
    item.length = item.given ? told : estimate(item.type);
    item.aged = false;
    item.before = 0;
    changed = true;
  }
  return changed;
}

void ListLayout::rebuildRows() {
  rows_.clear();
  rowOf_.assign(items_.size(), 0);
  if (walls()) {
    if (masonry_.count() != count()) masonry_.reset(count());
    masonry_.configure({config_.lanes, config_.masonryInTurn, config_.mainGap, config_.gridRowGap, config_.estimateFloor * kMostRoomShare});
    for (int i = 0; i < count(); i++) {
      rows_.push_back(Row{i, 1, items_[i].length});
      rowOf_[i] = i;
      tellMasonry(i);
    }
    return;
  }
  masonry_.reset(0);
  int used = 0;
  for (int i = 0; i < count(); i++) {
    const int span = spanOf(i);
    if (rows_.empty() || used + span > config_.lanes) {
      rows_.push_back(Row{i, 0, 0});
      used = 0;
    }
    used += span;
    rows_.back().count++;
    rowOf_[i] = static_cast<int>(rows_.size()) - 1;
  }
  for (int row = 0; row < static_cast<int>(rows_.size()); row++) {
    for (int i = 0; i < rows_[row].count; i++) {
      rows_[row].length = std::max(rows_[row].length, items_[rows_[row].first + i].length);
    }
  }
  starts_.assign(rows_.size() + 1, 0);
  dirtyFrom_ = 0;
}

void ListLayout::updateRow(int row) {
  if (walls()) {
    rows_[row].length = items_[row].length;
    tellMasonry(row);
    return;
  }
  float length = 0;
  for (int i = 0; i < rows_[row].count; i++) length = std::max(length, items_[rows_[row].first + i].length);
  if (length == rows_[row].length) return;
  rows_[row].length = length;
  dirtyFrom_ = std::min(dirtyFrom_, row);
}

// The header, the footer and the last data row carry no gap.
bool ListLayout::gapAfter(int row) const {
  return rows_[row].first >= config_.dataStart && rows_[row].first + rows_[row].count < count() - config_.afterData;
}

bool ListLayout::isData(int index) const {
  return index >= config_.dataStart && index < count() - config_.afterData && index != config_.emptyIndex;
}

float ListLayout::lineAfter(int row) const {
  if (walls() || !gapAfter(row)) return 0;
  const int last = rows_[row].first + rows_[row].count - 1 - config_.dataStart;
  return std::binary_search(breaks_.begin(), breaks_.end(), last) ? 0 : config_.separator;
}

// Along the scroll axis: the row, its line, the grid row gap, then the main gap before the next row.
float ListLayout::rowStride(int row) const {
  // Its share of the width, so that the items across a stretch of the list add up to its length.
  if (walls()) return rows_[row].length * static_cast<float>(spanOf(row)) / static_cast<float>(config_.lanes);
  const float data = gapAfter(row) ? lineAfter(row) + config_.gridRowGap : 0;
  const float main = row + 1 < static_cast<int>(rows_.size()) ? config_.mainGap : 0;
  return rows_[row].length + data + main;
}

int ListLayout::wholeBetween(int from, int to) const {
  if (walls() || from < 0 || from >= count() || to < 0 || to > count()) return 0;
  const int rows = static_cast<int>(rows_.size());
  const int start = rowOf_[from];
  const int end = to == count() ? rows : rowOf_[to];
  double sum = 0;
  for (int row = std::min(start, end); row < std::max(start, end); row++) {
    sum += viewLength(row);
    if (gapAfter(row)) sum += std::lround(lineAfter(row)) + std::lround(config_.gridRowGap);
    if (row + 1 < rows) sum += std::lround(config_.mainGap);
  }
  return static_cast<int>(std::lround(start <= end ? sum : -sum));
}

double ListLayout::viewError(int index) const {
  if (walls() || index < 0 || index >= count()) return 0;
  return viewLength(rowOf_[index]) - rows_[rowOf_[index]].length;
}

// The views of one list round the same way, which depends on where the list is on screen.
double ListLayout::viewLength(int row) const {
  double longest = 0;
  for (int i = rows_[row].first; i < rows_[row].first + rows_[row].count; i++) {
    const Item& item = items_[i];
    const bool shown = item.view >= 0 && std::fabs(static_cast<float>(item.view) - item.length) <= 1;
    longest = std::max(longest, shown ? item.view : static_cast<double>(item.length + viewError_));
  }
  return longest;
}

double ListLayout::rowStart(int row) const {
  if (walls()) return row >= count() ? masonry().length() : masonry().start(row);
  for (; dirtyFrom_ < row; dirtyFrom_++) starts_[dirtyFrom_ + 1] = starts_[dirtyFrom_] + rowStride(dirtyFrom_);
  return starts_[row];
}

double ListLayout::slack(float viewportLength) const {
  if (!config_.stackFromEnd && !justified()) return 0;
  const double free = std::max(0.0, viewportLength - (ownLength() - config_.keyboardRoom));
  return config_.stackFromEnd || config_.justify == ListLayoutConfig::Justify::End ? free : free / 2;
}

double ListLayout::startOf(int row, float viewportLength) const {
  if (!config_.inverted) return config_.paddingStart + slack(viewportLength) + rowStart(row);
  return contentLength(viewportLength) - config_.paddingEnd - rowStart(row) - rows_[row].length;
}

double ListLayout::anchorEdge(int row, float viewportLength) const {
  const double start = startOf(row, viewportLength);
  return bottomAnchored() ? start + rows_[row].length : start;
}

int ListLayout::rowAt(double offset, float viewportLength) const {
  const int rows = static_cast<int>(rows_.size());
  if (walls()) {
    const double inside = insideOf(offset, viewportLength);
    // Inverted, an offset is an item's visual top, which is its end.
    const int index = masonry().firstPast(inside, config_.inverted);
    return index > 0 && masonry_.start(index) > inside ? index - 1 : index;
  }
  rowStart(rows);
  if (!config_.inverted) {
    auto it = std::upper_bound(starts_.begin(), starts_.begin() + rows,
                               offset - config_.paddingStart - slack(viewportLength));
    return std::max(0, static_cast<int>(it - starts_.begin()) - 1);
  }
  // Inverted rows run up from the bottom: the row whose end, measured from item 0's bottom, reaches past the offset.
  const double fromBottom = contentLength(viewportLength) - config_.paddingEnd - offset;
  auto it = std::lower_bound(starts_.begin() + 1, starts_.begin() + rows + 1, fromBottom);
  return std::min(rows - 1, static_cast<int>(it - (starts_.begin() + 1)));
}

}  // namespace flume
