#include "core/RowMeasurer.h"

#include <cmath>
#include <memory>
#include <string>

#include "core/TreeParser.h"
#include "doctest.h"
#include "fake_measurer.h"
#include "values.h"

using namespace flume;

namespace {

std::unique_ptr<Node> text(const char* content) {
  return parseTree(obj({{"type", V("text")}, {"text", V(content)}})).root;
}

}  // namespace

TEST_CASE("a row measures at the width it is given, with its text wrapped") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  // 20 characters of 14 pt are 140 wide, so they take two lines of 18 at 100.
  const auto size = measurer.measure(text("aaaaaaaaaaaaaaaaaaaa"), 100, NAN);
  CHECK(size.width == 100);
  CHECK(size.height == 36);
}

TEST_CASE("a row with no size given takes its own on both axes") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  const auto size = measurer.measure(text("aaaa"), NAN, NAN);
  CHECK(size.width == 28);
  CHECK(size.height == 18);
}

TEST_CASE("a row gives the frames of its nodes with a layoutId, a parent before what is inside it") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  auto row = parseTree(obj({{"type", V("view")},
                            {"layoutId", V("1")},
                            {"style", obj({{"padding", V(10)}})},
                            {"children", arr({obj({{"type", V("text")}, {"text", V("aaaa")}}),
                                              obj({{"type", V("text")}, {"text", V("aaaa")}, {"layoutId", V("2")}})})}}));
  const auto heard = measurer.hear(std::move(row.root), 100, NAN).layouts;
  REQUIRE(heard.size() == 2);
  CHECK(heard[0].first == "1");
  CHECK(heard[0].second == std::array<float, 4>{0, 0, 100, 56});
  CHECK(heard[1].first == "2");
  CHECK(heard[1].second == std::array<float, 4>{10, 28, 80, 18});
}

TEST_CASE("a row gives the lines of its texts with a linesId, inside their padding") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  auto row = parseTree(obj({{"type", V("text")}, {"text", V("aaaaaaaaaaaa")}, {"linesId", V("3")},
                            {"style", obj({{"padding", V(15)}})}}));
  const auto heard = measurer.hear(std::move(row.root), 100, NAN);
  CHECK(heard.layouts.empty());
  REQUIRE(heard.lines.size() == 1);
  CHECK(heard.lines[0].first == "3");
  // 70 wide inside the padding holds 10 characters of 7.
  CHECK(heard.lines[0].second == std::vector<TextLine>{{0, 10, 0, 0, 70, 18, 0, 0, 0, 0}, {10, 12, 0, 18, 70, 18, 0, 0, 0, 0}});
}

TEST_CASE("one measurer measures many rows") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  CHECK(measurer.measure(text("aaaa"), 100, NAN).height == 18);
  CHECK(measurer.measure(text("aaaaaaaaaaaaaaaaaaaa"), 100, NAN).height == 36);
}
