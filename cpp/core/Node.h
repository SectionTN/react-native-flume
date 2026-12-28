#pragma once

#include <array>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "core/Press.h"
#include "core/Style.h"
#include "core/TextRuns.h"
#include "core/Value.h"

namespace flume {

enum class NodeType : uint8_t { View, Text, Image, Pressable, Native, React };
// React Native's pointerEvents: which of a view and what is in it a touch can count from.
enum class Touches : uint8_t { Auto, None, BoxNone, BoxOnly };

// A box alone holds others to cut.
inline bool clips(NodeType type, const Style& s) {
  return (type == NodeType::View || type == NodeType::Pressable || type == NodeType::React) && s.overflow == YGOverflowHidden;
}

// What a node tells a screen reader and a test, besides its label.
// Next to Access::state in an Accessibility op.
inline constexpr int kIgnoresInvertColors = 1 << 16;
inline constexpr int kHidden = 1 << 17;

struct Access {
  std::string testID;
  std::string role;  // React Native's name, empty for the one its kind has
  std::string hint;
  int state = 0;  // two bits each for disabled, selected, checked, busy and expanded: 0 unset, 1 false, 2 true, 3 mixed
  std::optional<bool> accessible;
  bool ignoresInvertColors = false;  // iOS: keeps its colors when Smart Invert is on
  bool hidden = false;  // a screen reader skips it and what is inside it
  bool operator==(const Access&) const = default;
};

// React Native's android_ripple. Without a color it is the theme's, without a radius it reaches the edges.
struct Ripple {
  bool shown = false;
  bool borderless = false;
  bool foreground = false;  // over what is inside the pressable
  bool alone = false;  // the app gave no pressedOpacity, so Android does not dim it as well
  std::optional<uint32_t> color;
  float radius = -1;
  bool operator==(const Ripple&) const = default;
};

// One parsed element from renderCell, before it is matched against a holder's mounted tree.
struct Node {
  NodeType type = NodeType::View;
  Style style;
  std::string text;
  std::string runs;  // the parts of the text that look different, as TextRuns.h writes them, empty without any
  int fontScaling = 1;  // see fontScaleOf in TextMeasurer.h
  std::string imageUri;
  std::string imageId;  // native tells what becomes of an image that has one
  ResizeMode resizeMode = ResizeMode::Cover;
  std::optional<uint32_t> tintColor;
  std::vector<std::pair<std::string, std::string>> imageHeaders;
  std::string pressId;
  float pressedOpacity = 0.7f;
  std::array<float, 4> hitSlop{};  // top, right, bottom and left, how far past its box a pressable takes a touch
  PressRules rules;
  Ripple ripple;
  bool takesLong = true;  // a finger that stays down on a pressable without it still gives a press when it lets go
  bool silent = false;  // Android: no click sound for its press
  std::string nativeName;  // the name a library registered its view under
  Value nativeProps;       // an object without nulls
  Touches touches = Touches::Auto;
  int part = 0;            // the React part that takes this place, whose children stand in until it has rendered
  std::vector<TextLink> links;  // the parts of a text that take a press of their own
  std::string linesId;   // of a text whose lines native tells, whenever they are others
  std::string layoutId;  // native tells the frame of a node that has one, whenever it is another
  std::string key;
  std::string accessibilityLabel;
  Access access;
  bool separator = false;  // the separator half of a composed row, left out of the row's label
  std::vector<std::unique_ptr<Node>> children;  // view, pressable and react only
};

}  // namespace flume
