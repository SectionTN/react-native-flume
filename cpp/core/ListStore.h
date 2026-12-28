#pragma once

#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "core/KeyDiff.h"
#include "core/LaneSpans.h"
#include "core/Value.h"

namespace flume {

// One list's order and items: the pending snapshot from the JS thread, the applied order on the UI thread.
class ListStore {
 public:
  // JS thread; a second snapshot before the first is applied merges into it.
  void setPending(std::vector<std::string> keys, std::vector<std::string> types, std::vector<int> changedIndices,
                  std::vector<Value> changedItems, bool stableKeys, std::vector<int> sticky = {},
                  std::vector<int> breaks = {}, std::vector<int> wide = {}, std::vector<float> lengths = {});

  // JS thread. The rows are the ones of the last setPending in the same order, and only these have new items. Keys has theirs.
  void changeItems(std::vector<int> indices, std::vector<std::string> keys, std::vector<Value> items,
                   std::vector<int> sticky = {}, std::vector<int> breaks = {}, std::vector<int> wide = {},
                   std::vector<float> lengths = {});

  // JS thread. Joins pending data or applies alone: true when nothing was pending, so the caller schedules the apply.
  // Breaks are the rows with no separator after them. Wide holds a row and its lanes, one after the other. Lengths has one for
  // each row, negative where the app gave none, or none at all.
  bool setSticky(std::vector<int> sticky, std::vector<int> breaks = {}, std::vector<int> wide = {},
                 std::vector<float> lengths = {});

  // JS thread; the next applyPending applies it, also when no data is pending.
  // A type that starts with the prefix is native whatever the default. An empty prefix names none.
  void setKinds(bool reactByDefault, std::vector<std::string> reactTypes, std::string nativePrefix = "");

  // JS thread: with worklet separators on, applyPending lists the rows whose separator changed.
  void setSeparators(bool on);
  // UI thread: the lanes a grid row holds, which decide its last row.
  void setLanes(int lanes) { lanes_ = lanes; }

  // UI thread, before the attach applies the pending data, so a snapshot that saw the store detached is still applied.
  void setAttached(bool attached);
  // Any thread; a detached store needs no UI wake, its attach applies what is pending.
  bool attached() const;

  bool hasPending() const;  // any thread
  // Any thread. The data is counted from 1, by setPending, and none is 0. One replaced before its turn is never applied.
  uint64_t sentVersion() const;
  uint64_t dataVersion() const;  // the applied one's
  // UI thread; nullopt when nothing was pending.
  std::optional<ListOps> applyPending();
  int count() const { return static_cast<int>(keys_.size()); }
  bool isReactAt(int index) const { return reactByTypeId_[typeIds_[index]]; }
  int viewTypeAt(int index) const { return typeIdAt(index) * 2 + (isReactAt(index) ? 1 : 0); }  // odd for React
  bool hasReactKinds() const;  // UI thread
  const std::string& keyAt(int index) const { return keys_[index]; }
  const Value& itemAt(int index) const { return items_[index]; }
  uint64_t itemVersion(int index) const { return versions_[index]; }
  int typeIdAt(int index) const { return typeIds_[index]; }      // first type seen is 0, then 1, ...
  int64_t itemIdAt(int index) const { return itemIds_[index]; }  // per key, stable for the store's life
  const std::vector<std::string>& keys() const { return keys_; }
  uint64_t kindsGeneration() const { return kindsGeneration_; }  // UI thread, bumped when setKinds applies
  uint64_t keysGeneration() const { return keysGeneration_; }  // bumped when the key set changes
  const std::vector<int>& sticky() const { return sticky_; }    // UI thread, the applied data's sticky indices
  const std::vector<int>& breaks() const { return breaks_; }    // UI thread, the applied data's breaks
  const std::vector<std::pair<int, int>>& wide() const { return spans_.wide; }  // UI thread, the applied data's
  const std::vector<float>& lengths() const { return lengths_; }  // UI thread, the applied data's
  // UI thread. Whether a separator follows the row: not the last grid row, and not a break.
  bool separatorAfter(int index, int lanes) const;

 private:
  struct Pending {
    std::vector<std::string> keys;
    std::vector<std::string> types;
    std::vector<int> changedIndices;
    std::vector<Value> changedItems;
    bool stableKeys = true;
    std::vector<int> sticky;
    std::vector<int> breaks;
    std::vector<int> wide;
    std::vector<float> lengths;
    // From changeItems: the rows are the applied ones, types is empty, and keys has the ones of the changed rows.
    bool sameRows = false;
  };
  struct Marks {
    std::vector<int> sticky;
    std::vector<int> breaks;
    std::vector<int> wide;
    std::vector<float> lengths;
  };
  struct Kinds {
    bool reactByDefault = false;
    std::unordered_set<std::string> reactTypes;
    std::string nativePrefix;
  };

  void resolveKinds();
  ListOps applyItems(Pending pending, const std::vector<bool>& had, bool separators);
  void setMarks(const Marks& marks, size_t count);
  std::vector<int> separatorNeighbors(const ListOps& ops, const std::vector<int>& oldOf, const std::vector<bool>& had) const;

  mutable std::mutex mutex_;
  bool attached_ = false;
  uint64_t sentVersion_ = 0;
  uint64_t dataVersion_ = 0;
  std::optional<Pending> pending_;
  std::optional<Kinds> pendingKinds_;
  std::optional<Marks> pendingMarks_;  // a change of sticky rows and breaks alone, set only while no data is pending
  Kinds kinds_;
  std::vector<int> sticky_;
  std::vector<int> breaks_;
  LaneSpans spans_;  // the sticky rows and the wide ones
  std::vector<float> lengths_;
  mutable std::pair<int, int> lastRow_{0, 0};  // the lanes and the start of the last grid row, for no lanes when it is stale
  std::vector<bool> reactByTypeId_;

  std::vector<std::string> keys_;
  std::vector<Value> items_;
  std::vector<uint64_t> versions_;
  std::vector<int> typeIds_;
  std::vector<int64_t> itemIds_;
  std::unordered_map<std::string, int> typeRegistry_;
  std::unordered_map<std::string, int64_t> idRegistry_;
  uint64_t nextVersion_ = 1;
  uint64_t kindsGeneration_ = 0;
  uint64_t keysGeneration_ = 0;
  bool separators_ = false;  // under mutex_
  int lanes_ = 1;
};

}  // namespace flume
