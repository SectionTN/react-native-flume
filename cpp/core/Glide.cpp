#include "core/Glide.h"

#include <algorithm>
#include <cmath>

namespace flume {

void Glide::aim(double now, double position, double target, double seconds, double startVelocity) {
  const double distance = target - position;
  if (!running_) {
    velocity_ = startVelocity * distance > 0 ? startVelocity : 0;
    from_ = now;
  }
  end_ = std::fabs(distance) <= kGlideLandDistance ? now : now + seconds;
  running_ = true;
}

GlideFrame Glide::frame(double at, double position, double target, double low, double high) {
  if (!running_) {
    return {position, true};
  }
  // A callback delayed past the last planned time carries an old target time, and planning from it would replay shown motion.
  if (at <= from_) {
    return {position, false};
  }
  const double distance = target - position;
  double remaining = end_ - from_;
  // A cubic from velocity v passes its target when v * R > 3 * D, so a fast glide ends sooner instead.
  if (velocity_ * distance > 0 && 3 * distance / velocity_ < remaining) {
    remaining = 3 * distance / velocity_;
    end_ = from_ + remaining;
  }
  const double landing = std::clamp(target, low, high);
  if (at >= end_ - 1e-9 || remaining <= 0) {
    stop();
    return {landing, true};
  }
  const double c2 = (3 * distance - 2 * velocity_ * remaining) / (remaining * remaining);
  const double c3 = (velocity_ * remaining - 2 * distance) / (remaining * remaining * remaining);
  const double s = std::clamp(at - from_, 0.0, remaining);
  double next = position + velocity_ * s + c2 * s * s + c3 * s * s * s;
  double speed = velocity_ + 2 * c2 * s + 3 * c3 * s * s;
  // A position already past the range eases back instead of snapping in.
  const double lowest = std::min(low, position);
  const double highest = std::max(high, position);
  if (next < lowest || next > highest) {
    next = std::clamp(next, lowest, highest);
    speed = 0;
    if (std::fabs(next - landing) < 1e-9) {
      stop();
      return {landing, true};
    }
  }
  velocity_ = speed;
  from_ = at;
  return {next, false};
}

void Glide::capSpeed(double maxSpeed) {
  if (std::fabs(velocity_) > maxSpeed) {
    velocity_ = std::copysign(maxSpeed, velocity_);
  }
}

void Glide::stop() {
  velocity_ = 0;
  running_ = false;
}

bool Glide::running() const {
  return running_;
}

double Glide::velocity() const {
  return velocity_;
}

}  // namespace flume
