#include "core/Masonry.h"

#include <algorithm>
#include <cmath>
#include <limits>

#include "core/LevelLanes.h"

namespace flume {

namespace {

// For each lane: with this many, what the columns cannot share out evenly is about a pixel for each gap.
constexpr int kMeetingItems = 24;
// More, as the list scrolls on while they render.
constexpr int kAheadItems = 40;
// At least so many from the split of the wall to the screen.
constexpr int kSplitItems = 12;
// Of the most room a gap can take, a share that nobody sees.
constexpr double kGoodShare = 0.125;
constexpr size_t kMostTries = 32;
constexpr double kNoRoom = 1e-6;

}  // namespace

void Masonry::configure(const Rules& rules) {
  if (rules == rules_) return;
  if (!later_.empty()) place();
  const bool lanes = rules.lanes != rules_.lanes || rules.inTurn != rules_.inTurn;
  mend();
  rules_ = rules;
  if (lanes) {
    forgetLanes();
  } else {
    touch(0);
  }
}

void Masonry::forgetLanes() {
  if (!later_.empty()) place();
  for (Slot& slot : slots_) {
    unplace(slot);
  }
  waits_ = std::numeric_limits<int>::max();
  see(0, -1);
  touch(0);
}

void Masonry::reset(int count) {
  slots_.assign(count, Slot{});
  later_.clear();
  split_ = above_ = -1;
  waits_ = std::numeric_limits<int>::max();
  see(0, -1);
  touch(0);
}

void Masonry::insert(int index, int count) {
  if (!later_.empty()) place();
  slots_.insert(slots_.begin() + index, count, Slot{});
  if (index < split_) split_ += count;
  if (index < waits_ && waits_ < this->count()) waits_ += count;
  if (above_ >= index) above_ += count;
  if (sees() && index <= seenFirst_) {
    top_ += index <= top_ ? count : 0;
    seenFirst_ += count;
    seenLast_ += count;
    changeAbove(index + count - 1, index);
  } else if (sees() && index <= seenLast_) {
    seenLast_ += count;
  }
  touch(index);
}

void Masonry::erase(int index, int count) {
  if (!later_.empty()) place();
  const int past = index + count;
  // The items under the split go on from where they are, whichever is the first.
  const bool cut = split_ >= 0 && index < split_ && past > split_;
  slots_.erase(slots_.begin() + index, slots_.begin() + past);
  if (split_ >= past) {
    split_ -= count;
  } else if (cut) {
    split_ = index;
  }
  if (split_ == 0 && sees() && index < seenFirst_) {
    // Nothing is left over it. What comes next fits the others between the top and the screen.
    split_ = -1;
  } else if (split_ == 0 || split_ >= this->count()) {
    mend();
  } else if (cut) {
    const std::vector<Under> under = underFrom(split_);
    for (int lane = 0; lane < rules_.lanes; lane++) lines_[lane] = under[lane].start;
  }
  if (waits_ <= this->count() + count) waits_ = waits_ >= past ? waits_ - count : std::min(waits_, index);
  above_ = above_ >= past ? above_ - count : std::min(above_, index - 1);
  if (sees()) {
    const bool over = index < seenFirst_;
    const int first = seenFirst_ >= past ? seenFirst_ - count : std::min(seenFirst_, index);
    const int last = seenLast_ >= past ? seenLast_ - count : std::min(seenLast_, index - 1);
    top_ = top_ >= past ? top_ - count : std::min(top_, index);
    seenFirst_ = first;
    seenLast_ = last;
    if (sees() && over) changeAbove(index - 1, index);
  }
  touch(index);
}

// One that goes and one that comes, so the ones in view stay for it as for those. One that was drawn keeps its lane.
void Masonry::move(int from, int to) {
  if (!later_.empty()) place();
  Slot slot = slots_[from];
  erase(from, 1);
  insert(to, 1);
  // Over the screen beside a tall one it may not fit there.
  if (!slot.shown || (sees() && to > top_ && to < seenFirst_)) {
    slot.lane = -1;
    slot.shown = false;
  }
  slot.over = true;
  slot.placed = slot.hangs = slot.waits = slot.grew = false;
  // It has another place, so it holds nothing until the next frame.
  slot.pushed = marked_ = true;
  slot.room = 0;
  slots_[to] = slot;
}

void Masonry::changeAbove(int last, int free) {
  changed_ = true;
  above_ = std::max(above_, last);
  free_ = std::min(free_, free);
}

void Masonry::set(int index, const Item& item) {
  for (auto& [at, next] : later_) {
    if (at != index) continue;
    next = item;
    return;
  }
  if (slots_[index].item == item) return;
  Slot& slot = slots_[index];
  // One in view that gets another length keeps its start, and the ones under it move.
  if (sees() && index >= top_ && index < seenFirst_ && !slot.over && slot.item.known) {
    later_.emplace_back(index, item);
    return;
  }
  // One in view that gets its first length grows upwards, and the ones over it go with it.
  if (sees() && index >= top_ && index < seenFirst_ && !slot.over) pushUp(index);
  slot.item = item;
  slot.grew = false;
  // A wider one may not fit where it was.
  if (slot.lane + spanOf(slot) > rules_.lanes) unplace(slot);
  if (sees() && index < seenFirst_) changeAbove(index, index + 1);
  touch(index);
}

void Masonry::show(int index) { slots_[index].shown = slots_[index].lane >= 0; }

void Masonry::letGo(int from, int first, int last) {
  for (int i = std::max(0, from); i < count(); i++) {
    if (i >= first && i <= last) continue;
    slots_[i].shown = slots_[i].waits = false;
    slots_[i].hangs = slots_[i].hangs && split_ >= 0 && i >= split_;
  }
}

void Masonry::see(int first, int last, int top, int fixed, double line) {
  // One that waited and has its length now stays in its lane, also before it is drawn again.
  for (int i = top_; i <= std::min(seenLast_, count() - 1); i++) {
    slots_[i].shown = slots_[i].shown || (slots_[i].waits && slots_[i].item.known);
    slots_[i].waits = false;
  }
  for (int i = 0; marked_ && i < count(); i++) slots_[i].grew = slots_[i].pushed = false;
  marked_ = false;
  seenFirst_ = std::max(0, first);
  top_ = std::min(top, seenFirst_);
  seenLast_ = std::min(last, count() - 1);
  for (int i = top_; i < std::min(seenFirst_, count()); i++) slots_[i].over = slots_[i].end <= line;
  for (int i = top_; i <= seenLast_; i++) slots_[i].waits = i < fixed && !slots_[i].item.known && slots_[i].lane >= 0;
  if (!sees()) changed_ = false;
}

bool Masonry::stays(int index) const {
  if (!sees()) return true;
  const Slot& slot = slots_[index];
  return !slot.pushed && (index >= seenFirst_ || (slot.grew && slot.item.known));
}

void Masonry::touch(int index) { dirty_ = std::min(dirty_, std::max(0, index)); }

void Masonry::unplace(Slot& slot) {
  slot.lane = -1;
  slot.placed = slot.shown = slot.hangs = slot.waits = false;
  slot.room = 0;
}

int Masonry::spanOf(const Slot& slot) const { return std::clamp(slot.item.span, 1, rules_.lanes); }

// None for an item that is not placed yet.
int Masonry::firstLane(const Slot& slot) const { return slot.placed ? slot.lane : 0; }

int Masonry::pastLane(const Slot& slot) const { return slot.placed ? std::min(slot.lane + spanOf(slot), rules_.lanes) : 0; }

double Masonry::gapOver(const Slot& slot, int under) const {
  const bool data = slot.item.data && (under < 0 || slots_[under].item.data);
  return rules_.gap + (data ? rules_.dataGap : 0);
}

// What a gap got when the lanes came out even. Under a wide item there can be more, which goes with that item.
double Masonry::roomOver(int under) const { return under < 0 ? 0 : std::min(slots_[under].room, rules_.mostRoom); }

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
  const int top = split_ >= 0 && index > split_ ? split_ : 0;
  int open = rules_.lanes;
  for (int i = index - 1; i >= top && open > 0; i--) {
    const Slot& slot = slots_[i];
    for (int lane = firstLane(slot); lane < pastLane(slot); lane++) {
      if (!ends_[lane].empty) continue;
      end(lane, slot);
      open--;
    }
  }
  if (top == 0) return;
  for (int lane = 0; lane < rules_.lanes; lane++) {
    if (ends_[lane].empty) ends_[lane] = Lane{{lines_[lane], lines_[lane]}, false};
  }
}

