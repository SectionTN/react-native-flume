#include "core/Transform.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <numbers>
#include <string>
#include <string_view>

#include "core/Number.h"

namespace flume {

namespace {

using Kind = TransformStep::Kind;

bool isSpace(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f'; }

std::string_view trimmed(std::string_view text) {
  while (!text.empty() && isSpace(text.front())) text.remove_prefix(1);
  while (!text.empty() && isSpace(text.back())) text.remove_suffix(1);
  return text;
}

struct Measure {
  double value;
  std::string_view unit;
};

// A number and the letters or the percent sign after it.
std::optional<Measure> measureOf(std::string_view text) {
  text = trimmed(text);
  size_t end = text.size();
  while (end > 0 && (std::isalpha(static_cast<unsigned char>(text[end - 1])) || text[end - 1] == '%')) end--;
  auto value = parseNumber(text.substr(0, end), true);
  if (!value || !std::isfinite(*value)) return std::nullopt;
  return Measure{*value, text.substr(end)};
}

std::optional<float> numberOf(const Value& value) {
  if (value.kind() == Value::Kind::Number && std::isfinite(value.asNumber())) return static_cast<float>(value.asNumber());
  if (value.kind() != Value::Kind::String) return std::nullopt;
  auto measure = measureOf(value.asString());
  if (!measure || !measure->unit.empty()) return std::nullopt;
  return static_cast<float>(measure->value);
}

std::optional<TransformLength> lengthOf(const Value& value) {
  if (value.kind() != Value::Kind::String) {
    auto n = numberOf(value);
    return n ? std::optional(TransformLength{*n, false}) : std::nullopt;
  }
  auto measure = measureOf(value.asString());
  if (!measure || !(measure->unit.empty() || measure->unit == "px" || measure->unit == "%")) return std::nullopt;
  return TransformLength{static_cast<float>(measure->value), measure->unit == "%"};
}

std::optional<float> angleOf(const Value& value) {
  if (value.kind() != Value::Kind::String) return numberOf(value);
  auto measure = measureOf(value.asString());
  if (!measure) return std::nullopt;
  constexpr double kHalfTurn = std::numbers::pi;
  double turned = measure->value;
  if (measure->unit == "deg") turned *= kHalfTurn / 180;
  else if (measure->unit == "grad") turned *= kHalfTurn / 200;
  else if (measure->unit == "turn") turned *= kHalfTurn * 2;
  else if (measure->unit != "rad" && !(measure->unit.empty() && turned == 0)) return std::nullopt;
  return static_cast<float>(turned);
}

std::optional<TransformStep> stepOf(Kind kind, std::optional<TransformLength> x, std::optional<TransformLength> y) {
  if (!x || !y) return std::nullopt;
  return TransformStep{kind, *x, *y, {}, 1};
}

std::optional<TransformLength> plain(std::optional<float> number) {
  return number ? std::optional(TransformLength{*number, false}) : std::nullopt;
}

std::optional<TransformStep> matrixStep(const Value& value) {
  if (value.kind() != Value::Kind::Array) return std::nullopt;
  std::vector<float> given;
  for (const Value& item : value.asArray()) {
    auto n = numberOf(item);
    if (!n) return std::nullopt;
    given.push_back(*n);
  }
  if (given.size() == 6) given = {given[0], given[1], 0, given[2], given[3], 0, given[4], given[5], 1};
  if (given.size() == 9) {
    given = {given[0], given[1], 0, given[2], given[3], given[4], 0, given[5], 0, 0, 1, 0, given[6], given[7], 0, given[8]};
  }
  if (given.size() != 16) return std::nullopt;
  return TransformStep{Kind::Matrix, {}, {}, std::move(given), 1};
}

// One value, or the two of an array.
std::optional<TransformStep> stepFrom(const std::string& name, const Value& value) {
  const TransformLength none;
  const TransformLength one{1, false};
  const Value* first = &value;
  const Value* second = nullptr;
  if (value.kind() == Value::Kind::Array && name != "matrix") {
    const auto& items = value.asArray();
    if (items.empty()) return std::nullopt;
    first = &items[0];
    if (items.size() > 1) second = &items[1];
  }
  if (name == "matrix") return matrixStep(value);
  if (name == "perspective") return stepOf(Kind::Perspective, lengthOf(*first), none);
  if (name == "rotate" || name == "rotateZ") return stepOf(Kind::RotateZ, plain(angleOf(*first)), none);
  if (name == "rotateX") return stepOf(Kind::RotateX, plain(angleOf(*first)), none);
  if (name == "rotateY") return stepOf(Kind::RotateY, plain(angleOf(*first)), none);
  if (name == "skewX") return stepOf(Kind::Skew, plain(angleOf(*first)), none);
  if (name == "skewY") return stepOf(Kind::Skew, none, plain(angleOf(*first)));
  if (name == "scaleX") return stepOf(Kind::Scale, plain(numberOf(*first)), one);
  if (name == "scaleY") return stepOf(Kind::Scale, one, plain(numberOf(*first)));
  if (name == "translateX") return stepOf(Kind::Translate, lengthOf(*first), none);
  if (name == "translateY") return stepOf(Kind::Translate, none, lengthOf(*first));
  if (name == "scale") {
    auto step = stepOf(Kind::Scale, plain(numberOf(*first)), plain(numberOf(second != nullptr ? *second : *first)));
    if (step && second == nullptr) step->z = step->x.value;
    return step;
  }
  if (name == "translate" || name == "translate3d") {
    return stepOf(Kind::Translate, lengthOf(*first), second != nullptr ? lengthOf(*second) : none);
  }
  return std::nullopt;
}

// The words between spaces or commas.
Value wordsOf(std::string_view text) {
  Value::Array words;
  size_t at = 0;
  while (at < text.size()) {
    if (isSpace(text[at]) || text[at] == ',') {
      at++;
      continue;
    }
    const size_t from = at;
    while (at < text.size() && !isSpace(text[at]) && text[at] != ',') at++;
    words.emplace_back(std::string(text.substr(from, at - from)));
  }
  return Value(std::move(words));
}

// "rotate(45deg) scale(2)" as the steps of the array form. What is between the steps does not count, as in React Native.
std::vector<std::pair<std::string, Value>> stepsOf(std::string_view text) {
  std::vector<std::pair<std::string, Value>> steps;
  while (true) {
    const size_t open = text.find('(');
    const size_t close = open == std::string_view::npos ? open : text.find(')', open);
    if (close == std::string_view::npos) return steps;
    size_t from = open;
    while (from > 0 && std::isalnum(static_cast<unsigned char>(text[from - 1]))) from--;
    if (from < open && close > open + 1) {
      steps.emplace_back(std::string(text.substr(from, open - from)), wordsOf(text.substr(open + 1, close - open - 1)));
    }
    text = text.substr(close + 1);
  }
}

Matrix product(const Matrix& first, const Matrix& then) {
  Matrix out{};
  for (int row = 0; row < 4; row++) {
    for (int column = 0; column < 4; column++) {
      for (int k = 0; k < 4; k++) out[row * 4 + column] += first[row * 4 + k] * then[k * 4 + column];
    }
  }
  return out;
}

Matrix moved(float x, float y, float z) {
  Matrix m = kIdentity;
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

float resolved(const TransformLength& length, float size) { return length.percent ? size * length.value / 100 : length.value; }

Matrix matrixOf(const TransformStep& step, float width, float height) {
  Matrix m = kIdentity;
  const float x = step.x.value;
  const float y = step.y.value;
  switch (step.kind) {
    case Kind::Matrix:
      std::copy(step.matrix.begin(), step.matrix.end(), m.begin());
      break;
    case Kind::Perspective:
      if (x != 0) m[11] = -1 / x;
      break;
    case Kind::RotateX:
      m[5] = m[10] = std::cos(x);
      m[6] = std::sin(x);
      m[9] = -std::sin(x);
      break;
    case Kind::RotateY:
      m[0] = m[10] = std::cos(x);
      m[2] = -std::sin(x);
      m[8] = std::sin(x);
      break;
    case Kind::RotateZ:
      m[0] = m[5] = std::cos(x);
      m[1] = std::sin(x);
      m[4] = -std::sin(x);
      break;
    case Kind::Scale:
      m[0] = x;
      m[5] = y;
      m[10] = step.z;
      break;
    case Kind::Translate: return moved(resolved(step.x, width), resolved(step.y, height), 0);
    case Kind::Skew:
      m[4] = std::tan(x);
      m[1] = std::tan(y);
      break;
  }
  return m;
}

}  // namespace

TransformSteps transformFrom(const Value& value) {
  std::vector<std::pair<std::string, Value>> given;
  if (value.kind() == Value::Kind::String) {
    given = stepsOf(value.asString());
  } else if (value.kind() == Value::Kind::Array) {
    for (const Value& item : value.asArray()) {
      if (item.kind() != Value::Kind::Object || item.asObject().size() != 1) return {};
      given.push_back(item.asObject().front());
    }
  }
  TransformSteps steps;
  for (const auto& [name, step] : given) {
    auto parsed = stepFrom(name, step);
    if (!parsed || (parsed->kind == Kind::Matrix && given.size() > 1)) return {};
    steps.push_back(std::move(*parsed));
  }
  return steps;
}

std::optional<TransformOrigin> transformOriginFrom(const Value& value) {
  const Value words = value.kind() == Value::Kind::String ? wordsOf(value.asString()) : value;
  if (words.kind() != Value::Kind::Array || words.asArray().empty() || words.asArray().size() > 3) return std::nullopt;
  TransformOrigin origin{TransformLength{50, true}, TransformLength{50, true}, TransformLength{}};
  size_t axis = 0;
  for (const Value& word : words.asArray()) {
    const std::string name = word.kind() == Value::Kind::String ? word.asString() : "";
    if (name == "left" || name == "right") {
      // "top left" names the vertical side first.
      origin[0] = {name == "left" ? 0.f : 100.f, true};
    } else if (name == "top" || name == "bottom") {
      origin[1] = {name == "top" ? 0.f : 100.f, true};
    } else if (name != "center") {
      auto length = lengthOf(word);
      if (!length || (axis == 2 && length->percent)) return std::nullopt;
      origin[axis] = *length;
    }
    axis++;
  }
  return origin;
}

Matrix matrixOf(const TransformSteps& steps, const std::optional<TransformOrigin>& origin, float width, float height) {
  // The last step of the list is the first to change the box.
  Matrix out = kIdentity;
  for (const TransformStep& step : steps) out = product(matrixOf(step, width, height), out);
  if (origin) {
    const float x = resolved((*origin)[0], width) - width / 2;
    const float y = resolved((*origin)[1], height) - height / 2;
    const float z = (*origin)[2].value;
    out = product(product(moved(-x, -y, -z), out), moved(x, y, z));
  }
  return out;
}

}  // namespace flume
