#pragma once

#include <algorithm>
#include <string_view>
#include <vector>

namespace flume {

struct TextMetrics {
  float width;
  float height;
};

// The font scale of a text. 0 keeps its sizes in dp whatever the user picked, 1 follows the user, and from 1000 on it follows up
// to that many thousandths, as maxFontSizeMultiplier does.
inline float fontScaleOf(int fontScaling, float scale) {
  if (fontScaling == 0) return 1;
  return fontScaling == 1 ? scale : std::min(scale, static_cast<float>(fontScaling) / 1000);
}

// Everything the platform needs to build the same text layout it draws; sizes in dp.
struct TextMeasureRequest {
  std::string_view text;
  float fontSize;
  int fontWeight;  // 0 when the style has none
  float maxWidth;
  int numberOfLines;
  std::string_view fontFamily;
  bool italic;
  float lineHeight;  // 0 for the font's own
  float letterSpacing;
  int textAlign;   // TextAlign
  int decoration;  // 1 underline, 2 line-through
  int fontScaling = 1;  // see fontScaleOf
  std::string_view runs{};       // the parts that look different, as TextRuns.h writes them
};

// A line of a laid out text, as React Native's onTextLayout tells it, in dp. Its words are from start to end, in UTF-16 units.
struct TextLine {
  float start, end, x, y, width, height, descender, capHeight, ascender, xHeight;
  bool operator==(const TextLine&) const = default;
};

// Implemented per platform with the same text layout the platform draws, so measured and drawn text agree.
class TextMeasurer {
 public:
  virtual ~TextMeasurer() = default;
  virtual TextMetrics measure(const TextMeasureRequest& request) = 0;
  // Laid out as measure does, and placed in a box of another width.
  virtual std::vector<TextLine> lines(const TextMeasureRequest& request, float boxWidth) = 0;
};

}  // namespace flume
