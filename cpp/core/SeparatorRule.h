#pragma once

#include <memory>
#include <vector>

#include "core/Node.h"

namespace flume {

// The row and its separator (first when inverted) under a root that takes the row root's press, label, id and role.
std::unique_ptr<Node> composeRow(std::unique_ptr<Node> row, std::unique_ptr<Node> separator, bool horizontal,
                                 bool inverted);

// For a vertical list that reads right to left: a row that sizes its own width comes back inside a full one, on its right.
// Any other row comes back as it is.
std::unique_ptr<Node> placeOnRight(std::unique_ptr<Node> row);

}  // namespace flume
