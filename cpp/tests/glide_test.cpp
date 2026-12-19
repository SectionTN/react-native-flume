#include "doctest.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <vector>

#include "core/Glide.h"

using namespace flume;

namespace {

constexpr double kHz = 60;
constexpr double kFar = 1e9;

struct Run {
  std::vector<double> positions;
  // 1-based frame that landed, 0 when the glide never landed.
  int landedFrame = 0;
};

// Steps 60 Hz frames from t0, feeding each frame's position back, until the glide lands.
Run run(Glide& glide, double t0, double from, const std::function<double(int)>& target,
        const std::function<double(int)>& high = [](int) { return kFar; }, double low = -kFar) {
  Run result;
  double position = from;
  for (int k = 0; k < 600; ++k) {
    const GlideFrame frame = glide.frame(t0 + (k + 1) / kHz, position, target(k), low, high(k));
    position = frame.position;
    result.positions.push_back(position);
    if (frame.landed) {
      result.landedFrame = k + 1;
      break;
    }
  }
  return result;
}

std::function<double(int)> fixed(double target) {
  return [target](int) { return target; };
}

std::vector<double> steps(double from, const std::vector<double>& positions) {
  std::vector<double> result;
  double last = from;
  for (const double position : positions) {
    result.push_back(position - last);
    last = position;
  }
  return result;
}

// From rest to 400 over 0.3 s, stopped half-way at 200 with 2000 pt/s.
Glide halfWay() {
  Glide glide;
  glide.aim(0, 0, 400, 0.3);
  glide.frame(0.15, 0, 400, -kFar, kFar);
  return glide;
}

}  // namespace

TEST_CASE("a glide from rest lands at the planned time on the target") {
  Glide glide;
  glide.aim(0, 0, 400, 0.3);
  const Run result = run(glide, 0, 0, fixed(400));
  CHECK(result.landedFrame == 18);
  CHECK(result.positions.back() == doctest::Approx(400));
}

TEST_CASE("a glide from rest eases in and out symmetrically") {
  Glide glide;
  glide.aim(0, 0, 400, 0.3);
  CHECK(glide.frame(0.15, 0, 400, -kFar, kFar).position == doctest::Approx(200));
  CHECK(glide.velocity() == doctest::Approx(2000));
}

TEST_CASE("a retarget keeps position and velocity continuous") {
  Glide glide = halfWay();
  glide.aim(0.15, 200, 600, 0.3);
  CHECK(glide.velocity() == doctest::Approx(2000));
  CHECK(glide.frame(0.15 + 1 / kHz, 200, 600, -kFar, kFar).position == doctest::Approx(233.299).epsilon(1e-5));
}

TEST_CASE("a fast glide to a near target does not overshoot") {
  Glide glide = halfWay();
  glide.aim(0.15, 200, 250, 0.3);
  const Run result = run(glide, 0.15, 200, fixed(250));
  for (const double position : result.positions) {
    CHECK(position <= doctest::Approx(250));
  }
  CHECK(result.landedFrame > 0);
  CHECK(result.positions.back() == doctest::Approx(250));
}

TEST_CASE("a target behind reverses without a jump") {
  Glide glide = halfWay();
  glide.aim(0.15, 200, 100, 0.3);
  const Run result = run(glide, 0.15, 200, fixed(100));
  for (const double step : steps(200, result.positions)) {
    CHECK(std::fabs(step) <= 40);
  }
  CHECK(result.landedFrame > 0);
  CHECK(result.positions.back() == doctest::Approx(100));
}

TEST_CASE("a short glide under a stream lands on the live end at the planned time") {
  for (const double start : {65.0, 129.0}) {
    CAPTURE(start);
    const auto stream = [start](int k) {
      const int grown = k < 10 ? 0 : std::min((k - 10) / 3 + 1, 50);
      return start + 17.0 * grown;
    };
    Glide glide;
    glide.aim(0, 0, start, 0.3);
    const Run result = run(glide, 0, 0, stream);
    CHECK(result.landedFrame == 18);
    CHECK(result.positions.back() == doctest::Approx(stream(17)));
    for (const double step : steps(0, result.positions)) {
      CHECK(step <= 17 + 1.5 * start / 0.3 / kHz);
    }
  }
}

