#include "ListRows.h"

#include <algorithm>

namespace flume {

int ListRows::itemCount() const {
  return headerCount() + dataCount + (hasEmptyRow() ? 1 : 0) + (footer ? 1 : 0);
}

RowKind ListRows::kind(int position) const {
  if (header && position == 0) return RowKind::Header;
  if (position < headerCount() + dataCount) return RowKind::Data;
  if (hasEmptyRow() && position == headerCount()) return RowKind::Empty;
  return RowKind::Footer;
}

int ListRows::dataIndex(int position) const {
  int first = headerCount();
  return position >= first && position < first + dataCount ? position - first : -1;
}

ListOps ListRows::positions(const ListOps& dataOps) const {
  const int shift = headerCount();
  ListOps ops = dataOps;
  if (shift == 0) return ops;
  for (auto& range : ops.removed) range.index += shift;
  for (auto& range : ops.inserted) range.index += shift;
  for (auto& [from, to] : ops.moved) {
    from += shift;
    to += shift;
  }
  for (int& index : ops.changed) index += shift;
  for (int& index : ops.neighbors) index += shift;
  return ops;
}

ListOps ListRows::componentOps(const ListRows& next) const {
  ListOps ops;
  if (footer && !next.footer) ops.removed.push_back({itemCount() - 1, 1});
  if (hasEmptyRow() && !next.hasEmptyRow()) ops.removed.push_back({headerCount(), 1});
  if (header && !next.header) ops.removed.push_back({0, 1});
  if (next.header && !header) ops.inserted.push_back({0, 1});
  if (next.hasEmptyRow() && !hasEmptyRow()) ops.inserted.push_back({next.headerCount(), 1});
  if (next.footer && !footer) ops.inserted.push_back({next.itemCount() - 1, 1});
  return ops;
}

std::vector<int> ListRows::fullSpanPositions(const std::vector<int>& stickyDataIndices) const {
  std::vector<int> positions;
  positions.reserve(stickyDataIndices.size() + 3);
  if (header) positions.push_back(0);
  for (int index : stickyDataIndices) {
    if (index >= 0 && index < dataCount) positions.push_back(position(index));
  }
  if (hasEmptyRow()) positions.push_back(headerCount());
  if (footer) positions.push_back(itemCount() - 1);
  std::sort(positions.begin(), positions.end());
  positions.erase(std::unique(positions.begin(), positions.end()), positions.end());
  return positions;
}

LaneSpans ListRows::spans(const std::vector<int>& stickyDataIndices, const std::vector<std::pair<int, int>>& wide) const {
  LaneSpans spans(fullSpanPositions(stickyDataIndices));
  for (const auto& [index, span] : wide) {
    if (index >= 0 && index < dataCount) spans.wide.emplace_back(position(index), span);
  }
  return spans;
}

}  // namespace flume
