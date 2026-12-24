#include "adapter/Viewability.h"

#include <algorithm>
#include <cmath>
#include <unordered_set>

namespace flume {

std::vector<int> ViewabilityTracker::compute(float viewportLength, const std::vector<ItemSpan>& items) const {
  std::vector<int> out;
  if (viewportLength <= 0 || (config.waitForInteraction && !interacted)) return out;
  // A threshold of 0 counts the same rows in either mode, so 0 reads as unset.
  const bool areaMode = config.viewAreaCoveragePercentThreshold > 0;
  const double threshold = areaMode ? config.viewAreaCoveragePercentThreshold : config.itemVisiblePercentThreshold;
  for (const ItemSpan& item : items) {
    // As FlatList: top = floor(start), bottom = floor(top + length), so a fraction of a point does not count.
    const double length = item.end - item.start;
    const double top = std::floor(item.start);
    const double bottom = std::floor(top + length);
    if (top >= viewportLength || bottom <= 0) continue;
    const bool inside = top >= 0 && bottom <= viewportLength && bottom > top;
    if (!inside) {
      const double visible = std::max(0.0, std::min(bottom, static_cast<double>(viewportLength)) - std::max(top, 0.0));
      const double whole = areaMode ? viewportLength : length;
      if (whole <= 0 || 100.0 * visible / whole < threshold) continue;
    }
    out.push_back(item.index);
  }
  std::sort(out.begin(), out.end());
  return out;
}

bool ViewabilityTracker::changed(const std::vector<int>& viewable) {
  const bool result = dirty_ || viewable != lastComputed_;
  dirty_ = false;
  lastComputed_ = viewable;
  return result;
}

std::optional<std::vector<ViewToken>> ViewabilityTracker::keyed(const std::vector<int>& viewable,
                                                               const std::function<std::string(int)>& keyAt) {
  if (!changed(viewable)) return std::nullopt;
  current_.clear();
  for (int index : viewable) current_.push_back(ViewToken{index, keyAt(index)});
  return current_;
}

std::optional<ViewabilityReport> ViewabilityTracker::report(const std::vector<ViewToken>& viewable) {
  std::unordered_set<std::string> previous;
  std::unordered_set<std::string> next;
  for (const ViewToken& token : lastReported_) previous.insert(token.key);
  for (const ViewToken& token : viewable) next.insert(token.key);
  std::vector<ViewableChange> changes;
  for (const ViewToken& token : lastReported_) {
    if (next.count(token.key) == 0) changes.push_back(ViewableChange{token, false});
  }
  for (const ViewToken& token : viewable) {
    if (previous.count(token.key) == 0) changes.push_back(ViewableChange{token, true});
  }
  lastReported_ = viewable;
  if (changes.empty()) return std::nullopt;
  return ViewabilityReport{viewable, std::move(changes)};
}

std::optional<ViewabilityReport> ViewabilityTracker::reportDelayed(const std::vector<ViewToken>& scheduled) {
  std::unordered_set<std::string> keys;
  for (const ViewToken& token : scheduled) keys.insert(token.key);
  std::vector<ViewToken> still;
  for (const ViewToken& token : current_) {
    if (keys.count(token.key) > 0) still.push_back(token);
  }
  return report(still);
}

bool ViewabilityTrackers::configure(const std::vector<std::pair<int, ViewabilityConfig>>& configs) {
  bool news = false;
  std::vector<Watch> next;
  for (const auto& [id, config] : configs) {
    ViewabilityTracker* known = find(id);
    news = news || known == nullptr || !(known->config == config);
    next.push_back(Watch{id, known != nullptr ? std::move(*known) : ViewabilityTracker()});
    next.back().tracker.config = config;
    next.back().tracker.interacted = interacted_;
  }
  watches_ = std::move(next);
  return news;
}

ViewabilityTracker* ViewabilityTrackers::find(int id) {
  for (Watch& watch : watches_) {
    if (watch.id == id) return &watch.tracker;
  }
  return nullptr;
}

void ViewabilityTrackers::interact() {
  interacted_ = true;
  for (Watch& watch : watches_) watch.tracker.interacted = true;
}

void ViewabilityTrackers::invalidate() {
  for (Watch& watch : watches_) watch.tracker.invalidate();
}

}  // namespace flume
