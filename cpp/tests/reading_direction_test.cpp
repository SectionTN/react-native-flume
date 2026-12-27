#include "doctest.h"

#include "core/ReadingDirection.h"
#include "core/TreeParser.h"
#include "values.h"

namespace {

using flume::Dimension;
using flume::ReadingDirection;
using flume::TextAlign;

flume::ParseResult turned(const flume::Value& row, const ReadingDirection& direction) {
  auto parsed = flume::parseTree(row);
  flume::applyDirection(*parsed.root, direction);
  return parsed;
}

flume::Value text(const char* align) {
  return obj({{"type", V("text")}, {"text", V("a")}, {"style", obj({{"textAlign", V(align)}})}});
}

const ReadingDirection kRightToLeft{.rightToLeft = true, .swapsSides = true};

}  // namespace

TEST_CASE("a row keeps its styles in an app that reads left to right") {
  const auto row = obj({{"type", V("view")}, {"style", obj({{"paddingLeft", V(8)}, {"borderTopLeftRadius", V(4)}})},
                        {"children", arr({text("left"), text("auto")})}});
  auto plain = flume::parseTree(row);
  auto same = turned(row, {});
  CHECK(same.root->style == plain.root->style);
  CHECK(same.root->children[0]->style == plain.root->children[0]->style);
  CHECK(same.root->children[1]->style == plain.root->children[1]->style);
}

TEST_CASE("the borders of the left and the right trade places in a row that reads right to left") {
  const auto row = obj({{"type", V("view")}, {"style", obj({{"borderLeftWidth", V(4)}, {"borderLeftColor", V("#00f")}})}});
  auto parsed = turned(row, kRightToLeft);
  CHECK(parsed.root->style.sideWidths[1] == 4);
  CHECK_FALSE(parsed.root->style.sideWidths[3].has_value());
  CHECK(parsed.root->style.sideColors[1].has_value());
}

TEST_CASE("left and right trade places in a row that reads right to left") {
  auto row = turned(obj({{"type", V("view")},
                         {"style", obj({{"paddingLeft", V(8)}, {"marginRight", V(6)}, {"left", V(2)}, {"paddingTop", V(3)},
                                        {"borderTopLeftRadius", V(4)}, {"borderBottomRightRadius", V(5)}})},
                         {"children", arr({text("left"), text("right"), text("center"), text("auto")})}}),
                    kRightToLeft);
  const flume::Style& style = row.root->style;
  CHECK(style.direction == YGDirectionRTL);
  CHECK(style.padding[YGEdgeStart].value == 8);
  CHECK(style.padding[YGEdgeLeft].unit == Dimension::Unit::Undefined);
  CHECK(style.padding[YGEdgeTop].value == 3);
  CHECK(style.margin[YGEdgeEnd].value == 6);
  CHECK(style.position[YGEdgeStart].value == 2);
  CHECK(style.borderRadii[1] == 4);
  CHECK_FALSE(style.borderRadii[0].has_value());
  CHECK(style.borderRadii[3] == 5);
  const auto& texts = row.root->children;
  CHECK(texts[0]->style.textAlign == TextAlign::Right);
  CHECK(texts[1]->style.textAlign == TextAlign::Left);
  CHECK(texts[2]->style.textAlign == TextAlign::Center);
  CHECK(texts[3]->style.textAlign == TextAlign::Auto);
}

TEST_CASE("without the swap only start, end and the text turn") {
  auto row = turned(obj({{"type", V("view")}, {"style", obj({{"paddingLeft", V(8)}, {"borderTopLeftRadius", V(4)}})},
                         {"children", arr({text("left")})}}),
                    {.rightToLeft = true});
  CHECK(row.root->style.direction == YGDirectionRTL);
  CHECK(row.root->style.padding[YGEdgeLeft].value == 8);
  CHECK(row.root->style.borderRadii[0] == 4);
  CHECK(row.root->children[0]->style.textAlign == TextAlign::Right);
}

TEST_CASE("a view's own direction wins over the list's") {
  auto row = turned(obj({{"type", V("view")}, {"style", obj({{"direction", V("ltr")}, {"borderTopLeftRadius", V(4)}})},
                         {"children", arr({text("left")})}}),
                    kRightToLeft);
  CHECK(row.root->style.direction == YGDirectionLTR);
  CHECK(row.root->style.borderRadii[0] == 4);
  CHECK(row.root->children[0]->style.textAlign == TextAlign::Left);
}

TEST_CASE("a text without textAlign takes the side of its row where the platform asks for it") {
  const auto row = obj({{"type", V("view")}, {"children", arr({text("auto")})}});
  CHECK(turned(row, {.alignsText = true}).root->children[0]->style.textAlign == TextAlign::Left);
  CHECK(turned(row, {.rightToLeft = true, .alignsText = true}).root->children[0]->style.textAlign == TextAlign::Right);
}

TEST_CASE("a list that turns inside a left to right app keeps left and right, as React rows do") {
  auto row = turned(obj({{"type", V("view")}, {"style", obj({{"paddingLeft", V(20)}, {"paddingStart", V(3)}})}}), {.rightToLeft = true});
  CHECK(row.root->style.padding[YGEdgeLeft].value == 20);
  CHECK(row.root->style.padding[YGEdgeStart].value == 3);
}

TEST_CASE("a justified text ends on its row's side where the platform asks for it") {
  const auto row = obj({{"type", V("view")}, {"children", arr({text("justify")})}});
  CHECK(turned(row, {.rightToLeft = true, .alignsText = true}).root->children[0]->style.textAlign == TextAlign::JustifyRight);
  CHECK(turned(row, {.rightToLeft = true}).root->children[0]->style.textAlign == TextAlign::Justify);
  CHECK(turned(row, {.alignsText = true}).root->children[0]->style.textAlign == TextAlign::Justify);
}
