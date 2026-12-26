#include "core/Masonry.h"

#include <algorithm>
#include <limits>

namespace flume {

void Masonry::configure(const Rules& rules) {
  if (rules == rules_) return;
  const bool lanes = rules.lanes != rules_.lanes || rules.inTurn != rules_.inTurn;
  rules_ = rules;
  if (lanes) {
    forgetLanes();
  } else {
    touch(0);
  }
}

void Masonry::forgetLanes() {
  for (Slot& slot : slots_) slot.shown = false;
  touch(0);
}

void Masonry::reset(int count) {
  slots_.assign(count, Slot{});
  touch(0);
}

void Masonry::insert(int index, int count) {
  slots_.insert(slots_.begin() + index, count, Slot{});
  touch(index);
}

void Masonry::erase(int index, int count) {
  slots_.erase(slots_.begin() + index, slots_.begin() + index + count);
  touch(index);
}

void Masonry::move(int from, int to) {
  const Slot slot = slots_[from];
  slots_.erase(slots_.begin() + from);
  slots_.insert(slots_.begin() + to, slot);
  touch(std::min(from, to));
}

void Masonry::set(int index, const Item& item) {
  if (slots_[index].item == item) return;
  slots_[index].item = item;
  touch(index);
}

void Masonry::show(int index) { slots_[index].shown = slots_[index].lane >= 0; }

void Masonry::letGo(int from, int first, int last) {
  for (int i = std::max(0, from); i < count(); i++) {
    if (i < first || i > last) slots_[i].shown = false;
  }
}

void Masonry::touch(int index) { dirty_ = std::min(dirty_, std::max(0, index)); }

double Masonry::startAt(int lane, int span, bool data) const {
  double start = ends_[lane].under[data];
  for (int i = lane + 1; i < lane + span; i++) start = std::max(start, ends_[i].under[data]);
  return start;
}

void Masonry::end(int lane, const Slot& slot) {
  const double under = slot.end + rules_.gap;
  ends_[lane] = Lane{{under, under + (slot.item.data ? rules_.dataGap : 0)}, false};
}

void Masonry::lanesBefore(int index) {
  ends_.assign(rules_.lanes, Lane{});
  int open = rules_.lanes;
  for (int i = index - 1; i >= 0 && open > 0; i--) {
    const Slot& slot = slots_[i];
    const int span = std::clamp(slot.item.span, 1, rules_.lanes);
    for (int lane = slot.lane; lane < std::min(slot.lane + span, rules_.lanes); lane++) {
      if (!ends_[lane].empty) continue;
      end(lane, slot);
      open--;
    }
  }
}

int Masonry::laneFor(const Slot& slot, int span, int next) const {
  const int last = rules_.lanes - span;
  if (last <= 0) return 0;
  if (slot.shown && slot.lane >= 0 && slot.lane <= last) return slot.lane;
  if (rules_.inTurn) return next <= last ? next : 0;
  int best = 0;
  double least = std::numeric_limits<double>::infinity();
  for (int lane = 0; lane <= last; lane++) {
    const double start = startAt(lane, span, slot.item.data);
    if (start < least) {
      least = start;
      best = lane;
    }
  }
  return best;
}

void Masonry::place() {
  const int size = count();
  if (dirty_ >= size && static_cast<int>(reach_.size()) == size) return;
  dirty_ = std::min(dirty_, size);
  reach_.resize(size);
  nearest_.resize(size);
  lanesBefore(dirty_);
  int next = 0;
  if (dirty_ > 0) {
    const Slot& before = slots_[dirty_ - 1];
    next = (before.lane + std::clamp(before.item.span, 1, rules_.lanes)) % rules_.lanes;
  }
  double reach = dirty_ > 0 ? reach_[dirty_ - 1] : 0;
  for (int i = dirty_; i < size; i++) {
    Slot& slot = slots_[i];
    const int span = std::clamp(slot.item.span, 1, rules_.lanes);
    slot.lane = laneFor(slot, span, next);
    slot.start = startAt(slot.lane, span, slot.item.data);
    slot.end = slot.start + slot.item.length;
    reach_[i] = reach = std::max(reach, slot.end);
    for (int lane = slot.lane; lane < slot.lane + span; lane++) end(lane, slot);
    next = (slot.lane + span) % rules_.lanes;
  }
  // From the end back to where nothing before it changes any more.
  double nearest = std::numeric_limits<double>::infinity();
  for (int i = size - 1; i >= 0; i--) {
    nearest = std::min(nearest, slots_[i].start);
    if (i < dirty_ && nearest_[i] == nearest) break;
    nearest_[i] = nearest;
  }
  dirty_ = size;
}

int Masonry::firstPast(double offset, bool orAt) const {
  const auto it = orAt ? std::lower_bound(reach_.begin(), reach_.end(), offset)
                       : std::upper_bound(reach_.begin(), reach_.end(), offset);
  return std::min(static_cast<int>(it - reach_.begin()), count() - 1);
}

std::vector<int> Masonry::between(double start, double end) const {
  std::vector<int> out;
  const auto first = std::upper_bound(reach_.begin(), reach_.end(), start) - reach_.begin();
  const auto past = std::lower_bound(nearest_.begin(), nearest_.end(), end) - nearest_.begin();
  for (auto i = first; i < past; i++) {
    if (slots_[i].start < end && slots_[i].end > start) out.push_back(static_cast<int>(i));
  }
  return out;
}

}  // namespace flume
