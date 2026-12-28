#include "core/ListStore.h"

#include <algorithm>
#include <numeric>

namespace flume {

void ListStore::setPending(std::vector<std::string> keys, std::vector<std::string> types,
                           std::vector<int> changedIndices, std::vector<Value> changedItems, bool stableKeys,
                           std::vector<int> sticky, std::vector<int> breaks, std::vector<int> wide,
                           std::vector<float> lengths) {
  std::lock_guard<std::mutex> lock(mutex_);
  sentVersion_++;
  // The snapshot carries the indices of its own data, newer than any sticky-only change.
  pendingMarks_.reset();
  // A second snapshot before the UI thread applied the first replaces it: items it carries are stale.
  if (pending_) {
    Pending& old = *pending_;
    std::unordered_map<std::string, size_t> oldIndex;
    for (size_t i = 0; i < old.changedIndices.size(); i++) oldIndex[old.keys[old.sameRows ? i : old.changedIndices[i]]] = i;
    std::vector<int> mergedIndices = changedIndices;
    std::vector<Value> mergedItems = std::move(changedItems);
    std::unordered_map<std::string, bool> covered;
    for (int index : mergedIndices) covered[keys[index]] = true;
    for (size_t i = 0; i < keys.size(); i++) {
      if (covered.count(keys[i]) != 0) continue;
      auto it = oldIndex.find(keys[i]);
      if (it == oldIndex.end()) continue;
      mergedIndices.push_back(static_cast<int>(i));
      mergedItems.push_back(std::move(old.changedItems[it->second]));
    }
    changedIndices = std::move(mergedIndices);
    changedItems = std::move(mergedItems);
    stableKeys = stableKeys && old.stableKeys;
  }
  pending_ = Pending{std::move(keys), std::move(types), std::move(changedIndices), std::move(changedItems), stableKeys,
                     std::move(sticky), std::move(breaks), std::move(wide), std::move(lengths)};
}

void ListStore::changeItems(std::vector<int> indices, std::vector<std::string> keys, std::vector<Value> items,
                            std::vector<int> sticky, std::vector<int> breaks, std::vector<int> wide,
                            std::vector<float> lengths) {
  std::lock_guard<std::mutex> lock(mutex_);
  sentVersion_++;
  pendingMarks_.reset();
  if (!pending_) {
    pending_ = Pending{std::move(keys), {}, std::move(indices), std::move(items), true,
                       std::move(sticky), std::move(breaks), std::move(wide), std::move(lengths), true};
    return;
  }
  // Into the snapshot that waits, which has these rows.
  Pending& waiting = *pending_;
  std::unordered_map<int, size_t> known;
  for (size_t i = 0; i < waiting.changedIndices.size(); i++) known[waiting.changedIndices[i]] = i;
  for (size_t i = 0; i < indices.size(); i++) {
    const auto it = known.find(indices[i]);
    if (it != known.end()) {
      waiting.changedItems[it->second] = std::move(items[i]);
      continue;
    }
    waiting.changedIndices.push_back(indices[i]);
    waiting.changedItems.push_back(std::move(items[i]));
    if (waiting.sameRows) waiting.keys.push_back(std::move(keys[i]));
  }
  waiting.sticky = std::move(sticky);
  waiting.breaks = std::move(breaks);
  waiting.wide = std::move(wide);
  waiting.lengths = std::move(lengths);
}

bool ListStore::setSticky(std::vector<int> sticky, std::vector<int> breaks, std::vector<int> wide,
                          std::vector<float> lengths) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (pending_) {
    pending_->sticky = std::move(sticky);
    pending_->breaks = std::move(breaks);
    pending_->wide = std::move(wide);
    pending_->lengths = std::move(lengths);
    return false;
  }
  pendingMarks_ = Marks{std::move(sticky), std::move(breaks), std::move(wide), std::move(lengths)};
  return true;
}

namespace {

std::vector<int> rowsWithin(const std::vector<int>& rows, size_t count) {
  std::vector<int> out;
  for (int index : rows) {
    if (index >= 0 && static_cast<size_t>(index) < count) out.push_back(index);
  }
  std::sort(out.begin(), out.end());
  return out;
}

}  // namespace

void ListStore::setMarks(const Marks& marks, size_t count) {
  sticky_ = rowsWithin(marks.sticky, count);
  breaks_ = rowsWithin(marks.breaks, count);
  spans_ = LaneSpans(sticky_, widePairs(marks.wide, static_cast<int>(count)));
  lengths_ = marks.lengths.size() == count ? marks.lengths : std::vector<float>{};
  lastRow_ = {0, 0};
}

