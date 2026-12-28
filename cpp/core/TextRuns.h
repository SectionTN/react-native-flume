#pragma once

#include <string>
#include <vector>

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

struct TextPieces {
  std::string text;
  std::string runs;
};

// What allowFontScaling and maxFontSizeMultiplier make of a text or a piece of one, given what the text around it has.
int fontScalingOf(const Value& text, int around);

// Sets error when a piece is not words or a text.
TextPieces flatten(const Value& pieces, const Style& style, int fontScaling, std::string& error,
                   std::vector<std::string>* unknownKeys);

}  // namespace flume
