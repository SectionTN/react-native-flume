#pragma once

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "core/Style.h"
#include "core/Value.h"

namespace flume {

enum class NodeType : uint8_t { View, Text, Image, Pressable, Native, React };

// One parsed element from renderCell, before it is matched against a holder's mounted tree.
struct Node {
  NodeType type = NodeType::View;
  Style style;
  std::string text;
  bool allowFontScaling = true;
  std::string imageUri;
  ResizeMode resizeMode = ResizeMode::Cover;
  std::optional<uint32_t> tintColor;
  std::vector<std::pair<std::string, std::string>> imageHeaders;
  std::string pressId;
  float pressedOpacity = 0.7f;
  std::string nativeName;  // the name a library registered its view under
  Value nativeProps;       // an object without nulls
  int part = 0;            // the React part that takes this place, whose children stand in until it has rendered
  std::string key;
  std::string testID;
  std::string accessibilityLabel;
  std::optional<bool> accessible;
  bool separator = false;  // the separator half of a composed row, left out of the row's label
  std::vector<std::unique_ptr<Node>> children;  // view, pressable and react only
};

}  // namespace flume
