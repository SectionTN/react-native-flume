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

TEST_CASE("one measurer measures many rows") {
  RowMeasurer measurer(std::make_unique<FakeMeasurer>(), 1);
  CHECK(measurer.measure(text("aaaa"), 100, NAN).height == 18);
  CHECK(measurer.measure(text("aaaaaaaaaaaaaaaaaaaa"), 100, NAN).height == 36);
}
