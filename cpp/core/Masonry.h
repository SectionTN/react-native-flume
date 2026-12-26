#pragma once

#include <vector>

namespace flume {

// Where the items of a masonry list are: each one goes under the shortest column, in data order, and keeps its column once
// it was on screen. Lengths and starts are along the scroll axis, from the start of the first item.
class Masonry {
 public:
  struct Rules {
    int lanes = 1;
    bool inTurn = false;  // one column after the other instead of the shortest one
    double gap = 0;  // between any two items of a column
    double dataGap = 0;  // on top of it, between two data items
    bool operator==(const Rules&) const = default;
  };
  struct Item {
    double length = 0;
    int span = 1;  // all of the lanes for a full-width item, which every column ends at and goes on under
    bool data = true;
    bool operator==(const Item&) const = default;
  };

  // Another number of columns places every item again.
  void configure(const Rules& rules);
  void reset(int count);
  void insert(int index, int count);
  void erase(int index, int count);
  void move(int from, int to);
  void set(int index, const Item& item);  // the ones after it are placed again when it changed
  void show(int index);  // it is on screen at its own length, so it keeps its column from now on
  // The items from one on can go under another column again, but for the ones on screen, first to last.
  void letGo(int from, int first, int last);
  void place();  // before any of the ones below, after a change

  int count() const { return static_cast<int>(slots_.size()); }
  int lane(int index) const { return slots_[index].lane; }
  double start(int index) const { return slots_[index].start; }
  double length() const { return slots_.empty() ? 0 : reach_.back(); }  // to the end of the longest column
  // The first item, by index, that ends past an offset, or at it with orAt. The last one when none does.
  int firstPast(double offset, bool orAt = false) const;
  std::vector<int> between(double start, double end) const;

 private:
  struct Slot {
    Item item;
    double start = 0;
    double end = 0;
    int lane = -1;  // the first one it takes, -1 before it is placed
    bool shown = false;
  };
  // Where the next item of a lane starts: the header or the footer first, then a data item.
  struct Lane {
    double under[2] = {0, 0};
    bool empty = true;
  };
  void forgetLanes();
  void touch(int index);
  double startAt(int lane, int span, bool data) const;  // under all of the lanes it takes
  void end(int lane, const Slot& slot);  // the lane ends with it
  void lanesBefore(int index);  // from the items above it, into ends_
  int laneFor(const Slot& slot, int span, int next) const;

  Rules rules_;
  std::vector<Slot> slots_;
  std::vector<Lane> ends_;
  // The furthest end up to an item, and the nearest start from it on. Neither goes down, so a search finds an offset in them.
  std::vector<double> reach_;
  std::vector<double> nearest_;
  int dirty_ = 0;
};

}  // namespace flume
