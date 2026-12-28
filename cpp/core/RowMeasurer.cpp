#include "core/RowMeasurer.h"

#include <utility>

#include "core/Holder.h"
#include "core/OpBatch.h"

namespace flume {

RowMeasurer::Size RowMeasurer::measure(std::unique_ptr<Node> row, float width, float height) {
  Holder holder;
  OpBatch ops;
  reconciler_.reconcile(holder, std::move(row), ops);
  if (holder.root == nullptr) return {0, 0};
  layout_.layout(*holder.root, width, height);
  const Size size{YGNodeLayoutGetWidth(holder.root->yoga), YGNodeLayoutGetHeight(holder.root->yoga)};
  reconciler_.release(holder);
  return size;
}

namespace {

void collect(const Mounted& node, std::vector<RowMeasurer::Heard>& out) {
  if (!node.layoutId.empty()) {
    out.push_back({node.layoutId,
                   {YGNodeLayoutGetLeft(node.yoga), YGNodeLayoutGetTop(node.yoga), YGNodeLayoutGetWidth(node.yoga),
                    YGNodeLayoutGetHeight(node.yoga)}});
  }
  for (const auto& child : node.children) collect(*child, out);
}

}  // namespace

std::vector<RowMeasurer::Heard> RowMeasurer::layouts(std::unique_ptr<Node> row, float width, float height) {
  Holder holder;
  OpBatch ops;
  std::vector<Heard> heard;
  reconciler_.reconcile(holder, std::move(row), ops);
  if (holder.root == nullptr) return heard;
  layout_.layout(*holder.root, width, height);
  collect(*holder.root, heard);
  reconciler_.release(holder);
  return heard;
}

}  // namespace flume
