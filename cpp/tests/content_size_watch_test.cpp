#include "doctest.h"

#include "adapter/ContentSizeWatch.h"

using namespace flume;

TEST_CASE("first report is sent even at zero") {
  ContentSizeWatch watch;
  const auto sent = watch.report(390, 0, 1 / 3.0);
  REQUIRE(sent.has_value());
  CHECK(sent->width == 390);
  CHECK(sent->height == 0);
}

TEST_CASE("an unchanged size is not sent again") {
  ContentSizeWatch watch;
  watch.report(390, 1200, 1 / 3.0);
  CHECK_FALSE(watch.report(390, 1200, 1 / 3.0).has_value());
}

TEST_CASE("a change under half a pixel is not sent") {
  ContentSizeWatch watch;
  watch.report(390, 1200, 1 / 3.0);
  CHECK_FALSE(watch.report(390, 1200.1, 1 / 3.0).has_value());
}

TEST_CASE("a change of half a pixel is sent") {
  ContentSizeWatch watch;
  watch.report(390, 1200, 1 / 3.0);
  const auto sent = watch.report(390, 1200 + 1 / 6.0, 1 / 3.0);
  REQUIRE(sent.has_value());
  CHECK(sent->height == doctest::Approx(1200 + 1 / 6.0));
}

TEST_CASE("reset sends the next size again") {
  ContentSizeWatch watch;
  watch.report(390, 1200, 1 / 3.0);
  watch.reset();
  CHECK(watch.report(390, 1200, 1 / 3.0).has_value());
}

TEST_CASE("horizontal report puts the box on width") {
  const ContentSize horizontal = contentSizeFor(true, 2400, 390, 200);
  CHECK(horizontal.width == 2400);
  CHECK(horizontal.height == 200);
  const ContentSize vertical = contentSizeFor(false, 2400, 390, 800);
  CHECK(vertical.width == 390);
  CHECK(vertical.height == 2400);
}
