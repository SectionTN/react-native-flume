#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>

#include "core/OpBatch.h"
#include "core/TextRuns.h"

namespace flume {

// A platform view the platform keeps alive while it is in the tree.
using ViewHandle = void*;

struct ViewStyleSpec {
  uint32_t backgroundColor = 0;
  uint32_t borderColor = 0;
  uint32_t shadowColor = 0;
  float opacity = 1;
  std::array<float, 4> radii{};  // topLeft, topRight, bottomRight, bottomLeft
  float borderWidth = 0;
  float elevation = 0;
  float shadowOpacity = 0;
  float shadowRadius = 0;
  float shadowOffsetX = 0;
  float shadowOffsetY = 0;
};

// The border of a box whose sides differ: top, right, bottom and left.
struct SidesSpec {
  std::array<uint32_t, 4> colors{};
  std::array<float, 4> widths{};
  std::array<float, 4> radii{};  // as in ViewStyleSpec
};

struct TextSpec {
  std::string text;
  uint32_t color = 0;
  int fontWeight = 400;
  int numberOfLines = 0;
  std::string fontFamily;  // empty for the system font
  std::string runs;        // the parts that look different, as TextRuns.h writes them
  bool italic = false;
  int textAlign = 0;   // TextAlign
  int decoration = 0;  // 1 underline, 2 line-through
  int fontScaling = 1;  // see fontScaleOf in TextMeasurer.h
  float fontSize = 14;
  float maxWidth = 0;
  float lineHeight = 0;  // 0 for the font's own
  float letterSpacing = 0;
};

struct ImageSpec {
  std::string uri;
  int resizeMode = 0;  // ResizeMode
  std::string id;      // of an image somebody listens to
  std::optional<uint32_t> tint;
  Headers headers;
  float width = 0;
  float height = 0;
  std::array<float, 4> radii{};
};

// What a cell tree needs from the platform's views; the tests drive it with fakes.
class CellViews {
 public:
  virtual ~CellViews() = default;
  virtual ViewHandle root() = 0;
  virtual ViewHandle create(ViewKind kind) = 0;
  virtual void add(ViewHandle parent, ViewHandle child, int index) = 0;
  virtual void remove(ViewHandle parent, ViewHandle child) = 0;
  virtual void move(ViewHandle parent, ViewHandle child, int index) = 0;
  virtual void removeAll() = 0;
  virtual void frame(ViewHandle view, float x, float y, float width, float height) = 0;
  virtual void viewStyle(ViewHandle view, const ViewStyleSpec& style) = 0;
  // Comes right after the view's style, which has no border then. A style alone takes these away.
  virtual void sides(ViewHandle view, const SidesSpec& sides) = 0;
  virtual void clip(ViewHandle view, bool clips) = 0;
  virtual void transform(ViewHandle view, const Matrix& matrix) = 0;  // the identity takes it away
  virtual void text(ViewHandle view, const TextSpec& text, float insetLeft, float insetTop, float insetRight) = 0;
  // The parts of the text that take a press of their own, none for a text that has no more.
  virtual void textLinks(ViewHandle view, const std::vector<TextLink>& links) = 0;
  virtual void image(ViewHandle view, const ImageSpec& image) = 0;
  virtual void imageInsets(ViewHandle view, float left, float top, float right, float bottom) = 0;
  // The slop is top, right, bottom and left. Without takesLong a finger that stays down still gives a press.
  virtual void pressable(ViewHandle view, const std::string& pressId, float pressedOpacity,
                         const std::array<float, 4>& hitSlop, bool takesLong) = 0;
  // Comes after pressable or textLinks, which take the ones before away. The link is its place in textLinks, -1 for a pressable.
  virtual void pressRules(ViewHandle view, int link, const PressRules& rules) = 0;
  // The props that changed, null for one that is gone.
  virtual void native(ViewHandle view, const std::string& name, const Value& props) = 0;
  // A place keeps its part for life.
  virtual void part(ViewHandle view, int part) = 0;
  virtual void accessibility(ViewHandle view, const std::optional<std::string>& label, const Access& access) = 0;
  // The x, y, width and height of a node the app listens to, in its parent.
  virtual void layout(const std::string& layoutId, const std::array<float, 4>& frame) = 0;
  // The 10 numbers of TextLine for each line of a text the app listens to.
  virtual void textLines(const std::string& linesId, const std::vector<float>& lines) = 0;
};

// Applies op batches to a cell's views in process; units are points, which equal the core's dp.
class CellTree {
 public:
  explicit CellTree(CellViews& views) : views_(views) {}
  void apply(const OpBatch& batch);
  float rootWidth() const { return rootWidth_; }
  float rootHeight() const { return rootHeight_; }

 private:
  ViewHandle target(int id) const;
  void reset();

  CellViews& views_;
  std::unordered_map<int, ViewHandle> byId_;
  std::unordered_map<int, ViewHandle> parents_;
  float rootWidth_ = 0;
  float rootHeight_ = 0;
};

}  // namespace flume
