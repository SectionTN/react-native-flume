#include "adapter/ScrollCommands.h"

namespace flume {

void ScrollCommands::begin(int32_t id) {
  id_ = id;
  landed_ = false;
}

void ScrollCommands::land() { landed_ = id_ != 0; }

int32_t ScrollCommands::end() {
  const int32_t id = id_;
  reset();
  return id;
}

int32_t ScrollCommands::settle(const Rest& rest) {
  if (!landed_ || rest.moving || rest.dragging || rest.jumpWaiting || rest.realignPending) return 0;
  return end();
}

void ScrollCommands::reset() {
  id_ = 0;
  landed_ = false;
}

bool ScrollInFlight::settle(const Rest& rest) {
  const auto& list = rest.list;
  if (!open_ || list.moving || list.dragging || list.jumpWaiting || list.realignPending) return false;
  if (rest.positionPending || rest.systemGlide) return false;
  open_ = false;
  return true;
}

}  // namespace flume

namespace flume {

std::optional<float> intoViewPosition(int position, int firstFull, int lastFull, int lastVisible) {
  if (firstFull < 0 || lastFull < firstFull) return lastVisible >= 0 && position > lastVisible ? 1.f : 0.f;
  if (position < firstFull) return 0.f;
  if (position > lastFull) return 1.f;
  return std::nullopt;
}

}  // namespace flume