TEST_CASE("a glide stops at its landing while the target keeps moving") {
  const auto stream = [](int k) { return 65.0 + (k < 10 ? 0 : 17.0 * ((k - 10) / 3 + 1)); };
  Glide glide;
  glide.aim(0, 0, 65, 0.3);
  const Run result = run(glide, 0, 0, stream);
  CHECK_FALSE(glide.running());
  CHECK(glide.velocity() == 0);
  const GlideFrame after = glide.frame(0.5 + 1 / kHz, result.positions.back(), stream(30), result.positions.back() + 50, kFar);
  CHECK(after.landed);
  CHECK(after.position == doctest::Approx(result.positions.back()));
}

TEST_CASE("a late jump is absorbed by the planned end") {
  Glide glide;
  glide.aim(0, 0, 400, 0.3);
  const Run result = run(glide, 0, 0, [](int k) { return k < 15 ? 400.0 : 700.0; });
  CHECK(result.landedFrame == 18);
  CHECK(result.positions.back() == doctest::Approx(700));
}

TEST_CASE("frames at uneven times land on the same curve") {
  Glide even;
  even.aim(0, 0, 400, 0.3);
  double position = 0;
  for (int k = 0; k < 12; ++k) {
    position = even.frame((k + 1) / kHz, position, 400, -kFar, kFar).position;
  }
  Glide uneven;
  uneven.aim(0, 0, 400, 0.3);
  const double first = uneven.frame(0.05, 0, 400, -kFar, kFar).position;
  const double second = uneven.frame(0.2, first, 400, -kFar, kFar).position;
  CHECK(second == doctest::Approx(position).epsilon(1e-6));
}

TEST_CASE("a skipped frame rejoins the same curve") {
  Glide even;
  even.aim(0, 0, 400, 0.3);
  double evenPosition = 0;
  for (int k = 0; k < 8; ++k) {
    evenPosition = even.frame((k + 1) / kHz, evenPosition, 400, -kFar, kFar).position;
  }
  Glide skipped;
  skipped.aim(0, 0, 400, 0.3);
  double position = 0;
  for (int k = 0; k < 6; ++k) {
    position = skipped.frame((k + 1) / kHz, position, 400, -kFar, kFar).position;
  }
  // The vsync for 7/60 never came, so the next frame is for 8/60 from the position written for 6/60.
  position = skipped.frame(8 / kHz, position, 400, -kFar, kFar).position;
  CHECK(position == doctest::Approx(evenPosition).epsilon(1e-6));
}

TEST_CASE("a late tick timed before the last frame writes nothing and keeps the curve") {
  Glide plain;
  plain.aim(0.1, 0, 400, 0.3, 1000);
  const double expected = plain.frame(0.1 + 1 / kHz, 0, 400, -kFar, kFar).position;
  Glide late;
  late.aim(0.1, 0, 400, 0.3, 1000);
  // A callback delayed past the aim still carries its old target time.
  const GlideFrame stale = late.frame(0.07, 0, 400, -kFar, kFar);
  CHECK(stale.position == 0);
  CHECK_FALSE(stale.landed);
  CHECK(late.running());
  CHECK(late.frame(0.1 + 1 / kHz, 0, 400, -kFar, kFar).position == doctest::Approx(expected).epsilon(1e-9));
}

TEST_CASE("a glide of half a point or less lands at once") {
  Glide glide;
  glide.aim(0, 100, 100.4);
  const GlideFrame frame = glide.frame(1 / kHz, 100, 100.4, -kFar, kFar);
  CHECK(frame.landed);
  CHECK(frame.position == doctest::Approx(100.4));
}

TEST_CASE("every frame stays inside the scroll range and lands when it reaches the end") {
  SUBCASE("the high end") {
    Glide glide;
    glide.aim(0, 0, 1000);
    const Run result = run(glide, 0, 0, fixed(1000), [](int) { return 800.0; });
    REQUIRE(result.landedFrame > 0);
    CHECK(result.positions.back() == doctest::Approx(800));
    for (size_t i = 0; i + 1 < result.positions.size(); ++i) {
      CHECK(result.positions[i] < 800);
    }
  }
  SUBCASE("the low end") {
    Glide glide;
    glide.aim(0, 400, -200);
    const Run result = run(glide, 0, 400, fixed(-200), [](int) { return kFar; }, 0);
    REQUIRE(result.landedFrame > 0);
    CHECK(result.positions.back() == doctest::Approx(0));
    for (size_t i = 0; i + 1 < result.positions.size(); ++i) {
      CHECK(result.positions[i] > 0);
    }
  }
}

