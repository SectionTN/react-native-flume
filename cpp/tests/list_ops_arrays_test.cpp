#include "doctest.h"

#include "core/ListOpsArrays.h"

using namespace flume;

TEST_CASE("ops from the arrays the Android listener sends") {
  const ListOps ops = listOpsFromArrays(false, {5, 2}, {0, 1}, {3, 1}, {4});
  CHECK_FALSE(ops.reset);
  CHECK(ops.removed == std::vector<ListOps::Range>{{5, 2}});
  CHECK(ops.inserted == std::vector<ListOps::Range>{{0, 1}});
  CHECK(ops.moved == std::vector<std::pair<int, int>>{{3, 1}});
  CHECK(ops.changed == std::vector<int>{4});
}

TEST_CASE("a reset passes through") {
  CHECK(listOpsFromArrays(true, {}, {}, {}, {}).reset);
}
