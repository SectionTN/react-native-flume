#include "doctest.h"

#include "adapter/ScrollCommands.h"

using namespace flume;

namespace {

constexpr ScrollCommands::Rest kRest{};

}  // namespace

TEST_CASE("ScrollCommands ends the command in flight once") {
  ScrollCommands commands;
  commands.begin(3);
  CHECK(commands.pending() == 3);
  CHECK(commands.end() == 3);
  CHECK(commands.pending() == 0);
  CHECK(commands.end() == 0);
}

TEST_CASE("ScrollCommands reports nothing with no command") {
  ScrollCommands commands;
  CHECK(commands.end() == 0);
  CHECK(commands.settle(kRest) == 0);
}

TEST_CASE("ScrollCommands a newer command is the one reported") {
  ScrollCommands commands;
  commands.begin(3);
  commands.begin(4);
  CHECK(commands.end() == 4);
}

TEST_CASE("ScrollCommands reset forgets the command") {
  ScrollCommands commands;
  commands.begin(3);
  commands.land();
  commands.reset();
  CHECK(commands.end() == 0);
  CHECK(commands.settle(kRest) == 0);
}

TEST_CASE("ScrollCommands an end after reset and a new command reports the new one") {
  ScrollCommands commands;
  commands.begin(3);
  commands.reset();
  commands.begin(1);
  CHECK(commands.end() == 1);
}

TEST_CASE("ScrollCommands settles only at rest") {
  ScrollCommands commands;
  commands.begin(3);
  commands.land();
  CHECK(commands.settle({.moving = true}) == 0);
  CHECK(commands.settle({.dragging = true}) == 0);
  CHECK(commands.settle({.jumpWaiting = true}) == 0);
  CHECK(commands.settle({.realignPending = true}) == 0);
  CHECK(commands.settle(kRest) == 3);
  CHECK(commands.settle(kRest) == 0);
}

TEST_CASE("ScrollCommands does not settle before it lands") {
  ScrollCommands commands;
  commands.begin(3);
  CHECK(commands.settle(kRest) == 0);
  commands.land();
  CHECK(commands.settle(kRest) == 3);
}

TEST_CASE("ScrollCommands a newer command clears the landed mark") {
  ScrollCommands commands;
  commands.begin(3);
  commands.land();
  commands.begin(4);
  CHECK(commands.settle(kRest) == 0);
}

TEST_CASE("IntoView ends at once for a row fully in view") {
  CHECK_FALSE(intoViewPosition(5, 3, 8).has_value());
  CHECK_FALSE(intoViewPosition(3, 3, 8).has_value());
  CHECK_FALSE(intoViewPosition(8, 3, 8).has_value());
}

TEST_CASE("IntoView scrolls with viewPosition 0 before the visible rows and 1 after them") {
  CHECK(intoViewPosition(2, 3, 8) == 0.f);
  CHECK(intoViewPosition(9, 3, 8) == 1.f);
}

TEST_CASE("IntoView puts the row at the start when no row is fully in view") {
  CHECK(intoViewPosition(4, -1, -1) == 0.f);
}

TEST_CASE("IntoView aligns the end of a row below the rows partly in view when none is fully in view") {
  CHECK(intoViewPosition(1, -1, -1, 0) == 1.f);
  CHECK(intoViewPosition(0, -1, -1, 0) == 0.f);
  CHECK(intoViewPosition(4, -1, -1, -1) == 0.f);
}

TEST_CASE("TopTap: the status bar tap's glide reports scroll to top at its end") {
  TopTap tap;
  tap.begin();
  CHECK(tap.glideEnded());
  CHECK_FALSE(tap.glideEnded());
}

TEST_CASE("TopTap: a glide with no tap behind it reports nothing") {
  TopTap tap;
  CHECK_FALSE(tap.glideEnded());
}

TEST_CASE("TopTap: a drag or a newer scroll cancels the report") {
  TopTap tap;
  tap.begin();
  tap.cancel();
  CHECK_FALSE(tap.glideEnded());
}

TEST_CASE("TopTap: the tap's glide is pending until it ends or is cancelled") {
  TopTap tap;
  CHECK_FALSE(tap.pending());
  tap.begin();
  CHECK(tap.pending());
  tap.glideEnded();
  CHECK_FALSE(tap.pending());
  tap.begin();
  tap.cancel();
  CHECK_FALSE(tap.pending());
}

TEST_CASE("ScrollInFlight ends an open scroll once, when the list rests") {
  ScrollInFlight scroll;
  CHECK_FALSE(scroll.settle({}));
  scroll.start();
  CHECK(scroll.open());
  CHECK(scroll.settle({}));
  CHECK_FALSE(scroll.open());
  CHECK_FALSE(scroll.settle({}));
}

TEST_CASE("ScrollInFlight stays open while anything still moves the list") {
  ScrollInFlight::Rest moving;
  moving.list.moving = true;
  ScrollInFlight::Rest dragging;
  dragging.list.dragging = true;
  ScrollInFlight::Rest jump;
  jump.list.jumpWaiting = true;
  ScrollInFlight::Rest realign;
  realign.list.realignPending = true;
  ScrollInFlight::Rest position;
  position.positionPending = true;
  ScrollInFlight::Rest system;
  system.systemGlide = true;
  ScrollInFlight scroll;
  scroll.start();
  for (const auto& rest : {moving, dragging, jump, realign, position, system}) CHECK_FALSE(scroll.settle(rest));
  CHECK(scroll.settle({}));
}

TEST_CASE("ScrollInFlight keeps one open scroll for a newer one") {
  ScrollInFlight scroll;
  scroll.start();
  scroll.start();
  CHECK(scroll.settle({}));
  CHECK_FALSE(scroll.settle({}));
}

TEST_CASE("ScrollInFlight end closes an open scroll at once") {
  ScrollInFlight scroll;
  CHECK_FALSE(scroll.end());
  scroll.start();
  CHECK(scroll.end());
  CHECK_FALSE(scroll.open());
}
