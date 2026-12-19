#pragma once

namespace flume {

// What moves the visual bottom while a list follows it. Append adds rows there and keeps every other row in order.
enum class FollowTrigger { Data, Append, ItemLayout, ComponentLayout, Viewport };

// Thresholds are fractions of the viewport or lengths in the platform's units. Negative means none.
struct FollowConfig {
  bool enabled = false;
  double thresholdViewports = -1;
  double thresholdPoints = -1;
  bool animateAppend = false;
  bool onData = true;
  bool appendOnly = false;
  bool onItemLayout = true;
  bool onComponentLayout = true;
  bool onViewport = true;
};

// The intent to keep the visual bottom in view: a rest within the threshold starts it, a drag or another command ends it.
class EndFollow {
 public:
  // Rests count while following is off, so turning it on at the end follows at once, and off pauses it.
  void configure(const FollowConfig& config);
  // A layout pass or a scroll that settled, after the opening position. Ignored during a drag, its momentum and a command.
  void rested(double distanceToVisualBottom, double viewportLength);
  void dragBegan();
  // The user's scroll settled after any momentum, less the growth since the finger lifted.
  void dragEnded(double distanceToVisualBottom, double viewportLength);
  // Every scroll the app or the system starts: scroll methods, a reset's opening position, the status bar, accessibility.
  // The end is the visual bottom: scrollToEnd upright, offset 0 inverted.
  // Under a dragging finger, a scroll to the end leaves the decision to the drag's release.
  void commandStarted(bool toEnd, bool underFinger);
  void commandEnded(double distanceToVisualBottom, double viewportLength);
  bool following() const;
  bool follows(FollowTrigger trigger) const;

 private:
  bool within(double distance, double viewport) const;

  FollowConfig config_;
  bool intent_ = false;
  bool dragging_ = false;
  // A drag that began after the last command, so its release decides instead of the command's rest.
  bool draggedSinceCommand_ = false;
  bool commanding_ = false;
};

}  // namespace flume
