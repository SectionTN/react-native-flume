#pragma once

#include <array>
#include <cstdint>
#include <type_traits>

namespace flume {

// React Native's props of a pressable, in dp and ms, with its defaults.
struct PressRules {
  std::array<float, 4> retention{20, 20, 30, 20};  // top, right, bottom and left, how far past its hitSlop a finger can go and still press
  int delayIn = 0;
  int delayOut = 0;
  int delayLong = -1;  // -1 without one
  int least = 130;  // how long it stays pressed at least
  bool operator==(const PressRules&) const = default;
};

enum class PressStep : uint8_t { None, In, Out, Press, Long };

// What a touch made of a press, in the order to tell it.
struct PressSteps {
  std::array<PressStep, 4> steps{};
  int count = 0;

  void add(PressStep step) {
    if (count < static_cast<int>(steps.size())) steps[count++] = step;
  }
};

// One finger on a pressable, as React Native's Pressability follows it. Times are in ms on any clock that only goes forward. Two things
// differ: every In gets its Out, also when the next touch comes before it, and a finger that is back before the Out never left.
class Press {
 public:
  // longAfter is when a finger makes a long press without a delayLongPress of its own.
  PressSteps down(const PressRules& rules, int longAfter, float x, float y, int64_t now);
  PressSteps move(bool inside, float x, float y, int64_t now);
  // takesLong is whether anybody listens to a long press by now. If not, a finger that made one still presses, as in React Native.
  PressSteps up(int64_t now, bool takesLong);
  PressSteps cancel(int64_t now);
  // At the time wakeAt gave.
  PressSteps wake(int64_t now);
  // The pressable is gone or another one's, so nothing of it waits.
  PressSteps drop();

  // When something happens without the finger, -1 for never.
  int64_t wakeAt() const;
  bool isDown() const { return down_; }

 private:
  void run(int64_t now, PressSteps& out);
  void activate(int64_t now, PressSteps& out);
  void deactivate(int64_t now, PressSteps& out);
  void end();

  PressRules rules_;
  float x_ = 0;
  float y_ = 0;
  int64_t activeAt_ = 0;
  int64_t inAt_ = -1;
  int64_t longAt_ = -1;
  int64_t outAt_ = -1;
  bool down_ = false;
  bool inside_ = false;
  bool started_ = false;  // its delay is over. A finger that leaves before that only presses when it lets go.
  bool active_ = false;
  bool long_ = false;
};

// Android keeps it in an array of the view, so nothing of it has to be freed.
static_assert(std::is_trivially_copyable_v<Press>);

}  // namespace flume
