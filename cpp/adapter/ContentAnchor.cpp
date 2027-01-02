#include "ContentAnchor.h"

namespace flume {

AnchorDecision decideAnchor(const AnchorConfig& config, const AnchorState& before, bool insertedAtVisualTop,
                            bool insertedAtVisualBottom) {
  if (config.disabled || before.positionPending) return {AnchorOutcome::KeepOffset};
  const double bottom = config.autoscrollToBottomThreshold;
  if (bottom >= 0 && insertedAtVisualBottom && before.distanceToVisualBottom <= bottom * before.viewportLength) {
    return {AnchorOutcome::ScrollToEdge, VisualEdge::Bottom, config.animateAutoScrollToBottom};
  }
  // React Native's iOS ScrollView always animates to the top.
  const double top = config.autoscrollToTopThreshold;
  if (top >= 0 && insertedAtVisualTop && before.distanceToVisualTop <= top) {
    return {AnchorOutcome::ScrollToEdge, VisualEdge::Top, true};
  }
  return {AnchorOutcome::KeepAnchor};
}

namespace {

// Where a row is once the others came and went, before the moves.
std::optional<int> beforeMoves(const ListOps& ops, int oldIndex) {
  int index = oldIndex;
  for (const auto& range : ops.removed) {
    if (index >= range.index + range.count) {
      index -= range.count;
    } else if (index >= range.index) {
      return std::nullopt;
    }
  }
  for (const auto& range : ops.inserted) {
    if (index >= range.index) index += range.count;
  }
  return index;
}

}  // namespace

std::optional<int> mapIndex(const ListOps& ops, int oldIndex) {
  const std::optional<int> start = beforeMoves(ops, oldIndex);
  if (!start) return std::nullopt;
  int index = *start;
  for (const auto& [from, to] : ops.moved) {
    if (index == from) {
      index = to;
      continue;
    }
    if (index > from) index--;
    if (index >= to) index++;
  }
  return index;
}

int placeOf(const ListOps& ops, int oldIndex) {
  const auto removedFrom = [&](int index) -> std::optional<int> {
    for (const auto& range : ops.removed) {
      if (index >= range.index && index < range.index + range.count) return range.index;
    }
    return std::nullopt;
  };
  std::optional<int> start = removedFrom(oldIndex);
  if (!start) return oldIndex;
  while (*start > 0) {
    const std::optional<int> before = removedFrom(*start - 1);
    if (!before) break;
    start = before;
  }
  int place = *start == 0 ? 0 : beforeMoves(ops, *start - 1).value_or(oldIndex) + 1;
  for (const auto& range : ops.inserted) {
    if (range.index == place) {
      place += std::min(oldIndex - *start, range.count);
      break;
    }
  }
  // A place is between two rows, so a row that leaves it makes room for the next one.
  for (const auto& [from, to] : ops.moved) {
    if (place > from) place--;
    if (place >= to) place++;
  }
  return place;
}

EdgeInserts insertedAtEdges(const ListOps& ops, int newCount, bool inverted) {
  bool atStart = false;
  bool atEnd = false;
  for (const auto& range : ops.inserted) {
    if (range.index == 0) atStart = true;
    if (range.index + range.count == newCount) atEnd = true;
  }
  return inverted ? EdgeInserts{atEnd, atStart} : EdgeInserts{atStart, atEnd};
}

FollowTrigger followTriggerOf(const ListOps& ops, int newCount, bool inverted) {
  if (ops.reset || !ops.removed.empty() || !ops.moved.empty() || ops.inserted.empty()) return FollowTrigger::Data;
  int added = 0;
  for (const auto& range : ops.inserted) added += range.count;
  const int first = inverted ? 0 : newCount - added;
  for (const auto& range : ops.inserted) {
    if (range.index < first || range.index + range.count > first + added) return FollowTrigger::Data;
  }
  return FollowTrigger::Append;
}

}  // namespace flume
