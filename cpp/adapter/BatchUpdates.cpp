#include "adapter/BatchUpdates.h"

#include <algorithm>

namespace flume {

namespace {

struct Entry {
  int previous;  // -1 for an insert
  bool moved;
};

// Where each row of the next data was, -1 for a new one.
std::vector<int> previousPositions(const BatchUpdates& batch, int previousCount) {
  constexpr int kOpen = -2;
  std::vector<bool> left(previousCount, false);
  for (int row : batch.deletes) left[row] = true;
  std::vector<int> previous(previousCount - batch.deletes.size() + batch.inserts.size(), kOpen);
  for (int next : batch.inserts) previous[next] = -1;
  for (const auto& [from, to] : batch.moves) {
    left[from] = true;
    previous[to] = from;
  }
  auto place = previous.begin();
  for (int row = 0; row < previousCount; row++) {
    if (left[row]) continue;
    place = std::find(place, previous.end(), kOpen);
    *place = row;
  }
  return previous;
}

}  // namespace

BatchUpdates toBatchUpdates(const ListOps& ops, int previousCount, bool reloadPending) {
  BatchUpdates batch;
  if (ops.reset || reloadPending) {
    batch.reload = true;
    return batch;
  }
  std::vector<Entry> order;
  order.reserve(std::max(0, previousCount));
  for (int i = 0; i < previousCount; i++) order.push_back(Entry{i, false});
  for (const auto& range : ops.removed) {
    for (int i = 0; i < range.count; i++) batch.deletes.push_back(range.index + i);
    order.erase(order.begin() + range.index, order.begin() + range.index + range.count);
  }
  for (const auto& range : ops.inserted) order.insert(order.begin() + range.index, range.count, Entry{-1, false});
  for (const auto& [from, to] : ops.moved) {
    Entry entry = order[from];
    entry.moved = true;
    order.erase(order.begin() + from);
    order.insert(order.begin() + to, entry);
  }
  for (int next = 0; next < static_cast<int>(order.size()); next++) {
    if (order[next].previous < 0) {
      batch.inserts.push_back(next);
    } else if (order[next].moved) {
      batch.moves.emplace_back(order[next].previous, next);
    }
  }
  std::sort(batch.deletes.begin(), batch.deletes.end());
  batch.reconfigures = rebound(ops);
  for (int next : batch.reconfigures) {
    if (next < static_cast<int>(order.size()) && order[next].previous >= 0) batch.rebinds.emplace_back(order[next].previous, next);
  }
  return batch;
}

bool replacesAll(const BatchUpdates& batch, const std::vector<int>& shown, int previousCount) {
  if (shown.empty()) return false;
  const auto [first, last] = std::minmax_element(shown.begin(), shown.end());
  const bool none = std::all_of(shown.begin(), shown.end(), [&, first = *first, last = *last](int row) {
    if (std::find(batch.deletes.begin(), batch.deletes.end(), row) != batch.deletes.end()) return true;
    const auto move = std::find_if(batch.moves.begin(), batch.moves.end(), [row](const auto& one) { return one.first == row; });
    return move != batch.moves.end() && (move->second < first || move->second > last);
  });
  if (!none) return false;
  const std::vector<int> previous = previousPositions(batch, previousCount);
  const int count = static_cast<int>(previous.size());
  const int screen = *last - *first + 1;
  // The rows that come start after the nearest one before the screen that keeps its place among the others.
  int before = *first - 1;
  const auto leaves = [&](int row) {
    return std::binary_search(batch.deletes.begin(), batch.deletes.end(), row) ||
           std::any_of(batch.moves.begin(), batch.moves.end(), [row](const auto& one) { return one.first == row; });
  };
  while (before >= 0 && leaves(before)) before--;
  int start = before < 0 ? 0 : static_cast<int>(std::find(previous.begin(), previous.end(), before) - previous.begin()) + 1;
  start = std::clamp(start, 0, std::max(0, count - screen));
  return std::any_of(previous.begin() + start, previous.begin() + std::min(count, start + screen), [&](int row) {
    return row < 0 || row < *first - screen || row > *last + screen;
  });
}

}  // namespace flume
