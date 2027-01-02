#pragma once

#include <vector>

namespace flume {

// Shares items out over lanes, so that what is left of each lane's room is even enough for its gaps. The lane of each item.
// Each goes to the lane that ends first, and only the last ones change lanes for it, so an item stays close to the ones next to it.
// With inOrder the first items go one to a lane, as at the top of a list.
std::vector<int> levelLanes(const std::vector<double>& lengths, std::vector<double> starts, std::vector<double> rooms, bool inOrder);

}  // namespace flume
