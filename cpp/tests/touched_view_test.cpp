#include "core/TouchedView.h"

#include <initializer_list>

#include "core/Layout.h"
#include "core/Reconciler.h"
#include "core/TreeParser.h"
#include "doctest.h"
#include "fake_measurer.h"
#include "values.h"

namespace {

using Style = std::initializer_list<std::pair<const char*, flume::Value>>;

flume::Value node(const char* type, Style style, std::vector<flume::Value> children, const char* touches = nullptr) {
  flume::Value::Object box;
  for (const auto& [name, value] : style) box.emplace_back(name, value);
  flume::Value::Object props{{"type", V(type)}, {"style", flume::Value(std::move(box))},
                             {"children", flume::Value(flume::Value::Array(children.begin(), children.end()))}};
  if (std::string_view(type) == "pressable") props.emplace_back("id", V("open"));
  if (touches != nullptr) props.emplace_back("pointerEvents", V(touches));
  return flume::Value(std::move(props));
}

flume::Value box(float width, float height, const char* touches = nullptr) {
  return node("view", {{"width", V(width)}, {"height", V(height)}}, {}, touches);
}

// A row 200 wide whose button is 100 from its left.
struct Row {
  FakeMeasurer fake;
  flume::Layout layout{fake, 1};
  flume::Reconciler rec{layout};
  flume::Holder holder;
  flume::OpBatch batch;

  explicit Row(const flume::Value& button) { bind(button); }

  void bind(const flume::Value& button) {
    batch.clear();
    auto parsed = flume::parseTree(node("view", {{"paddingLeft", V(100)}}, {button}));
    REQUIRE(parsed.root);
    rec.reconcile(holder, std::move(parsed.root), batch);
    layout.layout(*holder.root, 200, NAN);
    layout.readFrames(*holder.root, batch);
    rec.emitAfterLayout(holder, batch);
  }

  // "x y" in the view a point of the button counts from, "nowhere" for none.
  std::string at(float x, float y, const char* id = "open", int from = -1) const {
    const auto found = flume::touchedAt(*holder.root, id, x, y, from);
    if (!found) return "nowhere";
    return std::to_string(static_cast<int>(found->x)) + " " + std::to_string(static_cast<int>(found->y));
  }

  int viewAt(float x, float y) const { return flume::touchedAt(*holder.root, "open", x, y)->viewId; }
};

}  // namespace

TEST_CASE("a touch counts from the innermost view under it") {
  const Row row(node("pressable", {{"padding", V(10)}}, {node("view", {{"padding", V(5)}}, {box(40, 20)})}));
  CHECK(row.at(4, 6) == "4 6");
  CHECK(row.at(12, 13) == "2 3");
  CHECK(row.at(25, 20) == "10 5");
  // The slop of the button is around it.
  CHECK(row.at(-3, -2) == "-3 -2");
  CHECK(row.at(4, 6, "other") == "nowhere");
}

TEST_CASE("a view that takes no touches is never the one a touch counts from") {
  const auto inside = [](const char* touches) {
    return Row(node("pressable", {{"padding", V(10)}}, {node("view", {{"padding", V(5)}}, {box(40, 20)}, touches)}));
  };
  CHECK(inside("box-none").at(12, 13) == "12 13");
  CHECK(inside("box-none").at(25, 20) == "10 5");
  CHECK(inside("none").at(25, 20) == "25 20");
  CHECK(inside("box-only").at(25, 20) == "15 10");
  CHECK(inside("auto").at(25, 20) == "10 5");
  const Row alone(node("pressable", {{"padding", V(10)}}, {box(40, 20)}, "box-only"));
  CHECK(alone.at(25, 20) == "25 20");
}

TEST_CASE("the view drawn last is on top") {
  const auto over = [](const char* touches) {
    return node("view", {{"position", V("absolute")}, {"left", V(20)}, {"top", V(0)}, {"width", V(20)}, {"height", V(20)}}, {}, touches);
  };
  CHECK(Row(node("pressable", {}, {box(100, 20), over(nullptr)})).at(25, 5) == "5 5");
  CHECK(Row(node("pressable", {}, {box(100, 20), over("none")})).at(25, 5) == "25 5");
}

TEST_CASE("what is past a box takes touches unless the box cuts it") {
  const auto frame = [](const char* overflow) {
    return Row(node("pressable", {{"height", V(100)}}, {node("view", {{"width", V(20)}, {"height", V(20)}, {"overflow", V(overflow)}},
                                                              {node("view", {{"marginLeft", V(5)}, {"width", V(60)}, {"height", V(60)}}, {})})}));
  };
  CHECK(frame("visible").at(40, 30) == "35 30");
  CHECK(frame("hidden").at(40, 30) == "40 30");
  CHECK(frame("hidden").at(10, 10) == "5 10");
}

TEST_CASE("a point goes through the transform of the view it counts from") {
  const auto moved = [](const char* transform) {
    return Row(node("pressable", {{"height", V(100)}},
                    {node("view", {{"width", V(40)}, {"height", V(20)}, {"transform", V(transform)}}, {})}));
  };
  // Twice its size around the middle, so its corner is at -20 -10.
  CHECK(moved("scale(2)").at(40, 20) == "30 15");
  CHECK(moved("translateX(30px)").at(35, 5) == "5 5");
  // A quarter turn: the box stands from 10 to 30 and from -10 to 30.
  CHECK(moved("rotate(90deg)").at(25, 10) == "20 5");
  CHECK(moved("scale(0)").at(20, 10) == "20 10");
  // The point 30 15 of a box that is turned away from the screen, where the matrix draws it.
  const Row turned = moved("perspective(200) rotateY(40deg) rotateX(20deg)");
  const flume::Matrix& m = turned.holder.root->children[0]->children[0]->emittedTransform;
  const float depth = 10 * m[3] + 5 * m[7] + m[15];
  const auto found = flume::touchedAt(*turned.holder.root, "open", 20 + (10 * m[0] + 5 * m[4] + m[12]) / depth,
                                      10 + (10 * m[1] + 5 * m[5] + m[13]) / depth);
  CHECK(found->x == doctest::Approx(30));
  CHECK(found->y == doctest::Approx(15));
}

TEST_CASE("a touch that began on a view counts from it until the view is gone") {
  const auto button = [](std::vector<flume::Value> children) { return node("pressable", {{"padding", V(10)}}, std::move(children)); };
  Row row(button({box(40, 20), box(40, 20)}));
  const int first = row.viewAt(15, 15);
  CHECK(row.at(15, 35) == "5 5");
  CHECK(row.at(15, 35, "open", first) == "5 25");
  CHECK(row.at(-5, 0, "open", first) == "-15 -10");
  row.bind(button({}));
  CHECK(row.at(5, 6, "open", first) == "5 6");
}
