#include "core/TextRuns.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "core/TreeParser.h"

namespace flume {

namespace {

struct Look {
  Style style;
  int scaling;

  bool operator==(const Look& other) const {
    const Style &a = style, &b = other.style;
    return a.fontSize == b.fontSize && a.fontWeight == b.fontWeight && a.italic == b.italic &&
           a.letterSpacing == b.letterSpacing && a.lineHeight == b.lineHeight && a.decoration == b.decoration &&
           a.color == b.color && a.backgroundColor == b.backgroundColor && a.opacity == b.opacity &&
           a.fontFamily == b.fontFamily && scaling == other.scaling;
  }
};

struct Run {
  int from;
  int to;
  Look look;
};

int utf16Length(const std::string& text) {
  int units = 0;
  for (unsigned char byte : text) {
    if ((byte & 0xC0) != 0x80) units += byte >= 0xF0 ? 2 : 1;
  }
  return units;
}

// Nine digits give back the same float, so a size rounds to the same pixels in a piece and around it.
std::string number(float value) {
  char out[32];
  std::snprintf(out, sizeof(out), "%.9g", static_cast<double>(value));
  return out;
}

uint32_t faded(uint32_t color, float opacity) {
  const float alpha = static_cast<float>(color >> 24) * std::clamp(opacity, 0.f, 1.f);
  return (static_cast<uint32_t>(std::lround(alpha)) << 24) | (color & 0x00FFFFFFu);
}

// A name from an app's data cannot end its field or the run early.
std::string familyName(std::string name) {
  std::erase_if(name, [](char c) { return c == kFieldEnd || c == kRunEnd || c == '\0'; });
  return name;
}

std::string written(const std::vector<Run>& runs) {
  std::string out;
  for (const auto& [from, to, look] : runs) {
    const Style& s = look.style;
    const float opacity = s.opacity.value_or(1);
    for (const std::string& field :
         {std::to_string(from), std::to_string(to), number(s.fontSize), std::to_string(s.fontWeight),
          std::string(s.italic ? "1" : "0"), number(s.letterSpacing.value_or(0)), std::to_string(static_cast<int>(s.decoration)),
          std::to_string(faded(s.color.value_or(0xFF000000u), opacity)),
          std::to_string(faded(s.backgroundColor.value_or(0), opacity)), number(s.lineHeight.value_or(0)),
          std::to_string(look.scaling), familyName(s.fontFamily)}) {
      out += field;
      out += kFieldEnd;
    }
    out += kRunEnd;
  }
  return out;
}

struct Flattening {
  const Look& outer;
  std::string& error;
  std::vector<std::string>* unknownKeys;
  std::string text;
  std::vector<Run> runs;
  int length = 0;
  std::vector<TextLink> links = {};

  void add(const Value& piece, const Look& look) {
    switch (piece.kind()) {
      case Value::Kind::String: addWords(withoutNul(piece.asString()), look); break;
      case Value::Kind::Array:
        for (const Value& inner : piece.asArray()) add(inner, look);
        break;
      case Value::Kind::Object: addText(piece, look); break;
      case Value::Kind::Number: error = "a text holds a number that is not a string"; break;
      default: break;
    }
  }

  void addWords(const std::string& words, const Look& look) {
    const int from = length;
    text += words;
    length += utf16Length(words);
    if (length == from || look == outer) return;
    if (!runs.empty() && runs.back().to == from && runs.back().look == look) runs.back().to = length;
    else runs.push_back({from, length, look});
  }

  void addText(const Value& piece, const Look& look) {
    const Value* type = piece.get("type");
    if (type == nullptr || type->kind() != Value::Kind::String || type->asString() != "text") {
      error = "a text can only hold words and other texts";
      return;
    }
    const Value* words = piece.get("text");
    if (words == nullptr) return;
    Look own = look;
    if (const Value* style = piece.get("style"); style != nullptr && style->kind() == Value::Kind::Object) {
      own.style.apply(*style, unknownKeys);
    }
    own.scaling = fontScalingOf(piece, look.scaling);
    const Value* id = piece.get("id");
    if (id == nullptr || id->kind() != Value::Kind::String) {
      add(*words, own);
      return;
    }
    const size_t at = links.size();
    links.push_back(linkOf(piece, id->asString()));
    links[at].start = length;
    add(*words, own);
    links[at].end = length;
  }
};

}  // namespace

void readSides(const Value& value, std::array<float, 4>& sides) {
  if (value.kind() == Value::Kind::Number) {
    sides.fill(static_cast<float>(value.asNumber()));
    return;
  }
  if (value.kind() != Value::Kind::Object) return;
  size_t side = 0;
  for (const char* name : {"top", "right", "bottom", "left"}) {
    const Value* length = value.get(name);
    if (length != nullptr && length->kind() == Value::Kind::Number) sides[side] = static_cast<float>(length->asNumber());
    side++;
  }
}

PressRules pressRulesOf(const Value& element) {
  PressRules rules;
  const auto read = [&](const char* key, int& into) {
    const Value* given = element.get(key);
    if (given != nullptr && given->kind() == Value::Kind::Number) into = static_cast<int>(std::clamp(given->asNumber(), 0.0, 1e6));
  };
  read("delayPressIn", rules.delayIn);
  read("delayPressOut", rules.delayOut);
  read("delayLongPress", rules.delayLong);
  read("minPressDuration", rules.least);
  if (const Value* offset = element.get("pressRetentionOffset"); offset != nullptr) readSides(*offset, rules.retention);
  return rules;
}

TextLink linkOf(const Value& element, std::string id) {
  const auto is = [&](const char* key, bool value) {
    const Value* given = element.get(key);
    return given != nullptr && given->kind() == Value::Kind::Bool && given->asBool() == value;
  };
  return {.id = std::move(id), .takesLong = !is("longPress", false), .silent = is("silent", true), .highlights = !is("suppressHighlighting", true), .rules = pressRulesOf(element)};
}

int fontScalingOf(const Value& text, int around) {
  const Value* allows = text.get("allowFontScaling");
  const Value* most = text.get("maxFontSizeMultiplier");
  const bool scales = allows != nullptr && allows->kind() == Value::Kind::Bool ? allows->asBool() : around != 0;
  // Less than 1 is no limit, also where the text around it has one.
  int limit = around >= 1000 ? around : 0;
  if (most != nullptr && most->kind() == Value::Kind::Number) {
    const double given = most->asNumber();
    limit = given >= 1 ? static_cast<int>(std::lround(std::min(given, 1000.0) * 1000)) : 0;
  }
  if (!scales) return 0;
  return limit > 0 ? limit : 1;
}

TextPieces flatten(const Value& pieces, const Style& style, int fontScaling, std::string& error,
                   std::vector<std::string>* unknownKeys) {
  // The background and the opacity of the whole text are its box's, and only a piece has them on its words.
  Look outer{style, fontScaling};
  outer.style.backgroundColor.reset();
  outer.style.opacity.reset();
  Flattening flattening{outer, error, unknownKeys, {}, {}, 0};
  flattening.add(pieces, outer);
  return {std::move(flattening.text), written(flattening.runs), std::move(flattening.links)};
}

}  // namespace flume
