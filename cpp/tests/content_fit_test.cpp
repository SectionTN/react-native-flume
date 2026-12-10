#include "doctest.h"

#include "adapter/ContentFit.h"

using namespace flume;

TEST_CASE("a list as long as it asked for follows its content") {
  CHECK(contentFitChanged(600, 432, 600));
  CHECK(contentFitChanged(432, 600, 432));
}

TEST_CASE("a list its parent keeps shorter than it asked for reports no other long content") {
  CHECK_FALSE(contentFitChanged(5000, 5400, 800));
  CHECK_FALSE(contentFitChanged(5000, 900, 800));
}

TEST_CASE("a list its parent keeps short reports content that would fit inside it") {
  CHECK(contentFitChanged(5000, 300, 800));
}

TEST_CASE("a list its parent stretches past what it asked for reports only content longer than that") {
  CHECK_FALSE(contentFitChanged(200, 300, 800));
  CHECK(contentFitChanged(200, 900, 800));
}

TEST_CASE("a rounding difference is not a change") {
  CHECK_FALSE(contentFitChanged(432, 432.3, 432));
}
