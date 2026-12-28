#include "core/Press.h"

#include <algorithm>
#include <cmath>
#include <initializer_list>

namespace flume {

namespace {
// How far a finger can move and still make a long press.
constexpr float kLongPressReach = 10;
constexpr int kShortestLongPress = 10;
}  // namespace

PressSteps Press::down(const PressRules& rules, int longAfter, float x, float y, int64_t now) {
  PressSteps out;
  run(now, out);
  if (down_) return out;
  if (outAt_ >= 0) out.add(PressStep::Out);
  outAt_ = -1;
  rules_ = rules;
  x_ = x;
  y_ = y;
  down_ = inside_ = true;
  started_ = active_ = long_ = false;
  const int delay = std::max(0, rules.delayIn);
  longAt_ = now + (rules.delayLong < 0 ? std::max(delay + kShortestLongPress, longAfter) : delay + std::max(kShortestLongPress, rules.delayLong));
  if (delay > 0) {
    inAt_ = now + delay;
  } else {
    started_ = true;
    activate(now, out);
  }
  return out;
}

PressSteps Press::move(bool inside, float x, float y, int64_t now) {
  PressSteps out;
  run(now, out);
  if (!down_) return out;
  if (!inside || (started_ && std::hypot(x - x_, y - y_) > kLongPressReach)) longAt_ = -1;
  if (inside == inside_) return out;
  inside_ = inside;
  if (!started_) inAt_ = -1;
  else if (inside) activate(now, out);
  else deactivate(now, out);
  return out;
}

PressSteps Press::up(int64_t now, bool takesLong) {
  PressSteps out;
  run(now, out);
  if (!down_) return out;
  if (inside_) {
    if (!active_) activate(now, out);
    deactivate(now, out);
    if (!long_ || !takesLong) out.add(PressStep::Press);
  }
  end();
  return out;
}

PressSteps Press::cancel(int64_t now) {
  PressSteps out;
  run(now, out);
  if (active_) deactivate(now, out);
  end();
  return out;
}

PressSteps Press::wake(int64_t now) {
  PressSteps out;
  run(now, out);
  return out;
}

PressSteps Press::drop() {
  PressSteps out;
  if (active_ || outAt_ >= 0) out.add(PressStep::Out);
  active_ = false;
  outAt_ = -1;
  end();
  return out;
}

int64_t Press::wakeAt() const {
  int64_t next = -1;
  for (const int64_t at : {inAt_, longAt_, outAt_}) {
    if (at >= 0 && (next < 0 || at < next)) next = at;
  }
  return next;
}

// What was due by now, in its order. A press that starts late shows from now on.
void Press::run(int64_t now, PressSteps& out) {
  for (int64_t at = wakeAt(); at >= 0 && at <= now; at = wakeAt()) {
    if (at == inAt_) {
      inAt_ = -1;
      started_ = true;
      activate(now, out);
    } else if (at == outAt_) {
      outAt_ = -1;
      out.add(PressStep::Out);
    } else {
      longAt_ = -1;
      long_ = true;
      out.add(PressStep::Long);
    }
  }
}

void Press::activate(int64_t now, PressSteps& out) {
  active_ = true;
  if (outAt_ >= 0) {
    outAt_ = -1;
    return;
  }
  activeAt_ = now;
  out.add(PressStep::In);
}

void Press::deactivate(int64_t now, PressSteps& out) {
  active_ = false;
  const int64_t wait = std::max<int64_t>(rules_.least - (now - activeAt_), rules_.delayOut);
  if (wait > 0) outAt_ = now + wait;
  else out.add(PressStep::Out);
}

void Press::end() {
  down_ = inside_ = false;
  inAt_ = longAt_ = -1;
}

}  // namespace flume
