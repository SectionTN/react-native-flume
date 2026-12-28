#pragma once

#include <array>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "core/Layout.h"
#include "core/Node.h"
#include "core/Reconciler.h"
#include "core/TextMeasurer.h"

namespace flume {

// Measures rows no view shows, on one thread of its own: it shares no tree, cache or text measurer with a list.
class RowMeasurer {
 public:
  struct Size {
    float width;
    float height;
  };

  RowMeasurer(std::unique_ptr<TextMeasurer> text, float pointScale)
      : text_(std::move(text)), layout_(*text_, pointScale), reconciler_(layout_) {}

  // What the app listens to in a row: the x, y, width and height of nodes in their parent, and the lines of texts.
  struct Heard {
    std::vector<std::pair<std::string, std::array<float, 4>>> layouts;
    std::vector<std::pair<std::string, std::vector<TextLine>>> lines;
  };

  // NaN on an axis gives the row its own length there.
  Size measure(std::unique_ptr<Node> row, float width, float height);
  // The nodes with a layoutId or a linesId, a parent before what is inside it.
  Heard hear(std::unique_ptr<Node> row, float width, float height);

 private:
  void collect(const Mounted& node, Heard& out);

  std::unique_ptr<TextMeasurer> text_;
  Layout layout_;
  Reconciler reconciler_;
};

}  // namespace flume
