#include "doctest.h"

#include "core/EndFollow.h"

using namespace flume;

namespace {

FollowConfig viewports(double threshold) {
  FollowConfig config;
  config.enabled = true;
  config.thresholdViewports = threshold;
  return config;
}

EndFollow followingAtEnd(const FollowConfig& config = viewports(0.1)) {
  EndFollow follow;
  follow.configure(config);
  follow.rested(0, 800);
  return follow;
}

}  // namespace

TEST_CASE("rests within the threshold starts following") {
  EndFollow follow;
  follow.configure(viewports(0.1));
  follow.rested(60, 800);
  CHECK(follow.following());
}

TEST_CASE("rests outside the threshold does not follow") {
  EndFollow follow;
  follow.configure(viewports(0.1));
  follow.rested(120, 800);
  CHECK_FALSE(follow.following());
}

// A layout pass can see the growth before it follows it.
TEST_CASE("growth past the threshold keeps following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.rested(500, 800);
  CHECK(follow.following());
  follow.rested(2000, 800);
  CHECK(follow.following());
}

TEST_CASE("a drag away from the end ends following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.dragBegan();
  CHECK_FALSE(follow.following());
  follow.rested(0, 800);
  CHECK_FALSE(follow.following());
  follow.dragEnded(300, 800);
  CHECK_FALSE(follow.following());
  follow.rested(400, 800);
  CHECK_FALSE(follow.following());
}

TEST_CASE("dragEnded without dragBegan never ends following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.dragEnded(3000, 800);
  CHECK(follow.following());
}

// A fling still settling when the app scrolls elsewhere: the command takes the list over.
TEST_CASE("a command during momentum ignores the drag's end") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.dragBegan();
  follow.commandStarted(false, false);
  follow.dragEnded(0, 800);
  CHECK_FALSE(follow.following());
  follow.commandEnded(3000, 800);
  CHECK_FALSE(follow.following());
  follow.rested(0, 800);
  CHECK(follow.following());
}

// The app scrolls to the end while the finger drags away from it: the finger keeps the list and its release decides.
TEST_CASE("a scroll to the end under a dragging finger leaves following to the release") {
  EndFollow follow;
  follow.configure(viewports(0.2));
  follow.dragBegan();
  follow.commandStarted(true, true);
  CHECK_FALSE(follow.following());
  follow.dragEnded(484.7, 430);
  CHECK_FALSE(follow.following());
  follow.commandEnded(484.7, 430);
  CHECK_FALSE(follow.following());
}

// The release leaves out the growth since the lift, so the scroll's rest, which counts it, must not overrule it.
TEST_CASE("a drag that began after a scroll to the end decides at its release") {
  EndFollow follow;
  follow.configure(viewports(0.2));
  SUBCASE("the finger was already down") {
    follow.dragBegan();
    follow.commandStarted(true, true);
  }
  SUBCASE("the finger came down during the scroll") {
    follow.commandStarted(true, false);
    follow.dragBegan();
  }
  follow.dragEnded(40, 430);
  REQUIRE(follow.following());
  follow.commandEnded(200, 430);
  CHECK(follow.following());
}

// A far scrollToIndex can wait for its React rows and land after a release near the end: that release must not follow.
TEST_CASE("a command away from the end under a dragging finger decides at its own end") {
  EndFollow follow;
  follow.configure(viewports(0.2));
  follow.dragBegan();
  follow.commandStarted(false, true);
  follow.dragEnded(40, 430);
  CHECK_FALSE(follow.following());
  follow.rested(3000, 430);
  follow.commandEnded(3000, 430);
  CHECK_FALSE(follow.following());
}

TEST_CASE("a drag that ends at the end keeps following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.dragBegan();
  follow.dragEnded(40, 800);
  CHECK(follow.following());
}

TEST_CASE("a command that is not to the end ends following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.commandStarted(false, false);
  CHECK_FALSE(follow.following());
  follow.rested(10, 800);
  CHECK_FALSE(follow.following());
  follow.commandEnded(3000, 800);
  CHECK_FALSE(follow.following());
  follow.rested(3000, 800);
  CHECK_FALSE(follow.following());
}

TEST_CASE("a command that lands within the threshold follows") {
  EndFollow follow;
  follow.configure(viewports(0.1));
  follow.commandStarted(false, false);
  follow.commandEnded(30, 800);
  CHECK(follow.following());
}

TEST_CASE("a drag replaces a running command") {
  EndFollow follow = followingAtEnd();
  follow.commandStarted(false, false);
  follow.dragBegan();
  follow.dragEnded(300, 800);
  REQUIRE_FALSE(follow.following());
  follow.rested(0, 800);
  CHECK(follow.following());
}

TEST_CASE("scrollToEnd keeps following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.commandStarted(true, false);
  CHECK(follow.following());
  follow.rested(900, 800);
  CHECK(follow.following());
}

