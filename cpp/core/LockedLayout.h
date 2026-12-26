#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>

#include "core/LayoutReading.h"
#include "core/ListLayout.h"

namespace flume {

// A list's layout that the UI thread changes and the JS thread can ask. Each call through -> holds the lock until its
// statement ends, so neither thread waits for more than one call of the other.
class LockedLayout {
 public:
  // What the list last showed, and the version of the data it was, as ListStore counts them.
  struct Shown {
    LayoutReading reading;
    uint64_t data;
  };
  struct Row {
    std::optional<ItemRect> rect;
    uint64_t data;
  };

  class Access {
   public:
    explicit Access(LockedLayout& owner) : lock_(owner.mutex_), owner_(&owner) {}
    ListLayout* operator->() const { return &owner_->layout_; }
    ListLayout& operator*() const { return owner_->layout_; }

    // With the change that brings the rows of this data.
    void holds(uint64_t data) const { owner_->data_ = data; }
    // The data changed and no row moved, so what the list shows is this data too.
    void keeps(uint64_t data) const {
      if (owner_->shown_ && owner_->shown_->data == owner_->data_) owner_->shown(data);
      owner_->data_ = data;
    }

    // After each layout pass and scroll step. JS is told this until the next one, never a change half way through.
    void show(const LayoutWindow& window) const {
      owner_->window_ = window;
      if (window.length <= 0) return;
      owner_->shown_ = Shown{readLayout(owner_->layout_, window), 0};
      owner_->shown(owner_->data_);
    }
    const std::optional<Shown>& shown() const { return owner_->shown_; }

    // The place of a row now. Nothing before the first layout.
    std::optional<Row> row(int index) const {
      if (!owner_->shown_) return std::nullopt;
      return Row{readRow(owner_->layout_, owner_->window_, index), owner_->data_};
    }

   private:
    std::unique_lock<std::recursive_mutex> lock_;
    LockedLayout* owner_;
  };

  Access operator->() { return Access(*this); }
  Access access() { return Access(*this); }  // for several calls in a row, or a function that takes the layout

  // The versions of the rows and of what the list shows, without the lock, which a large change can hold for a while.
  std::array<uint64_t, 2> versions() const { return {data_, shownData_}; }

 private:
  void shown(uint64_t data) {
    shown_->data = data;
    shownData_ = data;
  }

  // Recursive, since a call can ask the layout again, as a row's type or length does.
  std::recursive_mutex mutex_;
  ListLayout layout_;
  LayoutWindow window_;
  std::atomic<uint64_t> data_ = 0;
  std::atomic<uint64_t> shownData_ = 0;
  std::optional<Shown> shown_;
};

// One layout with two owners: the platform's view and the store that JS asks.
class SharedLayout {
 public:
  LockedLayout::Access operator->() const { return layout_->access(); }
  LockedLayout::Access access() const { return layout_->access(); }
  std::array<uint64_t, 2> versions() const { return layout_->versions(); }

 private:
  std::shared_ptr<LockedLayout> layout_ = std::make_shared<LockedLayout>();
};

}  // namespace flume
