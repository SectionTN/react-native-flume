#pragma once

#include <cmath>

namespace flume {

// A list without a height asks its parent for its content's length. True when asking for another length can change its frame.
inline bool contentFitChanged(double asked, double content, double frame) {
  constexpr double kTolerance = 0.5;
  if (std::abs(content - asked) <= kTolerance) return false;
  return content > frame ? frame >= asked - kTolerance : frame <= asked + kTolerance;
}

}  // namespace flume
