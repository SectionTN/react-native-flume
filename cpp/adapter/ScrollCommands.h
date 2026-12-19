#pragma once

#include <cstdint>
#include <optional>
#include <utility>

namespace flume {

// The viewPosition that brings a row into view: 0 before the fully visible rows, 1 after them, none when it is one.
// Positions count list rows. With no row fully in view, a row after the last one partly in view goes to the end, others to the start.
std::optional<float> intoViewPosition(int position, int firstFull, int lastFull, int lastVisible = -1);

// The scroll command in flight: its id is reported once, when it settles at rest or is interrupted.
class ScrollCommands {
 public:
  struct Rest {
    bool moving = false;
    bool dragging = false;
    bool jumpWaiting = false;
    bool realignPending = false;
  };

  void begin(int32_t id);
  // The command's own movement has finished, so a list at rest ends it.
  void land();
  // Ends the command in flight and returns its id, or 0 when there is none.
  int32_t end();
  // Ends the command once it has landed and the list rests, else returns 0.
  int32_t settle(const Rest& rest);
  int32_t pending() const { return id_; }
  void reset();

 private:
  int32_t id_ = 0;
  bool landed_ = false;
};

// Any scroll the app or the system started, as the end follow counts it: open until the list rests.
class ScrollInFlight {
 public:
  struct Rest {
    ScrollCommands::Rest list;
    bool positionPending = false;  // an offset that the next layout pass applies
    bool systemGlide = false;      // UIKit's own glide, such as its status bar scroll to the top
  };

  // Called once the scroll was issued with its moving state set, so a list found at rest has finished it.
  void start() { open_ = true; }
  // True once, when the open scroll finds the list at rest.
  bool settle(const Rest& rest);
  // Closes an open scroll at once, as leaving the window does, and says whether there was one.
  bool end() { return std::exchange(open_, false); }
  bool open() const { return open_; }

 private:
  bool open_ = false;
};

// The status bar tap that scrolls through the jump gate: the end of its glide reports the scroll to top, once.
class TopTap {
 public:
  void begin() { pending_ = true; }
  // A drag or a newer scroll took the list over.
  void cancel() { pending_ = false; }
  // True once, for the glide the tap started.
  bool glideEnded() { return std::exchange(pending_, false); }
  bool pending() const { return pending_; }

 private:
  bool pending_ = false;
};

}  // namespace flume
