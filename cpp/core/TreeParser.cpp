#include "core/TreeParser.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "core/Color.h"
#include "core/TextRuns.h"

namespace flume {
namespace {

const std::string* stringAt(const Value& value, const char* key) {
  const Value* v = value.get(key);
  return v != nullptr && v->kind() == Value::Kind::String ? &v->asString() : nullptr;
}

Touches touchesOf(const std::string& name) {
  if (name == "none") return Touches::None;
  if (name == "box-none") return Touches::BoxNone;
  return name == "box-only" ? Touches::BoxOnly : Touches::Auto;
}

std::optional<ResizeMode> resizeModeOf(const std::string& name) {
  if (name == "cover") return ResizeMode::Cover;
  if (name == "contain") return ResizeMode::Contain;
  if (name == "stretch") return ResizeMode::Stretch;
  if (name == "center") return ResizeMode::Center;
  return std::nullopt;
}

// As Pressable does, a ripple without a color, a radius or borderless is none.
void parseRipple(const Value& value, Ripple& ripple) {
  if (const Value* flag = value.get("borderless"); flag != nullptr && flag->kind() == Value::Kind::Bool) {
    ripple.shown = true;
    ripple.borderless = flag->asBool();
  }
  if (const Value* flag = value.get("foreground"); flag != nullptr && flag->kind() == Value::Kind::Bool) {
    ripple.foreground = flag->asBool();
  }
  if (const Value* radius = value.get("radius"); radius != nullptr && radius->kind() == Value::Kind::Number) {
    ripple.shown = true;
    ripple.radius = static_cast<float>(radius->asNumber());
  }
  const std::string* name = stringAt(value, "color");
  if (name == nullptr) return;
  ripple.shown = true;
  ripple.color = parseColor(*name);
  const Value* alpha = value.get("alpha");
  if (!ripple.color || alpha == nullptr || alpha->kind() != Value::Kind::Number) return;
  const double part = std::clamp(alpha->asNumber(), 0.0, 1.0);
  const auto opacity = static_cast<uint32_t>(std::lround((*ripple.color >> 24) * part));
  ripple.color = (*ripple.color & 0x00ffffffu) | (opacity << 24);
}

// One number for every side, or a number for some of them.
void parseHitSlop(const Value& value, Node& node) {
  if (value.kind() == Value::Kind::Number) {
    node.hitSlop.fill(static_cast<float>(value.asNumber()));
    return;
  }
  if (value.kind() != Value::Kind::Object) return;
  size_t side = 0;
  for (const char* name : {"top", "right", "bottom", "left"}) {
    const Value* length = value.get(name);
    if (length != nullptr && length->kind() == Value::Kind::Number) node.hitSlop[side] = static_cast<float>(length->asNumber());
    side++;
  }
}

// AccessibilityState as Access packs it.
int packedState(const Value& value) {
  int packed = 0;
  int shift = 0;
  for (const char* name : {"disabled", "selected", "checked", "busy", "expanded"}) {
    const Value* state = value.get(name);
    if (state != nullptr && state->kind() == Value::Kind::Bool) packed |= (state->asBool() ? 2 : 1) << shift;
    if (const std::string* word = stringAt(value, name); word != nullptr && *word == "mixed") packed |= 3 << shift;
    shift += 2;
  }
  return packed;
}

void parseAccess(const Value& value, Access& access) {
  if (const std::string* testID = stringAt(value, "testID")) access.testID = *testID;
  if (const std::string* role = stringAt(value, "accessibilityRole")) access.role = *role;
  if (const std::string* hint = stringAt(value, "accessibilityHint")) access.hint = *hint;
  if (const Value* state = value.get("accessibilityState"); state != nullptr && state->kind() == Value::Kind::Object) {
    access.state = packedState(*state);
  }
  if (const Value* ignores = value.get("accessibilityIgnoresInvertColors");
      ignores != nullptr && ignores->kind() == Value::Kind::Bool) {
    access.ignoresInvertColors = ignores->asBool();
  }
  if (const Value* hidden = value.get("accessibilityElementsHidden");
      hidden != nullptr && hidden->kind() == Value::Kind::Bool) {
    access.hidden = hidden->asBool();
  }
  if (const Value* accessible = value.get("accessible");
      accessible != nullptr && accessible->kind() == Value::Kind::Bool) {
    access.accessible = accessible->asBool();
  }
}

// What parsing a tree reads from and reports to.
struct Parsing {
  std::vector<std::string>* unknownKeys;
  const AppImages* images;
  std::string error;
  std::vector<std::string> warnings;
};

// An image whose style has no size takes the one of its source, as React Native's Image does.
void takeSize(Node& node, float width, float height) {
  using Unit = Dimension::Unit;
  if (width > 0 && node.style.width.unit == Unit::Undefined) node.style.width = {Unit::Point, width};
  if (height > 0 && node.style.height.unit == Unit::Undefined) node.style.height = {Unit::Point, height};
}

float lengthAt(const Value& value, const char* key) {
  const Value* v = value.get(key);
  return v != nullptr && v->kind() == Value::Kind::Number ? static_cast<float>(v->asNumber()) : 0;
}

void parseSource(const Value& source, Node& node, Parsing& parsing) {
  if (source.kind() == Value::Kind::String) {
    node.imageUri = source.asString();
    return;
  }
  if (source.kind() == Value::Kind::Number) {
    const int number = static_cast<int>(source.asNumber());
    auto image = parsing.images != nullptr ? parsing.images->find(number) : std::nullopt;
    if (!image) {
      parsing.warnings.push_back("cell.image got " + std::to_string(number) + ", which is not an image of the app");
      return;
    }
    node.imageUri = std::move(image->uri);
    takeSize(node, image->width, image->height);
    return;
  }
  if (const std::string* uri = stringAt(source, "uri")) node.imageUri = *uri;
  takeSize(node, lengthAt(source, "width"), lengthAt(source, "height"));
  if (const Value* headers = source.get("headers"); headers != nullptr) {
    for (const auto& [name, value] : headers->asObject()) {
      if (value.kind() == Value::Kind::String) node.imageHeaders.emplace_back(name, value.asString());
    }
  }
}

bool parseNative(const Value& value, Node& node, std::string& error) {
  const std::string* name = stringAt(value, "name");
  if (name == nullptr || name->empty()) {
    error = "native element without a view name";
    return false;
  }
  node.nativeName = *name;
  Value::Object props;
  if (const Value* given = value.get("props"); given != nullptr && given->kind() != Value::Kind::Null) {
    if (given->kind() != Value::Kind::Object) {
      error = "the props of the native view " + *name + " are not an object";
      return false;
    }
    for (const auto& entry : given->asObject()) {
      if (entry.second.kind() != Value::Kind::Null) props.push_back(entry);
    }
  }
  node.nativeProps = Value(std::move(props));
  return true;
}

std::unique_ptr<Node> parseNode(const Value& value, Parsing& parsing) {
  std::string& error = parsing.error;
  const std::string* type = stringAt(value, "type");
  if (type == nullptr) {
    error = "cell is not an element";
    return nullptr;
  }
  auto node = std::make_unique<Node>();
  if (*type == "view") {
    node->type = NodeType::View;
  } else if (*type == "pressable") {
    node->type = NodeType::Pressable;
  } else if (*type == "text") {
    node->type = NodeType::Text;
  } else if (*type == "image") {
    node->type = NodeType::Image;
    if (const std::string* id = stringAt(value, "id")) node->imageId = *id;
  } else if (*type == "native") {
    node->type = NodeType::Native;
    if (!parseNative(value, *node, error)) return nullptr;
  } else if (*type == "react") {
    node->type = NodeType::React;
    const Value* part = value.get("part");
    if (part == nullptr || part->kind() != Value::Kind::Number) {
      error = "react element without what cellPart returned";
      return nullptr;
    }
    node->part = static_cast<int>(part->asNumber());
  } else {
    error = "unknown element type: " + *type;
    return nullptr;
  }
  if (const Value* style = value.get("style"); style != nullptr && style->kind() == Value::Kind::Object) {
    node->style = Style::fromValue(*style, parsing.unknownKeys);
  }
  if (const std::string* text = stringAt(value, "text")) node->text = withoutNul(*text);
  node->fontScaling = fontScalingOf(value, node->fontScaling);
  if (const Value* pieces = value.get("text"); pieces != nullptr && pieces->kind() == Value::Kind::Array) {
    TextPieces flat = flatten(*pieces, node->style, node->fontScaling, error, parsing.unknownKeys);
    if (!error.empty()) return nullptr;
    node->text = std::move(flat.text);
    node->runs = std::move(flat.runs);
    node->links = std::move(flat.links);
  }
  if (const std::string* key = stringAt(value, "key")) node->key = *key;
  if (const std::string* id = stringAt(value, "linesId")) node->linesId = *id;
  if (const std::string* id = stringAt(value, "layoutId")) node->layoutId = *id;
  if (const std::string* touches = stringAt(value, "pointerEvents")) node->touches = touchesOf(*touches);
  if (const std::string* id = stringAt(value, "id")) node->pressId = *id;
  if (node->type == NodeType::Text && !node->pressId.empty()) {
    TextLink whole = linkOf(value, node->pressId);
    whole.wholeBox = true;
    node->links.insert(node->links.begin(), std::move(whole));
  }
  if (const Value* opacity = value.get("pressedOpacity"); opacity != nullptr && opacity->kind() == Value::Kind::Number) {
    node->pressedOpacity = static_cast<float>(opacity->asNumber());
  }
  if (const Value* takes = value.get("longPress"); takes != nullptr && takes->kind() == Value::Kind::Bool) {
    node->takesLong = takes->asBool();
  }
  if (const Value* silent = value.get("silent"); silent != nullptr && silent->kind() == Value::Kind::Bool) {
    node->silent = silent->asBool();
  }
  if (const Value* slop = value.get("hitSlop"); slop != nullptr) parseHitSlop(*slop, *node);
  if (const Value* ripple = value.get("android_ripple"); ripple != nullptr) parseRipple(*ripple, node->ripple);
  node->ripple.alone = node->ripple.shown && value.get("pressedOpacity") == nullptr;
  if (const std::string* label = stringAt(value, "accessibilityLabel")) node->accessibilityLabel = *label;
  parseAccess(value, node->access);
  if (const Value* source = value.get("source"); source != nullptr) parseSource(*source, *node, parsing);
  // The element props win over the same keys given in the style.
  node->resizeMode = node->style.resizeMode.value_or(ResizeMode::Cover);
  if (const std::string* mode = stringAt(value, "resizeMode")) {
    if (auto parsed = resizeModeOf(*mode)) node->resizeMode = *parsed;
  }
  node->tintColor = node->style.tintColor;
  if (const std::string* tint = stringAt(value, "tintColor")) {
    if (auto color = parseColor(*tint)) node->tintColor = *color;
  }
  // Text, image and native are leaves: Yoga refuses children under a node with a measure function.
  bool container = node->type == NodeType::View || node->type == NodeType::Pressable || node->type == NodeType::React;
  if (const Value* children = value.get("children");
      container && children != nullptr && children->kind() == Value::Kind::Array) {
    const auto& items = children->asArray();
    node->children.reserve(items.size());
    for (size_t i = 0; i < items.size(); i++) {
      // What a condition leaves in the place of a child, which React leaves out too.
      if (items[i].kind() == Value::Kind::Null || items[i].kind() == Value::Kind::Bool) continue;
      if (items[i].kind() != Value::Kind::Object) {
        error = "child " + std::to_string(i) + " is not an element";
        return nullptr;
      }
      auto child = parseNode(items[i], parsing);
      if (child == nullptr) return nullptr;
      node->children.push_back(std::move(child));
    }
  }
  return node;
}

}  // namespace

namespace {

// A cell whose one box is laid out as the root it was: as long as the cell, and without what a parent does with its child.
std::unique_ptr<Node> cellAround(std::unique_ptr<Node> root) {
  auto cell = std::make_unique<Node>();
  if (root->type == NodeType::View) {
    cell->accessibilityLabel = std::exchange(root->accessibilityLabel, {});
    cell->access = std::exchange(root->access, {});
  }
  clearParentLayout(root->style);
  const Dimension::Unit height = root->style.height.unit;
  const bool own = height == Dimension::Unit::Point || height == Dimension::Unit::Percent;
  if (!own && !root->style.aspectRatio) root->style.flexGrow = 1;
  cell->children.push_back(std::move(root));
  return cell;
}

}  // namespace

std::string withoutNul(std::string text) {
  std::erase(text, '\0');
  return text;
}

ParseResult parseTree(const Value& value, std::vector<std::string>* unknownKeys, const AppImages* images) {
  ParseResult result;
  if (value.kind() != Value::Kind::Object) {
    result.error = "cell is not an element";
    return result;
  }
  Parsing parsing{unknownKeys, images, {}, {}};
  result.root = parseNode(value, parsing);
  result.error = std::move(parsing.error);
  result.warnings = std::move(parsing.warnings);
  // The root is the cell's own view, a box that the list moves, so anything that is not a box sits in it. So does one with a
  // transform, also an empty one, or the row would be built again when its steps come and go.
  if (result.root != nullptr) {
    const bool box = result.root->type == NodeType::View || result.root->type == NodeType::Pressable;
    if (box && result.root->style.transform) result.root = cellAround(std::move(result.root));
    else if (!box) {
      auto cell = std::make_unique<Node>();
      cell->children.push_back(std::move(result.root));
      result.root = std::move(cell);
    }
  }
  return result;
}

}  // namespace flume
