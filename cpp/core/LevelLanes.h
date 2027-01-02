#pragma once

#include <vector>

namespace flume {

// Shares items out over lanes, so that what is left of each lane's room is as even as it gets. The lane of each item.
// With inOrder the first items go one to a lane, as at the top of a list.
std::vector<int> levelLanes(const std::vector<double>& lengths, std::vector<double> rooms, bool inOrder);

}  // namespace flume
