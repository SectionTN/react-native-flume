#include "doctest.h"

#include <sstream>
#include <string>

#include "core/Press.h"
#include "press_traces.h"

using namespace flume;

namespace {

// What a press tells, each step with its time, as the traces write it.
struct Told {
  Press press;
  bool takesLong = true;
  std::string words;

  void tell(const PressSteps& steps, int64_t at) {
    for (int i = 0; i < steps.count; i++) {
      if (steps.steps[i] == PressStep::Long && !takesLong) continue;
      words += (words.empty() ? "" : " ") + std::string(1, " IOPL"[static_cast<int>(steps.steps[i])]) + std::to_string(at);
    }
  }

  // Lets the time pass, and stops where something is due.
  void until(int64_t time) {
    for (int64_t at = press.wakeAt(); at >= 0 && at <= time; at = press.wakeAt()) tell(press.wake(at), at);
  }
};

std::string replay(const std::string& rulesText, const std::string& touches) {
  PressRules rules;
  Told told;
  std::istringstream(rulesText) >> rules.delayIn >> rules.delayOut >> rules.delayLong >> rules.least >> told.takesLong;
  std::istringstream steps(touches);
  char kind = 0;
  char comma = 0;
  int64_t at = 0;
  float x = 0;
  while (steps >> kind >> at >> comma >> x) {
    told.until(at);
    if (kind == 'd') told.tell(told.press.down(rules, 500, x, 0, at), at);
    else if (kind == 'm') told.tell(told.press.move(x < 220, x, 0, at), at);
    else if (kind == 'u') told.tell(told.press.up(at, told.takesLong), at);
    else told.tell(told.press.cancel(at), at);
  }
  told.until(at + 2000);
  return told.words;
}

std::string wordsOf(const PressSteps& steps) {
  Told told;
  told.tell(steps, 0);
  return told.words;
}

}  // namespace

TEST_CASE("a press goes as React Native's does") {
  std::istringstream lines(kPressTraces);
  std::string line;
  int count = 0;
  while (std::getline(lines, line)) {
    const size_t first = line.find(" | ");
    if (first == std::string::npos) continue;
    const size_t second = line.find(" | ", first + 3);
    CAPTURE(line);
    CHECK(replay(line.substr(0, first), line.substr(first + 3, second - first - 3)) == line.substr(second + 3));
    count++;
  }
  CHECK(count >= 100);
}

TEST_CASE("a touch right after another one ends it first") {
  Press press;
  CHECK(wordsOf(press.down({}, 500, 0, 0, 0)) == "I0");
  CHECK(wordsOf(press.up(40, true)) == "P0");
  CHECK(press.wakeAt() == 130);
  CHECK(wordsOf(press.down({}, 500, 0, 0, 90)) == "O0 I0");
}

TEST_CASE("a finger that is back before the end of its press never left") {
  Press press;
  press.down({}, 500, 0, 0, 0);
  CHECK(wordsOf(press.move(false, 90, 0, 40)).empty());
  CHECK(wordsOf(press.move(true, 0, 0, 80)).empty());
  CHECK(press.wakeAt() == -1);
  CHECK(wordsOf(press.up(200, true)) == "O0 P0");
}

TEST_CASE("a late timer comes in its own order") {
  Press press;
  press.down({.delayIn = 50}, 500, 0, 0, 0);
  CHECK(wordsOf(press.wake(600)) == "I0 L0");
  CHECK(wordsOf(press.up(610, true)).empty());
  CHECK(press.wakeAt() == 730);
}

TEST_CASE("a finger still presses when nobody listens to its long press any more") {
  Press press;
  press.down({}, 500, 0, 0, 0);
  CHECK(wordsOf(press.wake(500)) == "L0");
  CHECK(wordsOf(press.up(600, false)) == "O0 P0");
}

TEST_CASE("a second finger is no touch of its own") {
  Press press;
  press.down({}, 500, 0, 0, 0);
  CHECK(wordsOf(press.down({}, 500, 0, 0, 10)).empty());
  CHECK(wordsOf(press.up(200, true)) == "O0 P0");
  CHECK(wordsOf(press.up(210, true)).empty());
}

TEST_CASE("a pressable that goes away tells its end once") {
  Press press;
  CHECK(wordsOf(press.drop()).empty());
  press.down({}, 500, 0, 0, 0);
  CHECK(wordsOf(press.drop()) == "O0");
  CHECK(press.wakeAt() == -1);
  CHECK(wordsOf(press.up(200, true)).empty());
}
