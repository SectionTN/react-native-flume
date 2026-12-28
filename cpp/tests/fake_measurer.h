#pragma once

#include <algorithm>
#include <cmath>

#include "core/TextMeasurer.h"

// Every character is fontSize / 2 wide and a line is fontSize + 4 high, so frames are integral.
struct FakeMeasurer : flume::TextMeasurer {
  int calls = 0;

  flume::TextMetrics measure(const flume::TextMeasureRequest& request) override {
    calls++;
    float textWidth = static_cast<float>(request.text.size()) * request.fontSize / 2;
    float lines = std::max(1.0f, std::ceil(textWidth / request.maxWidth));
    return {std::min(request.maxWidth, textWidth), lines * (request.fontSize + 4)};
  }

  std::vector<flume::TextLine> lines(const flume::TextMeasureRequest& request, float boxWidth) override {
    const float each = std::max(1.0f, std::floor(request.maxWidth * 2 / request.fontSize));
    const float size = static_cast<float>(request.text.size());
    std::vector<flume::TextLine> out;
    for (float at = 0; at < size; at += each) {
      const float end = std::min(size, at + each);
      const float top = static_cast<float>(out.size()) * (request.fontSize + 4);
      out.push_back({at, end, 0, top, boxWidth, request.fontSize + 4, 0, 0, 0, 0});
    }
    return out;
  }
};
