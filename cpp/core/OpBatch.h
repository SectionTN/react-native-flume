#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "core/Node.h"
#include "core/Style.h"
#include "core/TextMeasurer.h"
#include "core/TextRuns.h"
#include "core/Value.h"

namespace flume {

enum class Op : int32_t {
  Create = 1,
  Remove = 2,
  Frame = 3,
  ViewStyle = 4,
  Text = 5,
  Image = 6,
  Pressable = 7,
  Accessibility = 8,
  Move = 9,
  ImageInsets = 10,
  Native = 11,
  Part = 12,
  Sides = 13,
  Transform = 14,
  Clip = 15,
  TextPlace = 16,
  Layout = 17,
  TextLines = 18,
  TextLinks = 19,
  PressRules = 20,
};
enum class ViewKind : int32_t { View = 0, Text = 1, Image = 2, Pressable = 3, Native = 4, React = 5 };
using Headers = std::vector<std::pair<std::string, std::string>>;

// The view operations of one bind as typed arrays, so a platform applies them in one call. Units are dp.
// Create 1: ints [1, id, kind, parentId, index]
// Remove 2: ints [2, id]
// Frame 3: ints [3, id]; floats [x, y, w, h]
// ViewStyle 4: ints [4, id, backgroundColor, borderColor, shadowColor]; floats [opacity, rTL, rTR, rBR, rBL, borderWidth, elevation, shadowOpacity, shadowRadius, shadowOffsetX, shadowOffsetY]
// Text 5: ints [5, id, textIdx, color, weight, lines, familyIdx (-1 none), italic, align, decoration, fontScaling, runsIdx (-1 none, TextRuns.h)]; floats [fontSize, maxWidth, lineHeight (0 none), letterSpacing, insetLeft, insetTop, insetRight]
// Image 6: ints [6, id, uriIdx, resizeMode, hasTint, tint, imageIdIdx (-1 none), headerCount, (keyIdx, valueIdx)...]; floats [w, h, rTL, rTR, rBR, rBL] (the bitmap's radii, the box's less the border)
// Pressable 7: ints [7, id, pressIdIdx, ripple (1 shown, 2 borderless, 4 foreground, 8 has a color, 16 in place of the opacity), 32 without a long press and 64 without a sound, its color]; floats [pressedOpacity, hitSlop top, right, bottom, left, the ripple's radius (-1 none)]
// Accessibility 8: ints [8, id, labelIdx, testIdIdx, roleIdx, hintIdx (each -1 none), state (Access in Node.h, with kIgnoresInvertColors and kHidden), accessible (-1 unset, 0, 1)]
// Move 9: ints [9, id, index]
// ImageInsets 10: ints [10, id]; floats [left, top, right, bottom], the padding and border around an image's bitmap
// Native 11: ints [11, id, nameIdx, valueIdx], the props that changed as an object, null for one that is gone
// Part 12: ints [12, id, part], once, as a place keeps its part for life
// Sides 13, right after the ViewStyle of a box whose border differs by side. A ViewStyle alone takes it away.
// ints [13, id, color of top, right, bottom, left]; floats [width of each, then the four radii of ViewStyle]
// Transform 14: ints [14, id]; floats [the 16 of Transform.h's Matrix], after layout, the identity for a view that lost its own
// TextPlace 16: ints [16, id, TextPlace]; floats [insetBottom], for a text that is not at the top of its box or was not
// Layout 17: ints [17, id, layoutIdIdx]; floats [x, y, w, h], after the frame of a node whose layout the app listens to
// TextLines 18: ints [18, id, linesIdIdx, how many]; floats [the 10 of TextMeasurer.h's TextLine for each], after its Text
// TextLinks 19: ints [19, id, how many, then start, end, idIdx and flags (1 no long press, 2 silent, 4 no highlight, 8 the whole box) of
// each], when a text has links or had some
// PressRules 20: ints [20, id, which of the TextLinks or -1 for a pressable, delayIn, delayOut, delayLong, least], floats [retention top,
// right, bottom, left], after the op of the pressable or of the links, which alone have React Native's defaults
// Clip 15: ints [15, id, whether the box cuts what is inside it at its border], for a box whose overflow is hidden or was
struct OpBatch {
  std::vector<int32_t> ints;
  std::vector<float> floats;
  std::vector<std::string> strings;
  std::vector<Value> values;
  float rootWidth = 0;
  float rootHeight = 0;
  float rawWidth = 0;  // before Yoga rounds them to whole px
  float rawHeight = 0;
  bool first = false;
  bool timed = false;  // stats are filled only while the engine's stats are on
  std::array<int64_t, 6> stats{};  // workletNs, reconcileNs, layoutNs, measureCalls, measureHits, first

  void create(int id, ViewKind kind, int parentId, int index);
  void remove(int id);
  void frame(int id, float x, float y, float w, float h);
  void layout(int id, const std::string& layoutId, const std::array<float, 4>& frame);
  void viewStyle(int id, const Style& s);
  void textLines(int id, const std::string& linesId, const std::vector<TextLine>& lines);
  void textLinks(int id, const std::vector<TextLink>& links);
  void pressRules(int id, int link, const PressRules& rules);
  void sides(int id, const Style& s);
  void transform(int id, const Matrix& matrix);
  void clip(int id, bool clips);
  void text(int id, const std::string& text, const std::string& runs, const Style& s, float maxWidth, int fontScaling, float insetLeft,
            float insetTop, float insetRight);
  void image(int id, const std::string& uri, const Style& s, ResizeMode mode, std::optional<uint32_t> tint,
             const Headers& headers, const std::string& imageId = {});
  void textPlace(int id, TextPlace place, float insetBottom);
  void pressable(int id, const std::string& pressId, float pressedOpacity, const std::array<float, 4>& hitSlop = {},
                 const Ripple& ripple = {}, bool takesLong = true, bool silent = false);
  // A pressable is a button unless it has a role of its own.
  void accessibility(int id, const std::string& label, const Access& access, bool pressable);
  void move(int id, int index);
  void imageInsets(int id, float left, float top, float right, float bottom);
  void native(int id, const std::string& name, Value props);
  void part(int id, int part);
  int opCount() const { return count_; }
  void clear();

 private:
  int32_t addString(const std::string& s);
  int32_t addStringOrNone(const std::string& s);  // -1 for an empty string
  int count_ = 0;
};

}  // namespace flume
