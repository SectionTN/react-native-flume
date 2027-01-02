#pragma once

#include <limits>
#include <vector>

namespace flume {

// Where the items of a masonry list are: each one goes under the shortest column, in data order, and keeps its column once
// it was on screen. Lengths and starts are along the scroll axis, from the start of the first item.
//
// After a far jump nobody has measured the items above the screen. They are put on top of it as they measure, so no column on the
// screen moves. The wall is split under an item nobody saw: those before it count from the top, the others from the screen. Once
// the two parts meet, the items between them are shared out so that the columns end level, and it is one wall again.
class Masonry {
 public:
  struct Rules {
    int lanes = 1;
    bool inTurn = false;  // one column after the other instead of the shortest one
    double gap = 0;  // between any two items of a column
    double dataGap = 0;  // on top of it, between two data items
    double mostRoom = 4;  // more than this on top of a gap would show
    bool operator==(const Rules&) const = default;
  };
  struct Item {
    double length = 0;
    int span = 1;  // all of the lanes for a full-width item, which every column ends at and goes on under
    bool data = true;
    bool known = true;  // its length is no guess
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
  // The ones on the screen that stay where they are, whatever changes before them. Top is the first one in view, which can be before
  // them: one that has no length yet, or a tall one that reaches past the ones after it. Those before fixed that have no length are
  // between others, and keep their lane. Line is where the screen starts.
  void see(int first, int last, int top = std::numeric_limits<int>::max(), int fixed = 0, double line = 0);
  // Whether an item keeps its start while others change. One before first grows upwards when it gets its length, and the ones under
  // another that grew in view move down.
  bool stays(int index) const;
  int splitAt() const { return split_; }  // the first item that is placed from the screen and not from the top, -1 when all are from there
  void place();  // before any of the ones below, after a change
  // The items to measure before one shows at the top of the screen, so that the two parts meet out of view, the nearest first.
  std::vector<int> ahead(int index, int most) const;

  int count() const { return static_cast<int>(slots_.size()); }
  int lane(int index) const { return slots_[index].lane; }
  double start(int index) const { return slots_[index].start; }
  double end(int index) const { return slots_[index].end; }
  double length() const { return slots_.empty() ? 0 : reach_.back(); }  // to the end of the longest column
  // The first item, by index, that ends past an offset, or at it with orAt. The last one when none does.
  int firstPast(double offset, bool orAt = false) const;
  std::vector<int> between(double start, double end) const;

 private:
  struct Slot {
    Item item;
    double start = 0;
    double end = 0;
    double room = 0;  // on top of the gap before it
    int lane = -1;  // the first one it takes, -1 before it is placed
    bool placed = false;  // start and end are right, which one that moved has yet to get
    bool over = true;  // ends before the screen, for those from top to first
    bool grew = false;  // in view, since the last frame
    bool pushed = false;  // by one that grew, or about to be when it grows again
    bool waits = false;  // for its length, between others in view that have theirs, and keeps its lane
    bool shown = false;
    bool hangs = false;  // on the screen's side of the split, where it keeps its lane too
  };
  // The first item under a place, in each lane, and where it starts.
  struct Under {
    double start = 0;
    int item = -1;
  };
  // Where the next item of a lane starts: the header or the footer first, then a data item.
  struct Lane {
    double under[2] = {0, 0};
    bool empty = true;
  };
  void forgetLanes();
  void touch(int index);
  void pushUp(int index);
  void pushDown(int index);
  void push(int index, int past, int step);
  void placeAll(const std::vector<Lane>* before = nullptr);  // where the lanes ended at the split before some in view grew
  void moveLines(const std::vector<Lane>& before);
  static void unplace(Slot& slot);  // it has no lane until the next place
  double startAt(int lane, int span, bool data) const;  // under all of the lanes it takes
  void end(int lane, const Slot& slot);  // the lane ends with it
  void lanesBefore(int index);  // from the items above it, into ends_
  int laneFor(const Slot& slot, int span, int next) const;
  void run(int from, int to);  // places them from ends_ on
  int spanOf(const Slot& slot) const;
  int firstLane(const Slot& slot) const;
  int pastLane(const Slot& slot) const;
  double gapOver(const Slot& slot, int under) const;
  double roomOver(int under) const;
  int reshared(int from, int out) const;
  int settled() const;  // the items before it are from the top, at their own lengths
  bool sees() const { return seenFirst_ <= seenLast_; }
  void changeAbove(int last, int free);
  void hang();
  void mend();
  void split(int index, int hung);
  void keepRoom(int index, int hung);
  void fillRoom(int index, int hung, double up, double more);
  void putOver(int from, int to);
  void level(int from, int to, int hung, bool flat);
  double share(int from, int start, int past, int hung, bool flat);
  void letLanesGo(int from, int to);
  void beginAt(double top);  // every lane
  std::vector<Under> underFrom(int index) const;

  Rules rules_;
  std::vector<Slot> slots_;
  std::vector<Lane> ends_;
  // The furthest end up to an item, and the nearest start from it on. Neither goes down, so a search finds an offset in them.
  std::vector<double> reach_;
  std::vector<double> nearest_;
  int dirty_ = 0;
  int seenFirst_ = 0;
  int seenLast_ = -1;
  int top_ = 0;
  bool marked_ = false;  // some item has grew or pushed
  std::vector<std::pair<int, Item>> later_;  // new lengths in view, which go in after the ones over the screen
  bool changed_ = false;  // before the screen
  int above_ = -1;  // the last item there that did, or the one before those that went
  int free_ = std::numeric_limits<int>::max();  // the items from it on can take other lanes for it
  int split_ = -1;  // the items from it on count from the screen
  std::vector<double> lines_;  // where the lanes go on there
  int waits_ = std::numeric_limits<int>::max();  // the items from it on are shared out once more, when the last one has its length
  int joins_ = -1;  // the ones before it keep their lanes once they are placed
};

}  // namespace flume