TEST_CASE("scrollToEnd starts following") {
  EndFollow follow;
  follow.configure(viewports(0.1));
  follow.rested(5000, 800);
  REQUIRE_FALSE(follow.following());
  follow.commandStarted(true, false);
  CHECK(follow.following());
}

// A tap stops Newest's glide 257 pt from the end, and the next message must not pull the list back.
TEST_CASE("a scroll to the end that settles away from it stops following") {
  EndFollow follow;
  follow.configure(viewports(0.2));
  follow.commandStarted(true, false);
  REQUIRE(follow.following());
  follow.commandEnded(257, 430);
  CHECK_FALSE(follow.following());
}

// The platform reports no distance, or a negative one, when the content is shorter than the viewport.
TEST_CASE("short content follows") {
  FollowConfig config;
  config.enabled = true;
  config.thresholdPoints = 0;
  EndFollow follow;
  follow.configure(config);
  follow.rested(-150, 800);
  CHECK(follow.following());
  follow.rested(900, 800);
  CHECK(follow.following());
}

TEST_CASE("a list at its end follows without a threshold") {
  FollowConfig config;
  config.enabled = true;
  EndFollow follow;
  follow.configure(config);
  follow.rested(0.4, 800);
  CHECK(follow.following());
}

TEST_CASE("points and viewports take the larger threshold") {
  FollowConfig config = viewports(0.1);
  config.thresholdPoints = 120;
  EndFollow follow;
  follow.configure(config);
  follow.rested(100, 800);
  CHECK(follow.following());
}

TEST_CASE("disabled config never follows") {
  FollowConfig config = viewports(0.1);
  config.enabled = false;
  EndFollow follow;
  follow.configure(config);
  follow.rested(0, 800);
  CHECK_FALSE(follow.following());
  follow.commandStarted(true, false);
  CHECK_FALSE(follow.following());
  CHECK_FALSE(follow.follows(FollowTrigger::Data));
}

TEST_CASE("turning following off pauses it and keeps the intent") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  FollowConfig off = viewports(0.1);
  off.enabled = false;
  follow.configure(off);
  CHECK_FALSE(follow.following());
  follow.configure(viewports(0.1));
  CHECK(follow.following());
}

// maintainScrollAtEnd={isStreaming} turns on in the commit that appends the reply.
TEST_CASE("turning following on at the end follows at once") {
  FollowConfig off = viewports(0.1);
  off.enabled = false;
  EndFollow follow;
  follow.configure(off);
  follow.rested(0, 800);
  REQUIRE_FALSE(follow.following());
  follow.configure(viewports(0.1));
  CHECK(follow.following());
  CHECK(follow.follows(FollowTrigger::Append));
}

TEST_CASE("the same config again keeps following") {
  EndFollow follow = followingAtEnd();
  REQUIRE(follow.following());
  follow.configure(viewports(0.1));
  CHECK(follow.following());
}

TEST_CASE("follows only the configured triggers") {
  EndFollow idle;
  idle.configure(viewports(0.1));
  CHECK_FALSE(idle.follows(FollowTrigger::Viewport));

  const FollowTrigger layouts[] = {FollowTrigger::ItemLayout, FollowTrigger::ComponentLayout, FollowTrigger::Viewport};
  for (const FollowTrigger only : layouts) {
    FollowConfig config = viewports(0.1);
    config.onData = false;
    config.onItemLayout = only == FollowTrigger::ItemLayout;
    config.onComponentLayout = only == FollowTrigger::ComponentLayout;
    config.onViewport = only == FollowTrigger::Viewport;
    EndFollow follow = followingAtEnd(config);
    REQUIRE(follow.following());
    for (const FollowTrigger trigger : layouts) CHECK(follow.follows(trigger) == (trigger == only));
    CHECK_FALSE(follow.follows(FollowTrigger::Data));
    CHECK_FALSE(follow.follows(FollowTrigger::Append));
  }
}

// LegendList's on.dataChange follows every data change, and on.dataAppend alone follows appends only.
TEST_CASE("appendOnly follows appends but not other data changes") {
  FollowConfig appends = viewports(0.1);
  appends.appendOnly = true;
  EndFollow follow = followingAtEnd(appends);
  REQUIRE(follow.following());
  CHECK(follow.follows(FollowTrigger::Append));
  CHECK_FALSE(follow.follows(FollowTrigger::Data));

  appends.onData = false;
  follow.configure(appends);
  CHECK(follow.follows(FollowTrigger::Append));
  CHECK_FALSE(follow.follows(FollowTrigger::Data));

  FollowConfig none = viewports(0.1);
  none.onData = false;
  follow.configure(none);
  CHECK_FALSE(follow.follows(FollowTrigger::Append));
  CHECK_FALSE(follow.follows(FollowTrigger::Data));
}
