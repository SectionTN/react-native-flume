#include "core/TouchedView.h"

#include <cmath>

namespace flume {

namespace {

struct Point {
  float x;
  float y;
};

// A point of the parent in the view's own space. Nothing for a view drawn at no size, which no point is in.
std::optional<Point> into(const Mounted& view, Point at) {
  const auto& [left, top, width, height] = view.lastFrame;
  if (!view.transformed) return Point{at.x - left, at.y - top};
  // The plane of the view goes to the screen by these three rows of its matrix, which is around the middle of its box.
  const Matrix& m = view.emittedTransform;
  const double a = m[0], b = m[4], c = m[12];
  const double d = m[1], e = m[5], f = m[13];
  const double g = m[3], h = m[7], i = m[15];
  const double determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (std::abs(determinant) < 1e-9) return std::nullopt;
  const double x = at.x - left - width / 2;
  const double y = at.y - top - height / 2;
  const double depth = (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d);
  if (depth == 0) return std::nullopt;
  return Point{static_cast<float>(((e * i - f * h) * x + (c * h - b * i) * y + (b * f - c * e)) / depth) + width / 2,
               static_cast<float>(((f * g - d * i) * x + (a * i - c * g) * y + (c * d - a * f)) / depth) + height / 2};
}

std::optional<TouchedAt> innermost(const Mounted& view, Point at) {
  if (view.touches == Touches::None) return std::nullopt;
  const bool inside = at.x >= 0 && at.y >= 0 && at.x < view.lastFrame[2] && at.y < view.lastFrame[3];
  if (view.touches != Touches::BoxOnly && (inside || !clips(view.type, view.style))) {
    for (auto child = view.children.rbegin(); child != view.children.rend(); ++child) {
      const auto there = into(**child, at);
      if (!there) continue;
      if (const auto found = innermost(**child, *there)) return found;
    }
  }
  if (!inside || view.touches == Touches::BoxNone) return std::nullopt;
  return TouchedAt{view.viewId, at.x, at.y};
}

std::optional<TouchedAt> inView(const Mounted& view, Point at, int viewId) {
  if (view.viewId == viewId) return TouchedAt{viewId, at.x, at.y};
  for (const auto& child : view.children) {
    const auto there = into(*child, at);
    if (!there) continue;
    if (const auto found = inView(*child, *there, viewId)) return found;
  }
  return std::nullopt;
}

const Mounted* pressedIn(const Mounted& view, const std::string& pressId) {
  if (view.pressId == pressId) return &view;
  for (const auto& child : view.children) {
    if (const Mounted* found = pressedIn(*child, pressId)) return found;
  }
  return nullptr;
}

}  // namespace

std::optional<TouchedAt> touchedAt(const Mounted& root, const std::string& pressId, float x, float y, int from) {
  const Mounted* pressed = pressId.empty() ? nullptr : pressedIn(root, pressId);
  if (pressed == nullptr) return std::nullopt;
  const Point at{x, y};
  if (from >= 0) {
    if (const auto found = inView(*pressed, at, from)) return found;
  }
  // A touch in the slop of the pressed view is on nothing in it.
  return innermost(*pressed, at).value_or(TouchedAt{pressed->viewId, x, y});
}

}  // namespace flume
