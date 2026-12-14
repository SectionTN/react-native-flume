#pragma once

#include <optional>

namespace flume {

struct ContentSize {
  double width = 0;
  double height = 0;
};

// The box on the scroll axis and the list's own length across it, as ScrollView's content container reports.
ContentSize contentSizeFor(bool horizontal, double box, double width, double height);

// Decides when onContentSizeChange goes out: on the first layout, even at zero, then on every change of half a pixel.
class ContentSizeWatch {
 public:
  std::optional<ContentSize> report(double width, double height, double pixel);
  void reset() { sent_.reset(); }

 private:
  std::optional<ContentSize> sent_;
};

}  // namespace flume
