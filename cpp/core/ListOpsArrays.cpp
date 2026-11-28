#include "core/ListOpsArrays.h"

#include <cstddef>

namespace flume {

ListOps listOpsFromArrays(bool reset, const std::vector<int>& removed, const std::vector<int>& inserted,
                          const std::vector<int>& moved, const std::vector<int>& changed) {
  ListOps ops;
  ops.reset = reset;
  for (size_t i = 0; i + 1 < removed.size(); i += 2) ops.removed.push_back({removed[i], removed[i + 1]});
  for (size_t i = 0; i + 1 < inserted.size(); i += 2) ops.inserted.push_back({inserted[i], inserted[i + 1]});
  for (size_t i = 0; i + 1 < moved.size(); i += 2) ops.moved.emplace_back(moved[i], moved[i + 1]);
  ops.changed = changed;
  return ops;
}

}  // namespace flume
