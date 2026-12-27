#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

#include "core/Value.h"

namespace flume {

// Row vectors, so a move is in 12 to 14, as in React Native and Core Animation.
using Matrix = std::array<float, 16>;

constexpr Matrix kIdentity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};

struct TransformLength {
  float value = 0;
  bool percent = false;
  bool operator==(const TransformLength&) const = default;
};

struct TransformStep {
  enum class Kind : uint8_t { Matrix, Perspective, RotateX, RotateY, RotateZ, Scale, Translate, Skew };
  Kind kind;
  TransformLength x;  // the one value of a step that has one, angles in radians
  TransformLength y;
  std::vector<float> matrix;
  float z = 1;  // of a scale, which counts with a perspective
  bool operator==(const TransformStep&) const = default;
};

using TransformSteps = std::vector<TransformStep>;
using TransformOrigin = std::array<TransformLength, 3>;

// Both take React Native's array and string forms. A step that is not valid drops the whole transform, as there.
TransformSteps transformFrom(const Value& value);
std::optional<TransformOrigin> transformOriginFrom(const Value& value);

// Around the center of a box of this size, wherever the origin is.
Matrix matrixOf(const TransformSteps& steps, const std::optional<TransformOrigin>& origin, float width, float height);

}  // namespace flume
