#include "core/Reconciler.h"

#include <algorithm>
#include <unordered_map>
#include <vector>

namespace flume {
namespace {

ViewKind kindOf(NodeType type) {
  switch (type) {
    case NodeType::Text: return ViewKind::Text;
    case NodeType::Image: return ViewKind::Image;
    case NodeType::Pressable: return ViewKind::Pressable;
    case NodeType::Native: return ViewKind::Native;
    case NodeType::React: return ViewKind::React;
    default: return ViewKind::View;
  }
}

bool anyRadius(const Style& s) {
  return std::any_of(s.borderRadii.begin(), s.borderRadii.end(), [](const auto& r) { return r.has_value(); });
}

bool hasSides(const Style& s) {
  return std::any_of(s.sideWidths.begin(), s.sideWidths.end(), [](const auto& w) { return w.has_value(); }) ||
         std::any_of(s.sideColors.begin(), s.sideColors.end(), [](const auto& c) { return c.has_value(); });
}

// The style with one border for the whole box when its sides turn out equal, and without a border when they differ.
Style boxOf(const Style& style, bool& differs) {
  Style box = style;
  differs = false;
  if (!hasSides(style)) return box;
  const auto width = [&](size_t i) { return style.sideWidths[i].value_or(style.borderWidth.value_or(0)); };
  const auto color = [&](size_t i) { return style.sideColors[i].value_or(style.borderColor.value_or(0xFF000000u)); };
  for (size_t i = 1; i < 4; i++) differs = differs || width(i) != width(0) || color(i) != color(0);
  box.borderWidth = differs ? 0 : width(0);
  box.borderColor = color(0);
  return box;
}

bool hasPaint(const Style& s) {
  return hasSides(s) || s.backgroundColor.has_value() || s.opacity.has_value() || s.borderWidth.has_value() ||
         s.borderColor.has_value() || s.elevation.has_value() || s.shadowColor.has_value() ||
         s.shadowOpacity.has_value() || s.shadowRadius.has_value() || s.shadowOffset.has_value();
}

// Every node draws its own box. An image's radii travel in its Image op, so a radius alone sends it no ViewStyle.
bool drawsBox(NodeType type, const Style& s) {
  return hasPaint(s) || (type != NodeType::Image && anyRadius(s));
}

bool visualChanged(const Style& a, const Style& b) {
  return a.backgroundColor != b.backgroundColor || a.opacity != b.opacity || a.borderRadii != b.borderRadii ||
         a.borderWidth != b.borderWidth || a.borderColor != b.borderColor || a.sideWidths != b.sideWidths ||
         a.sideColors != b.sideColors || a.elevation != b.elevation ||
         a.shadowColor != b.shadowColor || a.shadowOpacity != b.shadowOpacity || a.shadowRadius != b.shadowRadius ||
         a.shadowOffset != b.shadowOffset;
}

bool textStyleChanged(const Style& a, const Style& b) {
  return a.fontSize != b.fontSize || a.fontWeight != b.fontWeight || a.color != b.color ||
         a.numberOfLines != b.numberOfLines || a.fontFamily != b.fontFamily || a.italic != b.italic ||
         a.lineHeight != b.lineHeight || a.letterSpacing != b.letterSpacing || a.textAlign != b.textAlign ||
         a.decoration != b.decoration;
}

bool imageStyleChanged(const Style& a, const Style& b) {
  return a.width != b.width || a.height != b.height || a.borderRadii != b.borderRadii || a.borderWidth != b.borderWidth ||
         a.sideWidths != b.sideWidths;
}

bool imageChanged(const Mounted& m, const Node& n) {
  return m.imageUri != n.imageUri || m.imageId != n.imageId || m.resizeMode != n.resizeMode || m.tintColor != n.tintColor ||
         m.imageHeaders != n.imageHeaders;
}

// A native view keeps its class for life and a place its React part, so another one needs another view.
bool sameView(const Mounted& m, const Node& n) {
  return m.type == n.type && (m.type != NodeType::Native || m.nativeName == n.nativeName) &&
         (m.type != NodeType::React || m.part == n.part);
}

// As React Native sends them: what is new or different, and null for a prop that is gone.
Value::Object changedProps(const Value& before, const Value& after) {
  Value::Object changed;
  for (const auto& [name, value] : after.asObject()) {
    const Value* old = before.get(name);
    if (old == nullptr || *old != value) changed.emplace_back(name, value);
  }
  for (const auto& entry : before.asObject()) {
    if (after.get(entry.first) == nullptr) changed.emplace_back(entry.first, Value());
  }
  return changed;
}

bool pressableChanged(const Mounted& m, const Node& n) {
  return m.pressId != n.pressId || m.pressedOpacity != n.pressedOpacity || m.hitSlop != n.hitSlop ||
         m.ripple != n.ripple || m.takesLong != n.takesLong || m.silent != n.silent || m.rules != n.rules;
}

bool accessibilityChanged(const Mounted& m, const Node& n) {
  return m.accessibilityLabel != n.accessibilityLabel || m.access != n.access;
}

// A pressable is always exposed as a button; other nodes only when something is set.
bool hasAccessibility(const Mounted& m) {
  return m.type == NodeType::Pressable || !m.accessibilityLabel.empty() || m.access != Access{};
}

void copyProps(Mounted& mounted, Node& fresh) {
  mounted.style = fresh.style;
  mounted.text = std::move(fresh.text);
  mounted.runs = std::move(fresh.runs);
  mounted.fontScaling = fresh.fontScaling;
  mounted.imageUri = std::move(fresh.imageUri);
  mounted.imageId = std::move(fresh.imageId);
  mounted.resizeMode = fresh.resizeMode;
  mounted.tintColor = fresh.tintColor;
  mounted.imageHeaders = std::move(fresh.imageHeaders);
  mounted.pressId = std::move(fresh.pressId);
  mounted.pressedOpacity = fresh.pressedOpacity;
  mounted.hitSlop = fresh.hitSlop;
  mounted.ripple = fresh.ripple;
  mounted.takesLong = fresh.takesLong;
  mounted.silent = fresh.silent;
  mounted.rules = fresh.rules;
  mounted.nativeName = std::move(fresh.nativeName);
  mounted.part = fresh.part;
  mounted.nativeProps = std::move(fresh.nativeProps);
  mounted.touches = fresh.touches;
  mounted.layoutId = std::move(fresh.layoutId);
  mounted.linesId = std::move(fresh.linesId);
  mounted.links = std::move(fresh.links);
  mounted.key = std::move(fresh.key);
  mounted.accessibilityLabel = std::move(fresh.accessibilityLabel);
  mounted.access = std::move(fresh.access);
  mounted.separator = fresh.separator;
}

// What stands in for a React part is not read, since the part says what it is.
void appendTexts(const Mounted& node, std::string& out) {
  if (node.separator || node.access.hidden || node.type == NodeType::React) return;
  // A view with a label reads as that, whatever is inside it.
  const std::string& own = node.accessibilityLabel.empty() && node.type == NodeType::Text ? node.text : node.accessibilityLabel;
  if (!own.empty()) {
    // With a pause between them, as React Native joins them.
    if (!out.empty()) out += ", ";
    out += own;
  }
  if (!node.accessibilityLabel.empty()) return;
  // A button inside is a stop of its own.
  for (const auto& child : node.children) {
    if (child->type != NodeType::Pressable) appendTexts(*child, out);
  }
}

// Only the platform knows what React drew, so what holds a part gets no joined label and reads as its views.
bool holdsPart(const Mounted& node) {
  return node.type == NodeType::React || std::any_of(node.children.begin(), node.children.end(), [](const auto& child) {
           return !child->separator && !child->access.hidden && holdsPart(*child);
         });
}

// Whether something else in the node can be pressed.
bool holdsControl(const Mounted& node) {
  return std::any_of(node.children.begin(), node.children.end(), [](const auto& child) {
    return !child->separator && !child->access.hidden &&
           (child->type == NodeType::Pressable || child->type == NodeType::React || holdsControl(*child));
  });
}

}  // namespace

void Reconciler::reconcile(Holder& holder, std::unique_ptr<Node> fresh, OpBatch& out) {
  if (fresh == nullptr) {
    if (holder.root != nullptr) {
      unmount(*holder.root, out);
      holder.root.reset();
    }
    return;
  }
  // The cell view is the root's box, so a root margin would only shrink the layout under an unchanged paint.
  clearParentLayout(fresh->style);
  const bool retyped = holder.root != nullptr && holder.root->type != fresh->type;
  const bool wasPressable = retyped && holder.root->type == NodeType::Pressable;
  const bool wasClipping = retyped && clips(holder.root->type, holder.root->style);
  if (retyped) {
    unmount(*holder.root, out);
    holder.root.reset();
  }
  if (holder.root == nullptr) {
    holder.root = mountNew(holder, *fresh, 0, -1, 0, out);
    // The root view outlives its node, so a new root type resets its paint, role and label even when none is set.
    if (retyped && !drawsBox(holder.root->type, holder.root->style)) emitViewStyle(*holder.root, out);
    if (retyped && !hasAccessibility(*holder.root)) emitAccessibility(holder, *holder.root, out);
    if (wasPressable) out.pressable(0, "", 1);
    if (wasClipping && !clips(holder.root->type, holder.root->style)) out.clip(0, false);
    return;
  }
  reconcileNode(holder, *holder.root, *fresh, out);
}

std::unique_ptr<Mounted> Reconciler::mountNew(Holder& holder, Node& fresh, int viewId, int parentId, int index,
                                              OpBatch& out) {
  auto mounted = std::make_unique<Mounted>();
  mounted->type = fresh.type;
  copyProps(*mounted, fresh);
  mounted->viewId = viewId;
  mounted->yoga = layout_.createNode(*mounted);
  layout_.applyStyle(mounted->yoga, mounted->style);
  if (viewId != 0) out.create(viewId, kindOf(mounted->type), parentId, index);
  if (drawsBox(mounted->type, mounted->style)) emitViewStyle(*mounted, out);
  if (clips(mounted->type, mounted->style)) out.clip(viewId, true);
  if (mounted->type == NodeType::Image) emitImage(*mounted, out);
  if (mounted->type == NodeType::Pressable) emitPressable(*mounted, out);
  if (mounted->type == NodeType::Native) out.native(viewId, mounted->nativeName, mounted->nativeProps);
  if (mounted->type == NodeType::React) out.part(viewId, mounted->part);
  if (hasAccessibility(*mounted)) emitAccessibility(holder, *mounted, out);
  if (mounted->type == NodeType::Text) mounted->textDirty = true;
  if (!mounted->links.empty()) out.textLinks(viewId, mounted->links);
  mounted->children.reserve(fresh.children.size());
  for (size_t i = 0; i < fresh.children.size(); i++) {
    auto child = mountNew(holder, *fresh.children[i], holder.nextViewId++, viewId, static_cast<int>(i), out);
    YGNodeInsertChild(mounted->yoga, child->yoga, i);
    mounted->children.push_back(std::move(child));
  }
  return mounted;
}

void Reconciler::reconcileNode(Holder& holder, Mounted& mounted, Node& fresh, OpBatch& out) {
  bool imageStyle = false;
  if (mounted.style != fresh.style) {
    bool visual = visualChanged(mounted.style, fresh.style) &&
                  (drawsBox(mounted.type, mounted.style) || drawsBox(mounted.type, fresh.style));
    bool textStyle = textStyleChanged(mounted.style, fresh.style);
    imageStyle = imageStyleChanged(mounted.style, fresh.style);
    // A text that becomes sized in both axes skips Yoga's measure, so the width it was measured at goes stale.
    if (mounted.type == NodeType::Text &&
        (mounted.style.width != fresh.style.width || mounted.style.height != fresh.style.height)) {
      mounted.measuredMaxWidth = 0;
    }
    const bool clipped = clips(mounted.type, mounted.style);
    mounted.style = fresh.style;
    layout_.applyStyle(mounted.yoga, mounted.style);
    if (visual) emitViewStyle(mounted, out);
    if (clips(mounted.type, mounted.style) != clipped) out.clip(mounted.viewId, !clipped);
    if (mounted.type == NodeType::Text && textStyle) {
      mounted.textDirty = true;
      layout_.markTextDirty(mounted.yoga);
    }
  }
  if (mounted.type == NodeType::Text && (mounted.text != fresh.text || mounted.runs != fresh.runs)) {
    mounted.text = std::move(fresh.text);
    mounted.runs = std::move(fresh.runs);
    mounted.textDirty = true;
    layout_.markTextDirty(mounted.yoga);
  }
  if (mounted.type == NodeType::Text && mounted.fontScaling != fresh.fontScaling) {
    mounted.fontScaling = fresh.fontScaling;
    mounted.textDirty = true;
    layout_.markTextDirty(mounted.yoga);
  }
  bool imageProps = mounted.type == NodeType::Image && imageChanged(mounted, fresh);
  if (imageProps) {
    mounted.imageUri = std::move(fresh.imageUri);
    mounted.imageId = std::move(fresh.imageId);
    mounted.resizeMode = fresh.resizeMode;
    mounted.tintColor = fresh.tintColor;
    mounted.imageHeaders = std::move(fresh.imageHeaders);
  }
  // One Image op after the source is copied, so a style change in the same bind never sends the old source.
  if (mounted.type == NodeType::Image && (imageStyle || imageProps)) emitImage(mounted, out);
  if (mounted.type == NodeType::Pressable && pressableChanged(mounted, fresh)) {
    mounted.pressId = std::move(fresh.pressId);
    mounted.pressedOpacity = fresh.pressedOpacity;
    mounted.hitSlop = fresh.hitSlop;
    mounted.ripple = fresh.ripple;
    mounted.takesLong = fresh.takesLong;
    mounted.silent = fresh.silent;
    mounted.rules = fresh.rules;
    emitPressable(mounted, out);
  }
  if (mounted.type == NodeType::Native) updateNative(mounted, fresh, out);
  if (accessibilityChanged(mounted, fresh)) {
    mounted.accessibilityLabel = std::move(fresh.accessibilityLabel);
    mounted.access = std::move(fresh.access);
    emitAccessibility(holder, mounted, out);
  }
  mounted.touches = fresh.touches;
  mounted.layoutId = std::move(fresh.layoutId);
  mounted.linesId = std::move(fresh.linesId);
  if (mounted.links != fresh.links) {
    mounted.links = std::move(fresh.links);
    out.textLinks(mounted.viewId, mounted.links);
  }
  mounted.key = std::move(fresh.key);
  reconcileChildren(holder, mounted, fresh, out);
}

// Keyed children match by key; unkeyed ones pair by ordinal and kind of view, as React does; the rest are removed.
void Reconciler::reconcileChildren(Holder& holder, Mounted& mounted, Node& fresh, OpBatch& out) {
  auto& old = mounted.children;
  std::vector<int> match(fresh.children.size(), -1);
  std::vector<bool> claimed(old.size(), false);
  std::unordered_map<std::string, size_t> byKey;
  for (size_t j = 0; j < old.size(); j++) {
    if (!old[j]->key.empty()) byKey.emplace(old[j]->key, j);
  }
  size_t cursor = 0;
  for (size_t i = 0; i < fresh.children.size(); i++) {
    const Node& f = *fresh.children[i];
    if (!f.key.empty()) {
      auto it = byKey.find(f.key);
      if (it != byKey.end() && !claimed[it->second] && sameView(*old[it->second], f)) {
        match[i] = static_cast<int>(it->second);
        claimed[it->second] = true;
      }
      continue;
    }
    while (cursor < old.size() && !old[cursor]->key.empty()) cursor++;
    if (cursor < old.size()) {
      if (sameView(*old[cursor], f)) {
        match[i] = static_cast<int>(cursor);
        claimed[cursor] = true;
      }
      cursor++;
    }
  }
  // Removes go first so the indices the platform sees stay valid. Before React Native 0.87, YGNodeFree alone does not mark
  // the parent dirty, and it would keep its old size.
  for (size_t j = 0; j < old.size(); j++) {
    if (claimed[j]) continue;
    YGNodeRemoveChild(mounted.yoga, old[j]->yoga);
    unmount(*old[j], out);
  }
  std::vector<std::unique_ptr<Mounted>> next;
  next.reserve(fresh.children.size());
  for (size_t i = 0; i < fresh.children.size(); i++) {
    if (match[i] < 0) {
      auto child = mountNew(holder, *fresh.children[i], holder.nextViewId++, mounted.viewId, static_cast<int>(i), out);
      YGNodeInsertChild(mounted.yoga, child->yoga, i);
      next.push_back(std::move(child));
      continue;
    }
    std::unique_ptr<Mounted> child = std::move(old[match[i]]);
    reconcileNode(holder, *child, *fresh.children[i], out);
    // The children before i are already in place, so this one sits at i or after it.
    size_t current = i;
    const size_t count = YGNodeGetChildCount(mounted.yoga);
    while (current < count && YGNodeGetChild(mounted.yoga, current) != child->yoga) current++;
    if (current != i) {
      YGNodeRemoveChild(mounted.yoga, child->yoga);
      YGNodeInsertChild(mounted.yoga, child->yoga, i);
      out.move(child->viewId, static_cast<int>(i));
    }
    next.push_back(std::move(child));
  }
  old = std::move(next);
}

// Children first, so the platform removes leaves before their parent. YGNodeFree detaches from the owner.
void Reconciler::unmount(Mounted& mounted, OpBatch& out) {
  for (auto& child : mounted.children) unmount(*child, out);
  mounted.children.clear();
  if (mounted.viewId != 0) out.remove(mounted.viewId);
  layout_.destroyNode(mounted.yoga);
  mounted.yoga = nullptr;
}

void Reconciler::freeTree(Mounted& mounted) {
  for (auto& child : mounted.children) freeTree(*child);
  mounted.children.clear();
  layout_.destroyNode(mounted.yoga);
  mounted.yoga = nullptr;
}

void Reconciler::emitAfterLayout(Holder& holder, OpBatch& out) {
  if (holder.root == nullptr) return;
  emitContentOf(*holder.root, out);
  emitRootLabel(holder, out);
  emitPressableLabels(*holder.root, out);
}

void Reconciler::emitContentOf(Mounted& node, OpBatch& out) {
  if (node.type == NodeType::Text) {
    float insetLeft = YGNodeLayoutGetPadding(node.yoga, YGEdgeLeft) + YGNodeLayoutGetBorder(node.yoga, YGEdgeLeft);
    float insetTop = YGNodeLayoutGetPadding(node.yoga, YGEdgeTop) + YGNodeLayoutGetBorder(node.yoga, YGEdgeTop);
    float insetRight = YGNodeLayoutGetPadding(node.yoga, YGEdgeRight) + YGNodeLayoutGetBorder(node.yoga, YGEdgeRight);
    const float maxWidth = Layout::widthOf(node);
    if (node.textDirty || maxWidth != node.emittedMaxWidth || insetLeft != node.emittedInsetLeft ||
        insetTop != node.emittedInsetTop || insetRight != node.emittedInsetRight) {
      out.text(node.viewId, node.text, node.runs, node.style, maxWidth, node.fontScaling, insetLeft, insetTop, insetRight);
      node.textDirty = false;
      node.toldLinesId.clear();
      node.emittedMaxWidth = maxWidth;
      node.emittedInsetLeft = insetLeft;
      node.emittedInsetTop = insetTop;
      node.emittedInsetRight = insetRight;
    }
    if (node.toldLinesId != node.linesId) {
      node.toldLinesId = node.linesId;
      if (!node.linesId.empty()) out.textLines(node.viewId, node.linesId, layout_.linesOf(node));
    }
    const TextPlace place = node.style.textAlignVertical;
    const float insetBottom = place == TextPlace::Top ? 0
                                                      : YGNodeLayoutGetPadding(node.yoga, YGEdgeBottom) +
                                                            YGNodeLayoutGetBorder(node.yoga, YGEdgeBottom);
    if (place != node.emittedPlace || insetBottom != node.emittedInsetBottom) {
      out.textPlace(node.viewId, place, insetBottom);
      node.emittedPlace = place;
      node.emittedInsetBottom = insetBottom;
    }
  }
  if (node.type == NodeType::Image) {
    std::array<float, 4> insets{};
    const std::array<YGEdge, 4> edges{YGEdgeLeft, YGEdgeTop, YGEdgeRight, YGEdgeBottom};
    for (size_t i = 0; i < edges.size(); i++) {
      insets[i] = YGNodeLayoutGetPadding(node.yoga, edges[i]) + YGNodeLayoutGetBorder(node.yoga, edges[i]);
    }
    if (insets != node.emittedImageInsets) {
      out.imageInsets(node.viewId, insets[0], insets[1], insets[2], insets[3]);
      node.emittedImageInsets = insets;
    }
  }
  // After layout, as a percent and the origin are of the box's size.
  if (node.style.transform || node.transformed) {
    const Matrix matrix = matrixOf(node.style.transform.value_or(TransformSteps{}), node.style.transformOrigin, YGNodeLayoutGetWidth(node.yoga),
                                   YGNodeLayoutGetHeight(node.yoga));
    if (matrix != node.emittedTransform) {
      out.transform(node.viewId, matrix);
      node.emittedTransform = matrix;
      node.transformed = matrix != kIdentity;
    }
  }
  for (auto& child : node.children) emitContentOf(*child, out);
}

// Without an explicit label the cell reads as its texts in order. A row that is one pressable is one element, as a
// Pressable is, unless something else in it can be pressed too. Sent only when either changes.
void Reconciler::emitRootLabel(Holder& holder, OpBatch& out) {
  const Mounted& root = *holder.root;
  std::string label = root.accessibilityLabel;
  // A row that is no element of its own leaves its words to its texts.
  if (label.empty() && root.access.accessible.value_or(true) && !holdsPart(root)) appendTexts(root, label);
  const bool single = root.type == NodeType::Pressable && !root.access.accessible && !holdsControl(root);
  if (label == holder.rootLabel && single == holder.rootIsSingle) return;
  holder.rootLabel = label;
  holder.rootIsSingle = single;
  Access access = root.access;
  if (single) access.accessible = true;
  out.accessibility(0, label, access, root.type == NodeType::Pressable);
}

// A nested pressable without a label of its own reads as the texts inside it, as React Native's views do.
void Reconciler::emitPressableLabels(Mounted& node, OpBatch& out) {
  if (node.viewId != 0 && node.type == NodeType::Pressable && node.accessibilityLabel.empty()) {
    std::string joined;
    // A separator root is left out of its row's label, not out of its own.
    if (node.separator) {
      for (const auto& child : node.children) appendTexts(*child, joined);
    } else if (!holdsPart(node)) {
      appendTexts(node, joined);
    }
    if (joined != node.derivedLabel) {
      node.derivedLabel = joined;
      out.accessibility(node.viewId, joined, node.access, true);
    }
  }
  for (auto& child : node.children) emitPressableLabels(*child, out);
}

void Reconciler::emitViewStyle(const Mounted& node, OpBatch& out) {
  bool differs = false;
  Style box = boxOf(node.style, differs);
  // An image without paint draws no box, so its box keeps no radii and the bitmap's own radii alone round it.
  if (node.type == NodeType::Image && !hasPaint(node.style)) box.borderRadii = {};
  out.viewStyle(node.viewId, box);
  if (differs) out.sides(node.viewId, node.style);
}

void Reconciler::emitImage(const Mounted& node, OpBatch& out) {
  out.image(node.viewId, node.imageUri, node.style, node.resizeMode, node.tintColor, node.imageHeaders, node.imageId);
}

void Reconciler::emitPressable(const Mounted& node, OpBatch& out) {
  out.pressable(node.viewId, node.pressId, node.pressedOpacity, node.hitSlop, node.ripple, node.takesLong, node.silent);
  if (node.rules != PressRules{}) out.pressRules(node.viewId, -1, node.rules);
}

void Reconciler::updateNative(Mounted& node, Node& fresh, OpBatch& out) {
  Value::Object changed = changedProps(node.nativeProps, fresh.nativeProps);
  if (changed.empty()) return;
  node.nativeProps = std::move(fresh.nativeProps);
  out.native(node.viewId, node.nativeName, Value(std::move(changed)));
}

void Reconciler::emitAccessibility(Holder& holder, Mounted& node, OpBatch& out) {
  out.accessibility(node.viewId, node.accessibilityLabel, node.access, node.type == NodeType::Pressable);
  // The op carries the node's own label, empty when it derives one, so the derived one goes out again after layout.
  if (node.viewId == 0) {
    holder.rootLabel = node.accessibilityLabel;
    holder.rootIsSingle = false;
  } else {
    node.derivedLabel.clear();
  }
}

void Reconciler::release(Holder& holder) {
  if (holder.root != nullptr) {
    freeTree(*holder.root);
    holder.root.reset();
  }
  holder.nextViewId = 1;
  holder.rootLabel.clear();
  holder.rootIsSingle = false;
}

}  // namespace flume
