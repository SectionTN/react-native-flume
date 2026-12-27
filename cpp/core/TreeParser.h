#pragma once

#include <memory>
#include <string>
#include <vector>

#include "core/AppImages.h"
#include "core/Node.h"
#include "core/Value.h"

namespace flume {

struct ParseResult {
  std::unique_ptr<Node> root;  // null on error
  std::string error;
  std::vector<std::string> warnings;
};

// Validates the element shape; unknown keys are ignored, a pressable parses as a view for now.
ParseResult parseTree(const Value& value, std::vector<std::string>* unknownKeys = nullptr, const AppImages* images = nullptr);

// React Native draws nothing for a NUL character, and Android ends a string at it.
std::string withoutNul(std::string text);

}  // namespace flume
