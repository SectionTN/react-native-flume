#pragma once

#include <memory>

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

  // NaN on an axis gives the row its own length there.
  Size measure(std::unique_ptr<Node> row, float width, float height);

 private:
  std::unique_ptr<TextMeasurer> text_;
  Layout layout_;
  Reconciler reconciler_;
};

}  // namespace flume
