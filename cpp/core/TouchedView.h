#pragma once

#include <optional>
#include <string>

#include "core/Mounted.h"

namespace flume {

// A view of a row and a point in its own space, from its corner.
struct TouchedAt {
  int viewId;
  float x;
  float y;
};

// The view a point of a pressed view counts from, as React Native finds the target of a touch: the innermost one under it, or
// the one `from` names while it is still in the pressed view. Nothing when the row has no view with that press id.
std::optional<TouchedAt> touchedAt(const Mounted& root, const std::string& pressId, float x, float y, int from = -1);

}  // namespace flume
