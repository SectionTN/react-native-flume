#include "doctest.h"

#include "core/ListRows.h"

using namespace flume;

TEST_CASE("positions map to data indices around the header and footer") {
  ListRows rows{.header = true, .dataCount = 3, .footer = true};
  CHECK(rows.itemCount() == 5);
  std::vector<RowKind> kinds;
  std::vector<int> indices;
  for (int position = 0; position < 5; position++) {
    kinds.push_back(rows.kind(position));
    indices.push_back(rows.dataIndex(position));
  }
  CHECK(kinds == std::vector<RowKind>{RowKind::Header, RowKind::Data, RowKind::Data, RowKind::Data, RowKind::Footer});
  CHECK(indices == std::vector<int>{-1, 0, 1, 2, -1});
  CHECK(rows.position(0) == 1);
}

TEST_CASE("the empty row shows only with no data") {
  CHECK(ListRows{.header = true, .dataCount = 0, .emptyComponent = true, .footer = true}.kind(1) == RowKind::Empty);
  CHECK_FALSE(ListRows{.dataCount = 2, .emptyComponent = true}.hasEmptyRow());
  CHECK(ListRows{.dataCount = 0}.itemCount() == 0);
}

TEST_CASE("store ops at data indices land past the header") {
  ListOps ops;
  ops.removed = {{2, 1}};
  ops.inserted = {{0, 2}};
  ops.moved = {{1, 3}};
  ops.changed = {4};
  const ListOps positions = ListRows{.header = true, .dataCount = 6}.positions(ops);
  CHECK(positions.removed == std::vector<ListOps::Range>{{3, 1}});
  CHECK(positions.inserted == std::vector<ListOps::Range>{{1, 2}});
  CHECK(positions.moved == std::vector<std::pair<int, int>>{{2, 4}});
  CHECK(positions.changed == std::vector<int>{5});
  CHECK(ListRows{.dataCount = 6}.positions(ops).inserted == ops.inserted);
}

TEST_CASE("full span takes the header, sticky rows, the empty row and the footer") {
  ListRows rows{.header = true, .dataCount = 5, .footer = true};
  CHECK(rows.fullSpanPositions({2, 4, 9}) == std::vector<int>{0, 3, 5, 6});
}

TEST_CASE("the wide rows move past the header, and the full-width ones stay their own") {
  const ListRows rows{.header = true, .dataCount = 5};
  const LaneSpans spans = rows.spans({2}, {{0, 2}, {4, 3}, {7, 2}});
  CHECK(spans == LaneSpans({0, 3}, {{1, 2}, {5, 3}}));
}

TEST_CASE("positions shift the separator neighbors past the header") {
  ListRows rows{.header = true, .dataCount = 3, .footer = false};
  ListOps ops;
  ops.neighbors = {0, 2};
  CHECK(rows.positions(ops).neighbors == std::vector<int>{1, 3});
}

TEST_CASE("the header and footer come and go as single rows") {
  const ListRows bare{.dataCount = 3};
  const ListRows framed{.header = true, .dataCount = 3, .footer = true};
  const ListOps on = bare.componentOps(framed);
  CHECK(on.removed.empty());
  CHECK(on.inserted == std::vector<ListOps::Range>{{0, 1}, {4, 1}});
  const ListOps off = framed.componentOps(bare);
  CHECK(off.removed == std::vector<ListOps::Range>{{4, 1}, {0, 1}});
  CHECK(off.inserted.empty());
  const ListOps swap = ListRows{.header = true, .dataCount = 3}.componentOps({.dataCount = 3, .footer = true});
  CHECK(swap.removed == std::vector<ListOps::Range>{{0, 1}});
  CHECK(swap.inserted == std::vector<ListOps::Range>{{3, 1}});
}

TEST_CASE("the empty component adds a row only while there is no data") {
  const ListRows none{.header = true, .dataCount = 0, .footer = true};
  const ListOps on = none.componentOps({.header = true, .dataCount = 0, .emptyComponent = true, .footer = true});
  CHECK(on.removed.empty());
  CHECK(on.inserted == std::vector<ListOps::Range>{{1, 1}});
  const ListOps off = ListRows{.dataCount = 0, .emptyComponent = true, .footer = true}.componentOps({.dataCount = 0});
  CHECK(off.removed == std::vector<ListOps::Range>{{1, 1}, {0, 1}});
  const ListOps withData = ListRows{.dataCount = 2}.componentOps({.dataCount = 2, .emptyComponent = true});
  CHECK(withData.removed.empty());
  CHECK(withData.inserted.empty());
}
