#include "core/HiddenHeader.h"

#include <algorithm>
#include <cmath>

namespace flume {

void HiddenHeader::scrolled(double delta, double fromStart, double length) { set(hidden_ + delta, fromStart, length); }

void HiddenHeader::moved(double delta, double fromStart, double length) {
  set(hidden_ - std::abs(delta), fromStart, length);
}

// In its place at the start of the list, a header is never hidden, also while the list bounces there.
void HiddenHeader::set(double hidden, double fromStart, double length) {
  hidden_ = std::clamp(hidden, 0.0, std::max(0.0, std::min(length, fromStart)));
}

}  // namespace flume
