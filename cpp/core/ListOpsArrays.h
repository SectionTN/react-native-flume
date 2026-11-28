#pragma once

#include <vector>

#include "core/KeyDiff.h"

namespace flume {

// The store's ops from the arrays the Android listener sends: index and count pairs, from and to pairs, changed indices.
ListOps listOpsFromArrays(bool reset, const std::vector<int>& removed, const std::vector<int>& inserted,
                          const std::vector<int>& moved, const std::vector<int>& changed);

}  // namespace flume
