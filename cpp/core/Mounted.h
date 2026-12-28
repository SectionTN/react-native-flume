#pragma once

#include <yoga/Yoga.h>

#include <array>
#include <cmath>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "core/Node.h"
#include "core/OpBatch.h"

namespace flume {

class Layout;

// One element kept alive in a holder across binds, with its Yoga node and platform view id.
struct Mounted {
  NodeType type = NodeType::View;
  Style style;
  std::string text;
  std::string runs;
  int fontScaling = 1;
  std::string imageUri;
  std::string imageId;
  ResizeMode resizeMode = ResizeMode::Cover;
  std::optional<uint32_t> tintColor;
  Headers imageHeaders;
  std::string pressId;
  float pressedOpacity = 0.7f;
  std::array<float, 4> hitSlop{};
  PressRules rules;
  Ripple ripple;
  bool takesLong = true;
  bool silent = false;
  std::string nativeName;
  Value nativeProps;
  int part = 0;
  std::vector<TextLink> links;
  std::string linesId;
  std::string toldLinesId;  // whose lines the last TextLines op told, empty once the text is another
  Touches touches = Touches::Auto;
  std::string layoutId;
  std::string key;
  std::string accessibilityLabel;
  Access access;
  bool separator = false;      // the separator half of a composed row, left out of the row's label
  std::string derivedLabel;   // the label last sent from the texts inside a pressable without its own
  int viewId = 0;              // 0 is the holder's own view
  YGNodeRef yoga = nullptr;
  Layout* layout = nullptr;
  float measuredMaxWidth = 0;  // the width constraint of the last text measure, for the Text op
  float emittedMaxWidth = -1;  // the width the last Text op carried; a text wrapped at another width is sent again
  float emittedInsetLeft = 0;  // the padding and border insets the last Text op carried
  float emittedInsetTop = 0;
  float emittedInsetRight = 0;
  TextPlace emittedPlace = TextPlace::Top;  // the last TextPlace op
  float emittedInsetBottom = 0;
  std::array<float, 4> emittedImageInsets{};  // the left, top, right and bottom the last ImageInsets op carried
  bool transformed = false;    // a Transform op gave its view more than the identity
  Matrix emittedTransform = kIdentity;
  bool textDirty = false;      // set by the reconciler, cleared when the Text op is emitted after layout
  std::array<float, 4> lastFrame{NAN, NAN, NAN, NAN};  // the last Frame op sent; Yoga flags the root every pass
  std::string toldLayoutId;  // whose frame the last Layout op told, and which
  std::array<float, 4> toldFrame{NAN, NAN, NAN, NAN};
  std::array<float, 2> lastLayoutSize{NAN, NAN};  // the root's last constraints; another size re-measures every text
  std::vector<std::unique_ptr<Mounted>> children;
};

}  // namespace flume
