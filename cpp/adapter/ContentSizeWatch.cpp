#include "ContentSizeWatch.h"

#include <cmath>

namespace flume {

ContentSize contentSizeFor(bool horizontal, double box, double width, double height) {
  return horizontal ? ContentSize{box, height} : ContentSize{width, box};
}

std::optional<ContentSize> ContentSizeWatch::report(double width, double height, double pixel) {
  const double least = pixel / 2 - 1e-9;
  if (sent_ && std::abs(width - sent_->width) < least && std::abs(height - sent_->height) < least) return std::nullopt;
  sent_ = ContentSize{width, height};
  return sent_;
}

}  // namespace flume
