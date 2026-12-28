#pragma once

#include <array>
#include <memory>
#include <string>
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

  // The x, y, width and height of a node the app listens to, in its parent.
  struct Heard {
    std::string layoutId;
    std::array<float, 4> frame;
  };

  // NaN on an axis gives the row its own length there.
  Size measure(std::unique_ptr<Node> row, float width, float height);
  // The nodes with a layoutId, a parent before what is inside it.
  std::vector<Heard> layouts(std::unique_ptr<Node> row, float width, float height);

 private:
  std::unique_ptr<TextMeasurer> text_;
  Layout layout_;
  Reconciler reconciler_;
};

}  // namespace flume
