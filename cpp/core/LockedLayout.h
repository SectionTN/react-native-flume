#pragma once

#include <memory>
#include <mutex>

#include "core/ListLayout.h"

namespace flume {

// A list's layout that the UI thread changes and the JS thread can ask. Each call through -> holds the lock until its
// statement ends, so neither thread waits for more than one call of the other.
class LockedLayout {
 public:
  class Access {
   public:
    explicit Access(LockedLayout& owner) : lock_(owner.mutex_), layout_(&owner.layout_) {}
    ListLayout* operator->() const { return layout_; }
    ListLayout& operator*() const { return *layout_; }

   private:
    std::unique_lock<std::recursive_mutex> lock_;
    ListLayout* layout_;
  };

  Access operator->() { return Access(*this); }
  Access access() { return Access(*this); }  // for several calls in a row, or a function that takes the layout

 private:
  // Recursive, since a call can ask the layout again, as a row's type or length does.
  std::recursive_mutex mutex_;
  ListLayout layout_;
};

// One layout with two owners: the platform's view and the store that JS asks.
class SharedLayout {
 public:
  LockedLayout::Access operator->() const { return layout_->access(); }
  LockedLayout::Access access() const { return layout_->access(); }

 private:
  std::shared_ptr<LockedLayout> layout_ = std::make_shared<LockedLayout>();
};

}  // namespace flume