void ListStore::setAttached(bool attached) {
  std::lock_guard<std::mutex> lock(mutex_);
  attached_ = attached;
}

bool ListStore::attached() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return attached_;
}

void ListStore::setKinds(bool reactByDefault, std::vector<std::string> reactTypes, std::string nativePrefix) {
  std::lock_guard<std::mutex> lock(mutex_);
  pendingKinds_ = Kinds{reactByDefault, {reactTypes.begin(), reactTypes.end()}, std::move(nativePrefix)};
}

void ListStore::setSeparators(bool on) {
  std::lock_guard<std::mutex> lock(mutex_);
  separators_ = on;
}

void ListStore::resolveKinds() {
  reactByTypeId_.assign(typeRegistry_.size(), false);
  for (const auto& [name, id] : typeRegistry_) {
    const bool native = !kinds_.nativePrefix.empty() && name.rfind(kinds_.nativePrefix, 0) == 0;
    reactByTypeId_[id] = !native && (kinds_.reactByDefault || kinds_.reactTypes.count(name) != 0);
  }
}

uint64_t ListStore::sentVersion() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return sentVersion_;
}

uint64_t ListStore::dataVersion() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return dataVersion_;
}

bool ListStore::hasPending() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return pending_ || pendingKinds_ || pendingMarks_;
}

// With a prefix only the types seen tell, since a list can hold native ones alone.
bool ListStore::hasReactKinds() const {
  if (kinds_.nativePrefix.empty()) return kinds_.reactByDefault || !kinds_.reactTypes.empty();
  return std::find(reactByTypeId_.begin(), reactByTypeId_.end(), true) != reactByTypeId_.end();
}

std::optional<ListOps> ListStore::applyPending() {
  std::optional<Pending> pending;
  std::optional<Kinds> kinds;
  std::optional<Marks> marks;
  bool separators = false;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    pending.swap(pending_);
    if (pending) dataVersion_ = sentVersion_;
    kinds.swap(pendingKinds_);
    marks.swap(pendingMarks_);
    separators = separators_;
  }
  if (kinds) {
    kinds_ = std::move(*kinds);
    kindsGeneration_++;
    resolveKinds();
  }
  // The rows that had a separator, kept only to tell the ones that rebind.
  std::vector<bool> had;
  if (separators) {
    for (int i = 0; i < count(); i++) had.push_back(separatorAfter(i, lanes_));
  }
  if (!pending) {
    if (!marks) return std::nullopt;
    const LaneSpans before = spans_;
    setMarks(*marks, keys_.size());
    ListOps ops;
    ops.sticky = sticky_;
    ops.breaks = breaks_;
    ops.wide = spans_.wide;
    const bool widens = before.wide != spans_.wide;
    for (int i = 0; i < count(); i++) {
      // A row with another width binds again.
      if (widens && before.of(i, lanes_) != spans_.of(i, lanes_)) {
        ops.changed.push_back(i);
      } else if (separators && !isReactAt(i) && had[i] != separatorAfter(i, lanes_)) {
        ops.neighbors.push_back(i);
      }
    }
    return ops;
  }

  if (pending->sameRows) return applyItems(std::move(*pending), had, separators);

  std::unordered_map<std::string, size_t> previous;
  previous.reserve(keys_.size());
  for (size_t i = 0; i < keys_.size(); i++) previous[keys_[i]] = i;

  size_t size = pending->keys.size();
  std::vector<Value> items(size);
  std::vector<uint64_t> versions(size, 0);
  std::vector<int> typeIds(size);
  std::vector<int64_t> itemIds(size);
  std::vector<int> changed = pending->changedIndices;
  // Each row's index in the previous data, -1 for a new key, kept only for the separator neighbors.
  std::vector<int> oldOf(separators ? size : 0, -1);
  const LaneSpans before = spans_;
  setMarks({std::move(pending->sticky), std::move(pending->breaks), std::move(pending->wide), std::move(pending->lengths)},
           size);
  const bool widens = !before.wide.empty() || !spans_.wide.empty();
  size_t carried = 0;
  for (size_t i = 0; i < size; i++) {
    typeIds[i] = typeRegistry_.try_emplace(pending->types[i], static_cast<int>(typeRegistry_.size())).first->second;
    itemIds[i] =
        idRegistry_.try_emplace(pending->keys[i], static_cast<int64_t>(idRegistry_.size()) + 1).first->second;
    auto it = previous.find(pending->keys[i]);
    if (it == previous.end()) continue;
    if (separators) oldOf[i] = static_cast<int>(it->second);
    items[i] = std::move(items_[it->second]);
    versions[i] = versions_[it->second];
    carried++;
    // A new type can mean a new cell kind, and a new span is another width, so the platform rebinds the row.
    if (typeIds_[it->second] != typeIds[i] ||
        (widens && before.of(static_cast<int>(it->second), lanes_) != spans_.of(static_cast<int>(i), lanes_))) {
      changed.push_back(static_cast<int>(i));
    }
  }
  if (reactByTypeId_.size() != typeRegistry_.size()) resolveKinds();
  std::sort(changed.begin(), changed.end());
  changed.erase(std::unique(changed.begin(), changed.end()), changed.end());
  ListOps ops = diffKeys(keys_, pending->keys, changed, pending->stableKeys);
  ops.sticky = sticky_;
  ops.breaks = breaks_;
  ops.wide = spans_.wide;

  for (size_t i = 0; i < pending->changedIndices.size(); i++) {
    size_t index = static_cast<size_t>(pending->changedIndices[i]);
    if (index >= size) continue;
    items[index] = std::move(pending->changedItems[i]);
    versions[index] = nextVersion_++;
  }
  if (carried != size || carried != keys_.size()) keysGeneration_++;
  keys_ = std::move(pending->keys);
  items_ = std::move(items);
  versions_ = std::move(versions);
  typeIds_ = std::move(typeIds);
  itemIds_ = std::move(itemIds);
  lastRow_ = {0, 0};
  if (separators && !ops.reset) ops.neighbors = separatorNeighbors(ops, oldOf, had);
  return ops;
}

