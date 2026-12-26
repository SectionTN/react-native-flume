#pragma once

#include "core/Node.h"

namespace flume {

// Which way a list reads, and how React Native turns styles there.
struct ReadingDirection {
  bool rightToLeft = false;
  bool swapsSides = false;   // the app reads right to left and I18nManager swaps: left means start and right means end
  bool alignsText = false;   // Android: a text without textAlign starts where its row does, whatever its script
  bool mirrorsHorizontal = false;  // Android: a horizontal list starts on the right too
  bool operator==(const ReadingDirection&) const = default;
};

// Gives a parsed row the styles that React Native would lay it out with. A view's own direction wins over the list's.
void applyDirection(Node& row, const ReadingDirection& direction);

}  // namespace flume
