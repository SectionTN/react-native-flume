#pragma once

namespace flume {

// UIKit's animated scroll takes 0.3 s for any distance, measured.
constexpr double kGlideSeconds = 0.30;
// A move this short or shorter lands on the next frame.
constexpr double kGlideLandDistance = 0.5;

struct GlideFrame {
  double position;
  bool landed;
};

// An ease toward a target that may move: each frame re-plans a cubic from its own velocity and lands at the planned end.
class Glide {
 public:
  // Once per scroll command, as frame() follows a moving target: a fresh end at now + seconds, keeping a running glide's velocity or taking startVelocity toward the target.
  void aim(double now, double position, double target, double seconds = kGlideSeconds, double startVelocity = 0);
  // The position for at, planned from the last frame's time, never further out of [low, high] (low <= high), landing on the range end.
  GlideFrame frame(double at, double position, double target, double low, double high);
  // Keeps the velocity's sign and caps its size, for a jump that skipped most of the way.
  void capSpeed(double maxSpeed);
  void stop();
  bool running() const;
  double velocity() const;

 private:
  double end_ = 0;
  // The time the last position was written for, so a skipped vsync rejoins the curve.
  double from_ = 0;
  double velocity_ = 0;
  bool running_ = false;
};

}  // namespace flume