// The same rows with new items: nothing is looked up by key.
ListOps ListStore::applyItems(Pending pending, const std::vector<bool>& had, bool separators) {
  const LaneSpans before = spans_;
  setMarks({std::move(pending.sticky), std::move(pending.breaks), std::move(pending.wide), std::move(pending.lengths)},
           keys_.size());
  ListOps ops;
  for (size_t i = 0; i < pending.changedIndices.size(); i++) {
    const int index = pending.changedIndices[i];
    if (index < 0 || index >= count()) continue;
    items_[index] = std::move(pending.changedItems[i]);
    versions_[index] = nextVersion_++;
    ops.changed.push_back(index);
  }
  // A new span is another width, so the platform rebinds the row.
  if (!before.wide.empty() || !spans_.wide.empty()) {
    for (int i = 0; i < count(); i++) {
      if (before.of(i, lanes_) != spans_.of(i, lanes_)) ops.changed.push_back(i);
    }
  }
  std::sort(ops.changed.begin(), ops.changed.end());
  ops.changed.erase(std::unique(ops.changed.begin(), ops.changed.end()), ops.changed.end());
  ops.sticky = sticky_;
  ops.breaks = breaks_;
  ops.wide = spans_.wide;
  if (separators) {
    std::vector<int> oldOf(count());
    std::iota(oldOf.begin(), oldOf.end(), 0);
    ops.neighbors = separatorNeighbors(ops, oldOf, had);
  }
  return ops;
}

bool ListStore::separatorAfter(int index, int lanes) const {
  if (lastRow_.first != lanes) lastRow_ = {lanes, lastRowStart(count(), lanes, spans_)};
  return index < lastRow_.second && !std::binary_search(breaks_.begin(), breaks_.end(), index);
}

// A worklet row rebinds when its separator came or went, or when the row after it is another key or changed.
std::vector<int> ListStore::separatorNeighbors(const ListOps& ops, const std::vector<int>& oldOf,
                                               const std::vector<bool>& had) const {
  const int size = count();
  std::vector<bool> fresh(size, false);
  for (int index : ops.changed) fresh[index] = true;
  for (const auto& range : ops.inserted) {
    for (int i = range.index; i < range.index + range.count; i++) fresh[i] = true;
  }
  std::vector<int> neighbors;
  for (int i = 0; i < size; i++) {
    const int was = oldOf[i];
    if (was < 0 || fresh[i] || isReactAt(i)) continue;
    const bool has = separatorAfter(i, lanes_);
    if (had[was] != has || (has && (fresh[i + 1] || oldOf[i + 1] != was + 1))) neighbors.push_back(i);
  }
  return neighbors;
}

}  // namespace flume