TEST_CASE("a glide that starts past the range eases back into it") {
  Glide glide;
  glide.aim(0, -80, 400);
  const Run result = run(glide, 0, -80, fixed(400), [](int) { return kFar; }, 0);
  CHECK(result.landedFrame == 18);
  CHECK(result.positions.back() == doctest::Approx(400));
  CHECK(steps(-80, result.positions).front() < 10);
  for (const double position : result.positions) {
    CHECK(position >= -80);
  }
}

TEST_CASE("a range that shrinks under a glide lands on its new end") {
  SUBCASE("the new end ahead of the glide") {
    const auto shrinking = [](int k) { return k < 9 ? 500.0 : 300.0; };
    Glide glide;
    glide.aim(0, 0, 500);
    const Run result = run(glide, 0, 0, shrinking, shrinking);
    for (const double position : result.positions) {
      CHECK(position <= doctest::Approx(300));
    }
    CHECK(result.landedFrame > 0);
    CHECK(result.positions.back() == doctest::Approx(300));
  }
  SUBCASE("the new end behind the glide") {
    // Half-way at 250 when the end drops to 200.
    const auto shrinking = [](int k) { return k < 9 ? 500.0 : 200.0; };
    Glide glide;
    glide.aim(0, 0, 500);
    const Run result = run(glide, 0, 0, shrinking, [](int k) { return k < 9 ? kFar : 200.0; });
    for (const double step : steps(0, result.positions)) {
      CHECK(step >= -10);
    }
    CHECK(result.landedFrame > 0);
    CHECK(result.positions.back() == doctest::Approx(200));
  }
}

TEST_CASE("a jump that skipped most of the way caps the kept speed") {
  Glide glide = halfWay();
  glide.capSpeed(500);
  CHECK(glide.velocity() == doctest::Approx(500));
  Glide back;
  back.aim(0, 400, 0, 0.3);
  back.frame(0.15, 400, 0, -kFar, kFar);
  back.capSpeed(500);
  CHECK(back.velocity() == doctest::Approx(-500));
}

TEST_CASE("a start speed toward the target slows down and lands without passing it") {
  SUBCASE("a near target") {
    Glide glide;
    glide.aim(0, 0, 65, 0.3, 3000);
    const Run result = run(glide, 0, 0, fixed(65));
    CHECK(result.landedFrame == 4);
    CHECK(result.positions.back() == doctest::Approx(65));
    const std::vector<double> moved = steps(0, result.positions);
    for (size_t i = 1; i < moved.size(); ++i) {
      CHECK(moved[i] < moved[i - 1]);
    }
    for (const double position : result.positions) {
      CHECK(position <= doctest::Approx(65));
    }
  }
  SUBCASE("toward a smaller offset") {
    Glide glide;
    glide.aim(0, 400, 0, 0.3, -3000);
    const Run result = run(glide, 0, 400, fixed(0), [](int) { return kFar; }, 0);
    CHECK(result.landedFrame == 18);
    CHECK(result.positions.back() == doctest::Approx(0));
    const std::vector<double> moved = steps(400, result.positions);
    CHECK(moved.front() == doctest::Approx(-48.2).epsilon(0.01));
    for (size_t i = 1; i < moved.size(); ++i) {
      CHECK(moved[i] >= moved[i - 1]);
    }
  }
  SUBCASE("a far target") {
    Glide glide;
    glide.aim(0, 0, 400, 0.3, 3000);
    const Run result = run(glide, 0, 0, fixed(400));
    CHECK(result.landedFrame == 18);
    const std::vector<double> moved = steps(0, result.positions);
    CHECK(moved.front() == doctest::Approx(48.2).epsilon(0.01));
    for (size_t i = 1; i < moved.size(); ++i) {
      CHECK(moved[i] <= moved[i - 1]);
    }
  }
}

TEST_CASE("a start speed away from the target starts from rest") {
  Glide away;
  away.aim(0, 0, 400, 0.3, -3000);
  Glide rest;
  rest.aim(0, 0, 400, 0.3);
  const Run fromAway = run(away, 0, 0, fixed(400));
  const Run fromRest = run(rest, 0, 0, fixed(400));
  REQUIRE(fromAway.positions.size() == fromRest.positions.size());
  for (size_t i = 0; i < fromAway.positions.size(); ++i) {
    CHECK(fromAway.positions[i] == doctest::Approx(fromRest.positions[i]));
  }
}

TEST_CASE("a running glide keeps its own speed over a start speed") {
  Glide glide = halfWay();
  glide.aim(0.15, 200, 600, 0.3, 9000);
  CHECK(glide.velocity() == doctest::Approx(2000));
}
