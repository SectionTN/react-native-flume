#include "adapter/ScrollSnap.h"

#include <algorithm>
#include <cmath>

namespace flume {

namespace {

constexpr double kSamePoint = 0.5;

// Content offsets and content order, where an inverted list counts from its visual bottom.
class Axis {
 public:
  Axis(const ListLayout& layout, const ScrollBox& box)
      : box_(box),
        viewport_(static_cast<float>(std::max(0.0, box.length - box.insetStart - box.insetEnd))),
        content_(layout.contentLength(viewport_)) {}

  float viewport() const { return viewport_; }
  // The mapping is its own inverse for an inverted list.
  double toContent(double offset) const { return box_.inverted ? flipped(offset) : offset + box_.insetStart; }
  double toOffset(double content) const { return box_.inverted ? flipped(content) : content - box_.insetStart; }
  // An offset the app gives counts as scrollToOffset's, which leaves the inset out.
  SnapConfig inContent(SnapConfig config) const {
    for (double& offset : config.offsets) offset += box_.inverted ? box_.insetEnd : box_.insetStart;
    return config;
  }
  double last() const { return std::max(0.0, content_ - viewport_); }

 private:
  double flipped(double at) const { return content_ - box_.length + box_.insetEnd - at; }

  const ScrollBox& box_;
  float viewport_;
  double content_;
};

}  // namespace

std::optional<SnapTarget> scrollSnap(const SnapConfig& config, const SnapRelease& release, const ListLayout& layout,
                                     const ScrollBox& box, const SnapMeasure& measure) {
  const Axis axis(layout, box);
  if (!config.active() || axis.viewport() <= 0) return std::nullopt;
  const SnapRelease given{axis.toContent(release.offset), axis.toContent(release.landing),
                          box.inverted ? -release.velocity : release.velocity};
  // A pull that ends past an edge bounces back to it, and a refresh spinner keeps its place.
  if (std::max(given.offset, given.landing) <= 0 || std::min(given.offset, given.landing) >= axis.last()) return std::nullopt;
  std::optional<SnapTarget> target = snapTarget(axis.inContent(config), given, layout, axis.viewport(), measure);
  if (target) target->offset = axis.toOffset(std::clamp(target->offset, 0.0, axis.last()));
  return target;
}

bool pagesAsScrollView(const SnapConfig& config, double offset, const ListLayout& layout, const ScrollBox& box) {
  if (!config.active() || !config.oneStep() || box.insetStart != 0 || box.insetEnd != 0 || box.length <= 0) return false;
  const double last = Axis(layout, box).last();
  const auto lands = [&](double from, double to) {
    const double velocity = to > from ? 1 : -1;
    const std::optional<SnapTarget> target = scrollSnap(config, {from, from + velocity * box.length, velocity}, layout, box);
    return target && std::abs(target->offset - to) < kSamePoint;
  };
  const double page = std::floor(offset / box.length);
  for (double at = std::max(0.0, page - 1); at <= page + 1 && at * box.length < last; at++) {
    const double from = at * box.length;
    const double to = std::min(from + box.length, last);
    if (!lands(from, to) || !lands(to, from)) return false;
  }
  return true;
}

std::optional<SnapPoint> scrollSnapPointAt(const SnapConfig& config, double offset, const ListLayout& layout, const ScrollBox& box) {
  const Axis axis(layout, box);
  if (axis.viewport() <= 0) return std::nullopt;
  return snapPointAt(axis.inContent(config), axis.toContent(offset), layout, axis.viewport());
}

std::optional<double> scrollSnapPointOffset(const SnapPoint& point, const SnapConfig& config, double offset,
                                            const ListLayout& layout, const ScrollBox& box) {
  const Axis axis(layout, box);
  const std::optional<double> kept = snapPointOffset(point, config, axis.toContent(offset), layout, axis.viewport());
  return kept ? std::optional(axis.toOffset(*kept)) : std::nullopt;
}

double scrollSnapOffsetOf(int index, SnapAlign align, const ListLayout& layout, const ScrollBox& box) {
  const Axis axis(layout, box);
  return axis.toOffset(snapOffsetOf(index, align, layout, axis.viewport()));
}

}  // namespace flume
