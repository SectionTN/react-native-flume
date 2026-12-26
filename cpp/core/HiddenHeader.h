#pragma once

namespace flume {

// stickyHeaderHiddenOnScroll: how far the pinned headers are out of view. They leave with the rows as the list scrolls
// down and come back as it scrolls up, as FlatList's do.
class HiddenHeader {
 public:
  double hidden() const { return hidden_; }

  // The user's scroll by delta, down when positive. fromStart is how far the list is from its start now, and length is what
  // the pinned headers cover when all of them show.
  void scrolled(double delta, double fromStart, double length);
  // A scroll the app asked for, which lands its row under the headers, so they come back on the way.
  void moved(double delta, double fromStart, double length);
  void show() { hidden_ = 0; }

 private:
  void set(double hidden, double fromStart, double length);
  double hidden_ = 0;
};

}  // namespace flume