int Masonry::laneFor(const Slot& slot, int span, int next) const {
  const int last = rules_.lanes - span;
  if (last <= 0) return 0;
  if ((slot.shown || slot.hangs || slot.waits) && slot.lane >= 0 && slot.lane <= last) return slot.lane;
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

int Masonry::settled() const {
  int index = 0;
  while (index < std::min(count(), waits_) && slots_[index].shown && slots_[index].item.known) index++;
  return index;
}

std::vector<int> Masonry::ahead(int index, int most) const {
  std::vector<int> out;
  if (rules_.lanes < 2 || rules_.inTurn) return out;
  // The columns end level at the items from the top, and under each full-width one.
  const int past = std::min(index, count());
  const int from = std::min(settled(), past);
  int start = std::max(from, past - kAheadItems * rules_.lanes);
  while (start < past && start != from && spanOf(slots_[start - 1]) < rules_.lanes) start++;
  for (int i = past - 1; i >= start && static_cast<int>(out.size()) < most; i--) {
    if (!slots_[i].item.known) out.push_back(i);
  }
  return out;
}

std::vector<Masonry::Under> Masonry::underFrom(int index) const {
  std::vector<Under> under(static_cast<size_t>(rules_.lanes));
  std::vector<bool> found(static_cast<size_t>(rules_.lanes), false);
  int open = rules_.lanes;
  for (int i = index; i < count() && open > 0; i++) {
    const Slot& slot = slots_[i];
    for (int lane = firstLane(slot); lane < pastLane(slot); lane++) {
      if (found[lane]) continue;
      found[lane] = true;
      under[lane] = Under{slot.start, i};
      open--;
    }
  }
  // A lane that has no more items goes on where its last one ends.
  for (int i = index - 1; i >= 0 && open > 0; i--) {
    const Slot& slot = slots_[i];
    for (int lane = firstLane(slot); lane < pastLane(slot); lane++) {
      if (found[lane]) continue;
      found[lane] = true;
      under[lane] = Under{slot.end + gapOver(slot, -1), -1};
      open--;
    }
  }
  return under;
}

// The items up to from, each on the lane that reaches the least far up. None of the ones after it moves.
void Masonry::putOver(int from, int to) {
  if (from < to) return;
  std::vector<Under> under = underFrom(from + 1);
  // How many in view each lane has before the item. Over one of those a new item would show, and push it up.
  std::vector<int> seen(static_cast<size_t>(rules_.lanes), 0);
  const auto count = [&](const Slot& slot, int by) {
    if (slot.over) return;
    for (int lane = firstLane(slot); lane < pastLane(slot); lane++) seen[lane] += by;
  };
  for (int i = top_; i <= from; i++) count(slots_[i], 1);
  for (int i = from; i >= to; i--) {
    Slot& slot = slots_[i];
    if (i >= top_) count(slot, -1);
    const int span = spanOf(slot);
    const int last = rules_.lanes - span;
    const auto endOn = [&](int lane) {
      double end = std::numeric_limits<double>::infinity();
      for (int k = lane; k < lane + span; k++) end = std::min(end, under[k].start - gapOver(slot, under[k].item) - roomOver(under[k].item));
      return end;
    };
    if (!(slot.shown || i >= top_) || slot.lane < 0 || slot.lane > last) {
      const auto free = [&](int lane) { return std::all_of(seen.begin() + lane, seen.begin() + lane + span, [](int rows) { return rows == 0; }); };
      // Of equals the last one, as the rows read from the left.
      slot.lane = last;
      for (int lane = last - 1; lane >= 0; lane--) {
        if (free(lane) != free(slot.lane) ? free(lane) : endOn(lane) > endOn(slot.lane)) slot.lane = lane;
      }
    }
    slot.end = endOn(slot.lane);
    slot.start = slot.end - slot.item.length;
    slot.placed = true;
    if (!slot.shown) slot.room = 0;
    for (int lane = slot.lane; lane < slot.lane + span; lane++) under[lane] = Under{slot.start, i};
  }
}

// A wide item leaves room under it. The ones below keep it, from index to the first ones after hung, which just got their places.
void Masonry::keepRoom(int index, int hung) {
  const std::vector<Under> under = underFrom(index);
  ends_.assign(rules_.lanes, Lane{});
  for (int lane = 0; lane < rules_.lanes; lane++) ends_[lane] = Lane{{under[lane].start, under[lane].start}, false};
  fillRoom(index, hung, 0, std::numeric_limits<double>::infinity());
}

// What is between the ends and where the items from index on go, once all of them move up by a distance. At most so much more.
void Masonry::fillRoom(int index, int hung, double up, double more) {
  std::vector<bool> passed(static_cast<size_t>(rules_.lanes), false);
  int open = rules_.lanes;
  for (int i = index; i < count() && (i <= hung || open > 0); i++) {
    Slot& slot = slots_[i];
    if (!slot.placed) continue;
    // The others keep what they have, as the ones over them can have changed.
    if (i <= hung || std::any_of(passed.begin() + firstLane(slot), passed.begin() + pastLane(slot), [](bool was) { return !was; })) {
      const double room = slot.start - up - startAt(slot.lane, spanOf(slot), slot.item.data);
      slot.room = room > kNoRoom ? std::min(room, slot.room + more) : 0;
    }
    Slot moved = slot;
    moved.end -= up;
    for (int lane = firstLane(slot); lane < pastLane(slot); lane++) {
      end(lane, moved);
      if (i <= hung || passed[lane]) continue;
      passed[lane] = true;
      open--;
    }
  }
}

// The items from index on count from where they are.
void Masonry::split(int index, int hung) {
  split_ = index;
  const std::vector<Under> under = underFrom(index);
  lines_.assign(static_cast<size_t>(rules_.lanes), 0);
  for (int lane = 0; lane < rules_.lanes; lane++) lines_[lane] = under[lane].start;
  for (int i = index; i < seenFirst_; i++) slots_[i].hangs = true;
  keepRoom(index, hung);
}

void Masonry::mend() {
  if (split_ < 0) return;
  for (int i = split_; i < count(); i++) {
    slots_[i].room = 0;
    slots_[i].hangs = false;
  }
  touch(split_);
  split_ = -1;
}

// Fits the items from one to another, all before the screen and known, between what is over them and the ones under them. Flat is
// under a full-width item, which goes where they begin.
void Masonry::level(int from, int to, int hung, bool flat) {
  // A full-width item under them ends every lane, so they go as at the top of a list when none of them is in view.
  if (to < seenFirst_ && to <= top_ && spanOf(slots_[to]) == rules_.lanes) {
    putOver(hung, to);
    keepRoom(to, hung);
    letLanesGo(from, to);
    if (flat) {
      beginAt(0);
    } else {
      lanesBefore(from);
    }
    run(from, to);
    if (flat) {
      beginAt(slots_[to].start - startAt(0, rules_.lanes, slots_[to].item.data));
      run(from, to);
    }
    for (int i = from; i < to; i++) slots_[i].shown = true;
    return;
  }
  // Stretches of items of one lane, the longest first. Another start of one gives other ends over it, so each is another try.
  const int most = kMeetingItems * rules_.lanes;
  const int out = std::min(top_, to);
  std::vector<std::pair<int, int>> tries;
  for (int i = from, first = from; i <= out; i++) {
    if (i < out && spanOf(slots_[i]) == 1) continue;
    // At the top the first ones go one to a lane, in order, so the next try starts after those.
    const bool begins = first == 0 || spanOf(slots_[first - 1]) == rules_.lanes;
    for (int start = first; start < i; start += std::max(begins && start == first ? rules_.lanes : 1, (i - first) / 8)) {
      tries.emplace_back(start, std::min(i, start + most));
    }
    first = i + 1;
  }
  std::stable_sort(tries.begin(), tries.end(), [](const auto& a, const auto& b) { return a.second - a.first > b.second - b.first; });
  if (tries.size() > kMostTries) tries.resize(kMostTries);
  std::pair<int, int> best{from, from};
  double least = std::numeric_limits<double>::infinity();
  // A try also gives the first items under them room.
  int end = to;
  for (const Under& under : underFrom(to)) end = std::max(end, under.item + 1);
  const std::vector<Slot> before(slots_.begin() + from, slots_.begin() + end);
  for (const auto& one : tries) {
    std::copy(before.begin(), before.end(), slots_.begin() + from);
    const double room = share(from, one.first, one.second, hung, flat);
    if (room >= least) continue;
    least = room;
    best = one;
    if (least <= kGoodShare * rules_.mostRoom) break;
  }
  std::copy(before.begin(), before.end(), slots_.begin() + from);
  share(from, best.first, best.second, hung, flat);
  for (int i = from; i < to; i++) slots_[i].shown = true;
}

// The items from one to start go as at the top, the ones up to past are shared out. How much room that leaves in a gap.
double Masonry::share(int from, int start, int past, int hung, bool flat) {
  putOver(hung, past);
  keepRoom(past, hung);
  const std::vector<Under> under = underFrom(past);
  letLanesGo(from, past);
  if (flat) {
    beginAt(0);
  } else {
    lanesBefore(from);
  }
  run(from, start);
  const double gap = rules_.gap + rules_.dataGap;
  const bool even = std::all_of(ends_.begin(), ends_.end(), [&](const Lane& lane) { return lane.under[1] == ends_[0].under[1]; });
  std::vector<double> starts;
  std::vector<double> rooms;
  for (int lane = 0; lane < rules_.lanes; lane++) {
    const bool data = under[lane].item < 0 || slots_[under[lane].item].item.data;
    starts.push_back(ends_[lane].under[1]);
    rooms.push_back(under[lane].start + (data ? 0 : rules_.dataGap) - ends_[lane].under[1]);
  }
  std::vector<double> lengths;
  for (int i = start; i < past; i++) lengths.push_back(slots_[i].item.length + gap);
  const std::vector<int> lanes = levelLanes(lengths, starts, rooms, even);
  std::vector<int> gaps(static_cast<size_t>(rules_.lanes), even ? 0 : 1);
  for (int i = start; i < past; i++) {
    const int lane = lanes[i - start];
    slots_[i].lane = lane;
    slots_[i].shown = true;
    rooms[lane] -= lengths[i - start];
    gaps[lane]++;
  }
  // All under them go up by what every lane has left.
  const double top = *std::min_element(rooms.begin(), rooms.end());
  double most = 0;
  std::vector<double> each;
  for (int lane = 0; lane < rules_.lanes; lane++) {
    const double room = (rooms[lane] - top) / std::max(1, gaps[lane]);
    most = std::max(most, room);
    each.push_back(std::min(rules_.mostRoom, room));
  }
  std::vector<bool> first(static_cast<size_t>(rules_.lanes), even);
  for (int i = start; i < past; i++) {
    const int lane = slots_[i].lane;
    slots_[i].room = first[lane] ? 0 : each[lane];
    first[lane] = false;
  }
  if (flat) {
    beginAt(top);
  } else {
    lanesBefore(from);
  }
  run(from, past);
  fillRoom(past, hung, flat ? 0 : top, rules_.mostRoom);
  return most;
}

void Masonry::letLanesGo(int from, int to) {
  for (int i = from; i < to; i++) {
    slots_[i].shown = slots_[i].hangs = slots_[i].waits = false;
    slots_[i].room = 0;
  }
}

void Masonry::beginAt(double top) { ends_.assign(rules_.lanes, Lane{{top, top}, false}); }

// From further up when there would be too few items out of view to come out even, but not past a full-width one.
int Masonry::reshared(int from, int out) const {
  while (from > 0 && out - from < kMeetingItems * rules_.lanes && spanOf(slots_[from - 1]) < rules_.lanes) from--;
  return from;
}

// Puts what changed before the screen on top of it, so that nothing on the screen moves.
void Masonry::hang() {
  if (split_ >= 0 && (sees() ? split_ > seenFirst_ : slots_[split_ - 1].item.known)) mend();
  if (!sees() || !changed_ || rules_.lanes < 2 || rules_.inTurn) return;
  const int first = std::min(seenFirst_, count());
  const int from = std::min({settled(), free_, first});
  int hung = std::min(std::max(above_, split_ - 1), first - 1);
  // The ones between what changed and the screen stay where they are.
  for (int i = std::max(from, hung + 1); i < first; i++) slots_[i].hangs = true;
  // The ones over what changed get their places first, as the others fit under them.
  if (dirty_ < from) {
    lanesBefore(dirty_);
    run(dirty_, from);
  }
  dirty_ = std::min(dirty_, from);
  // The wall is split out of view. An item in view without its length goes with its guess until it has one.
  std::vector<int> guesses;
  for (int i = from; i < std::min(top_, first); i++) {
    if (!slots_[i].item.known) guesses.push_back(i);
  }
  // Each section whose items are all known ends level under its full-width item, from the screen up.
  int to = first;
  while (to > from) {
    int wide = to - 1;
    while (wide >= from && spanOf(slots_[wide]) < rules_.lanes && (slots_[wide].item.known || wide >= top_)) wide--;
    if (wide < from || spanOf(slots_[wide]) < rules_.lanes) break;
    const std::vector<Under> under = underFrom(wide + 1);
    const bool even = std::all_of(under.begin(), under.end(), [&](const Under& one) { return std::fabs(one.start - under[0].start) < 1; });
    if (hung > wide || (hung == wide && !even)) {
      // The ones under a full-width item in view keep their lanes, and go down.
      if (wide < top_) level(wide + 1, to, hung, true);
      hung = wide;
    }
    to = wide;
    if (!slots_[wide].item.known) break;
  }
  if (!guesses.empty()) {
    // The lanes do not meet there, which would show close to the screen. With none far enough they all go with their guesses, unless
    // there are too few to come out even, as close to the top or to a full-width item. Those wait for the lengths, so that the columns
    // move once.
    const int least = kSplitItems * rules_.lanes;
    const auto far = [&](size_t at) { return top_ - guesses[at] > least; };
    size_t at = guesses.size() / 2;
    while (at > 0 && !far(at)) at--;
    const int out = std::min(top_, to);
    const bool few = out - reshared(std::min(from, top_), out) < least;
    if (!far(at) && few) at = guesses.size() / 2;
    if (far(at) || few) {
      const int index = guesses[at] + 1;
      putOver(hung, index);
      split(index, std::max(hung, index - 1));
      return;
    }
  }
  if (to > from || to == first) {
    const int start = reshared(std::min(from, top_), std::min(top_, to));
    dirty_ = std::min(dirty_, start);
    if (start < to) level(start, to, hung, false);
  }
  split_ = -1;
  const bool waits = std::any_of(slots_.begin() + from, slots_.begin() + first, [](const Slot& slot) { return !slot.item.known; });
  if (!waits) {
    joins_ = first;
    waits_ = std::numeric_limits<int>::max();
    return;
  }
  // The length of one in view is still to come, and then they are shared out once more.
  waits_ = from;
  for (int i = from; i < first; i++) {
    slots_[i].shown = slots_[i].shown && i >= top_;
    slots_[i].hangs = true;
  }
}

void Masonry::run(int from, int to) {
  int next = 0;
  if (from > 0) next = (slots_[from - 1].lane + spanOf(slots_[from - 1])) % rules_.lanes;
  double reach = from > 0 ? reach_[from - 1] : 0;
  for (int i = from; i < to; i++) {
    Slot& slot = slots_[i];
    const int span = spanOf(slot);
    const bool keeps = slot.shown || slot.hangs || slot.waits;
    slot.lane = laneFor(slot, span, next);
    // Room is between two items, so the first one of a lane has none.
    if (!keeps || ends_[slot.lane].empty) slot.room = 0;
    slot.start = startAt(slot.lane, span, slot.item.data) + slot.room;
    slot.end = slot.start + slot.item.length;
    slot.placed = true;
    reach_[i] = reach = std::max(reach, slot.end);
    for (int lane = slot.lane; lane < slot.lane + span; lane++) end(lane, slot);
    next = (slot.lane + span) % rules_.lanes;
  }
}

void Masonry::place() {
  placeAll();
  if (later_.empty()) return;
  int from = count();
  for (const auto& [index, item] : later_) from = std::min(from, index);
  std::vector<Lane> before;
  if (split_ >= 0 && from < split_) {
    lanesBefore(split_);
    before = ends_;
  }
  std::vector<double> starts;
  for (int i = from; i < count(); i++) starts.push_back(slots_[i].start);
  for (const auto& [index, item] : later_) {
    Slot& slot = slots_[index];
    slot.grew = slot.grew || slot.item.length != item.length || slot.item.span != item.span;
    slot.item = item;
    if (slot.lane + spanOf(slot) > rules_.lanes) unplace(slot);
  }
  later_.clear();
  for (int i = from; i < seenFirst_; i++) slots_[i].hangs = slots_[i].lane >= 0;
  touch(from);
  placeAll(before.empty() ? nullptr : &before);
  marked_ = true;
  for (int i = from; i < count(); i++) {
    slots_[i].pushed = slots_[i].pushed || std::fabs(slots_[i].start - starts[i - from]) > kNoRoom;
  }
  for (int i = from; i <= seenLast_; i++) {
    if (slots_[i].grew) pushDown(i);
  }
}

// One that grows upwards goes up with the ones over it.
void Masonry::pushUp(int index) {
  slots_[index].pushed = true;
  push(index, top_ - 1, -1);
}

void Masonry::pushDown(int index) { push(index, seenLast_ + 1, 1); }

// The ones after an item that are in its lanes, or in the lanes of those.
void Masonry::push(int index, int past, int step) {
  marked_ = true;
  std::vector<bool> moved(static_cast<size_t>(rules_.lanes), false);
  std::fill(moved.begin() + firstLane(slots_[index]), moved.begin() + pastLane(slots_[index]), true);
  for (int i = index + step; i != past; i += step) {
    Slot& slot = slots_[i];
    const auto lanes = moved.begin() + firstLane(slot);
    const auto end = moved.begin() + pastLane(slot);
    if (std::find(lanes, end, true) == end) continue;
    slot.pushed = true;
    std::fill(lanes, end, true);
  }
}

// Where the lanes go on under the split, after one in view over it got another length. What is under it there moves as far as the
// lanes over it did, and a wide one as far as the longest of its lanes.
void Masonry::moveLines(const std::vector<Lane>& before) {
  const std::vector<Under> under = underFrom(split_);
  for (int lane = 0; lane < rules_.lanes; lane++) {
    double was = -std::numeric_limits<double>::infinity();
    double now = was;
    for (int other = 0; other < rules_.lanes; other++) {
      if (other != lane && (under[lane].item < 0 || under[other].item != under[lane].item)) continue;
      const bool data = under[lane].item < 0 || slots_[under[lane].item].item.data;
      was = std::max(was, before[other].under[data]);
      now = std::max(now, ends_[other].under[data]);
    }
    // A wide one can hide that a lane ends further down now.
    const bool data = under[lane].item < 0 || slots_[under[lane].item].item.data;
    lines_[lane] = std::max(lines_[lane] + now - was, ends_[lane].under[data]);
  }
}

void Masonry::placeAll(const std::vector<Lane>* before) {
  const int size = count();
  if (dirty_ >= size && static_cast<int>(reach_.size()) == size) return;
  reach_.resize(size);
  nearest_.resize(size);
  hang();
  above_ = -1;
  changed_ = false;
  free_ = std::numeric_limits<int>::max();
  dirty_ = std::min(dirty_, size);
  int from = dirty_;
  if (split_ < 0 || from > split_) {
    lanesBefore(from);
  } else {
    if (from < split_ && before != nullptr) {
      lanesBefore(from);
      run(from, split_);
      moveLines(*before);
      from = split_;
    } else if (from < split_) {
      lanesBefore(from);
      run(from, split_);
      // The items from the split on move together, just past the ones before it.
      const std::vector<Under> under = underFrom(split_);
      double down = -std::numeric_limits<double>::infinity();
      for (int lane = 0; lane < rules_.lanes; lane++) {
        const bool data = under[lane].item < 0 || slots_[under[lane].item].item.data;
        down = std::max(down, startAt(lane, 1, data) - lines_[lane]);
      }
      for (double& line : lines_) line += down;
      from = split_;
    }
    ends_.assign(rules_.lanes, Lane{});
    for (int lane = 0; lane < rules_.lanes; lane++) ends_[lane] = Lane{{lines_[lane], lines_[lane]}, false};
  }
  run(from, size);
  for (int i = 0; i < std::min(joins_, size); i++) {
    slots_[i].shown = true;
    slots_[i].hangs = false;
  }
  joins_ = -1;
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
