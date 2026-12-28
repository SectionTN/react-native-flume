#pragma once

#include <array>
#include <string>
#include <vector>

#include "core/Press.h"
#include "core/Style.h"
#include "core/Value.h"

namespace flume {

// A text made of pieces: strings, and texts with a look of their own inside it. It is one string to measure and to draw, and
// each piece that looks different is a run of it, whose look has everything the text around it gave it.
//
// As a string, a run is its start and end in UTF-16 units, font size, weight, italic, letter spacing, decoration, color,
// background (0 for none), line height (0 for none), font scaling and family, kFieldEnd after each and kRunEnd after the last.
// Every part of a measure and of an op stays one value that way.
constexpr char kFieldEnd = '\x1f';
constexpr char kRunEnd = '\x1e';

// A part of a text that takes a press of its own, from start to end in UTF-16 units. A text that takes one itself is a link over its
// whole box.
struct TextLink {
  int start = 0;
  int end = 0;
  std::string id;
  bool takesLong = true;  // as a pressable's
  bool silent = false;
  bool highlights = true;  // iOS: grey while it is pressed
  bool wholeBox = false;
  PressRules rules;
  bool operator==(const TextLink&) const = default;
};

// The id and the flags of a link from the element it was given as.
TextLink linkOf(const Value& element, std::string id);

// The props of an element that React Native's Pressability takes too.
PressRules pressRulesOf(const Value& element);

// Sets the sides that value gives, one number for all of them or a number for some.
void readSides(const Value& value, std::array<float, 4>& sides);

struct TextPieces {
  std::string text;
  std::string runs;
  std::vector<TextLink> links;  // one inside another comes after it
};

// What allowFontScaling and maxFontSizeMultiplier make of a text or a piece of one, given what the text around it has.
int fontScalingOf(const Value& text, int around);

// Sets error when a piece is not words or a text.
TextPieces flatten(const Value& pieces, const Style& style, int fontScaling, std::string& error,
                   std::vector<std::string>* unknownKeys);

}  // namespace flume
