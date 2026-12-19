#include "core/EndFollow.h"

#include <algorithm>

namespace flume {

namespace {

// Rounding never keeps a list that rests at its end from counting as there, as LegendList's EDGE_POSITION_EPSILON.
constexpr double kEndSlop = 1;

}  // namespace

void EndFollow::configure(const FollowConfig& config) { config_ = config; }

void EndFollow::rested(double distanceToVisualBottom, double viewportLength) {
  if (dragging_ || commanding_) return;
  if (within(distanceToVisualBottom, viewportLength)) intent_ = true;
}

void EndFollow::dragBegan() {
  dragging_ = true;
  draggedSinceCommand_ = true;
  commanding_ = false;
  intent_ = false;
}

void EndFollow::dragEnded(double distanceToVisualBottom, double viewportLength) {
  // A command took the scroll over, or no drag began: only a rest.
  if (!dragging_) {
    rested(distanceToVisualBottom, viewportLength);
    return;
  }
  dragging_ = false;
  intent_ = within(distanceToVisualBottom, viewportLength);
}

void EndFollow::commandStarted(bool toEnd, bool underFinger) {
  // A scroll to the end under a dragging finger leaves the drag in charge, so its release decides.
  if (toEnd && underFinger && dragging_) return;
  dragging_ = false;
  draggedSinceCommand_ = false;
  commanding_ = !toEnd;
  intent_ = toEnd;
}

void EndFollow::commandEnded(double distanceToVisualBottom, double viewportLength) {
  commanding_ = false;
  // Where the scroll settled decides, so one stopped short of the end stops following, unless a drag's release did.
  if (!dragging_ && !draggedSinceCommand_) intent_ = within(distanceToVisualBottom, viewportLength);
}

bool EndFollow::following() const { return config_.enabled && intent_; }

bool EndFollow::follows(FollowTrigger trigger) const {
  if (!following()) return false;
  switch (trigger) {
    case FollowTrigger::Data:
      return config_.onData && !config_.appendOnly;
    case FollowTrigger::Append:
      return config_.onData || config_.appendOnly;
    case FollowTrigger::ItemLayout:
      return config_.onItemLayout;
    case FollowTrigger::ComponentLayout:
      return config_.onComponentLayout;
    case FollowTrigger::Viewport:
      return config_.onViewport;
  }
  return false;
}

bool EndFollow::within(double distance, double viewport) const {
  return distance <= std::max({kEndSlop, config_.thresholdPoints, config_.thresholdViewports * viewport});
}

}  // namespace flume
