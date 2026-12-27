#include "core/ReadingDirection.h"

#include <utility>

namespace flume {

namespace {

using Edges = std::array<Dimension, YGEdgeAll + 1>;

void move(Edges& edges, YGEdge from, YGEdge to) {
  if (edges[from].unit == Dimension::Unit::Undefined) return;
  edges[to] = std::exchange(edges[from], Dimension{});
}

void applyTo(Node& node, const ReadingDirection& direction, bool rightToLeft) {
  Style& style = node.style;
  if (style.direction.value_or(YGDirectionInherit) != YGDirectionInherit) {
    rightToLeft = *style.direction == YGDirectionRTL;
  }
  if (direction.swapsSides) {
    for (Edges* edges : {&style.margin, &style.padding, &style.position}) {
      move(*edges, YGEdgeLeft, YGEdgeStart);
      move(*edges, YGEdgeRight, YGEdgeEnd);
    }
    if (rightToLeft) {
      std::swap(style.borderRadii[0], style.borderRadii[1]);
      std::swap(style.borderRadii[2], style.borderRadii[3]);
      std::swap(style.sideWidths[1], style.sideWidths[3]);
      std::swap(style.sideColors[1], style.sideColors[3]);
    }
  }
  if (node.type == NodeType::Text) {
    if (style.textAlign == TextAlign::Auto && direction.alignsText) style.textAlign = TextAlign::Left;
    if (rightToLeft && style.textAlign == TextAlign::Left) {
      style.textAlign = TextAlign::Right;
    } else if (rightToLeft && style.textAlign == TextAlign::Right) {
      style.textAlign = TextAlign::Left;
    } else if (rightToLeft && style.textAlign == TextAlign::Justify && direction.alignsText) {
      style.textAlign = TextAlign::JustifyRight;
    }
  }
  for (auto& child : node.children) applyTo(*child, direction, rightToLeft);
}

}  // namespace

void applyDirection(Node& row, const ReadingDirection& direction) {
  applyTo(row, direction, direction.rightToLeft);
  if (direction.rightToLeft && row.style.direction.value_or(YGDirectionInherit) == YGDirectionInherit) {
    row.style.direction = YGDirectionRTL;
  }
}

}  // namespace flume
