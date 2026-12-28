#include "core/OpBatch.h"

#include <algorithm>

namespace flume {

namespace {

int32_t code(Op op) { return static_cast<int32_t>(op); }
int32_t color(std::optional<uint32_t> c, uint32_t fallback) { return static_cast<int32_t>(c.value_or(fallback)); }
float radius(const Style& s, size_t corner) { return s.borderRadii[corner].value_or(0); }
// React Native's iOS Image rounds the bitmap at the box radius less the border, whatever the padding.
float sideWidth(const Style& s, size_t side) { return std::max(0.f, s.sideWidths[side].value_or(s.borderWidth.value_or(0))); }
// A corner sits between the side with its number and the one before it.
float bitmapRadius(const Style& s, size_t corner) {
  return std::max(0.f, radius(s, corner) - std::max(sideWidth(s, corner), sideWidth(s, (corner + 3) % 4)));
}

}  // namespace

void OpBatch::create(int id, ViewKind kind, int parentId, int index) {
  ints.insert(ints.end(), {code(Op::Create), id, static_cast<int32_t>(kind), parentId, index});
  count_++;
}

void OpBatch::remove(int id) {
  ints.insert(ints.end(), {code(Op::Remove), id});
  count_++;
}

void OpBatch::frame(int id, float x, float y, float w, float h) {
  ints.insert(ints.end(), {code(Op::Frame), id});
  floats.insert(floats.end(), {x, y, w, h});
  count_++;
}

void OpBatch::layout(int id, const std::string& layoutId, const std::array<float, 4>& frame) {
  ints.insert(ints.end(), {code(Op::Layout), id, addString(layoutId)});
  floats.insert(floats.end(), frame.begin(), frame.end());
  count_++;
}

void OpBatch::textLines(int id, const std::string& linesId, const std::vector<TextLine>& lines) {
  ints.insert(ints.end(), {code(Op::TextLines), id, addString(linesId), static_cast<int32_t>(lines.size())});
  for (const TextLine& l : lines) {
    floats.insert(floats.end(), {l.start, l.end, l.x, l.y, l.width, l.height, l.descender, l.capHeight, l.ascender, l.xHeight});
  }
  count_++;
}

void OpBatch::textLinks(int id, const std::vector<TextLink>& links) {
  ints.insert(ints.end(), {code(Op::TextLinks), id, static_cast<int32_t>(links.size())});
  for (const TextLink& link : links) {
    const int flags = (link.takesLong ? 0 : 1) | (link.silent ? 2 : 0) | (link.highlights ? 0 : 4) | (link.wholeBox ? 8 : 0);
    ints.insert(ints.end(), {link.start, link.end, addString(link.id), flags});
  }
  count_++;
  for (size_t i = 0; i < links.size(); i++) {
    if (links[i].rules != PressRules{}) pressRules(id, static_cast<int>(i), links[i].rules);
  }
}

void OpBatch::pressRules(int id, int link, const PressRules& rules) {
  ints.insert(ints.end(), {code(Op::PressRules), id, link, rules.delayIn, rules.delayOut, rules.delayLong, rules.least});
  floats.insert(floats.end(), rules.retention.begin(), rules.retention.end());
  count_++;
}

void OpBatch::sides(int id, const Style& s) {
  ints.insert(ints.end(), {code(Op::Sides), id});
  for (size_t i = 0; i < 4; i++) ints.push_back(color(s.sideColors[i], s.borderColor.value_or(0xFF000000u)));
  for (size_t i = 0; i < 4; i++) floats.push_back(sideWidth(s, i));
  for (size_t i = 0; i < 4; i++) floats.push_back(radius(s, i));
  count_++;
}

void OpBatch::transform(int id, const Matrix& matrix) {
  ints.insert(ints.end(), {code(Op::Transform), id});
  floats.insert(floats.end(), matrix.begin(), matrix.end());
  count_++;
}

void OpBatch::clip(int id, bool clips) {
  ints.insert(ints.end(), {code(Op::Clip), id, clips ? 1 : 0});
  count_++;
}

void OpBatch::viewStyle(int id, const Style& s) {
  ints.insert(ints.end(), {code(Op::ViewStyle), id, color(s.backgroundColor, 0), color(s.borderColor, 0xFF000000u),
                           color(s.shadowColor, 0xFF000000u)});
  const auto offset = s.shadowOffset.value_or(std::pair<float, float>{0, -3});
  floats.insert(floats.end(), {s.opacity.value_or(1), radius(s, 0), radius(s, 1), radius(s, 2), radius(s, 3),
                               s.borderWidth.value_or(0), s.elevation.value_or(0), s.shadowOpacity.value_or(0),
                               s.shadowRadius.value_or(3), offset.first, offset.second});
  count_++;
}

void OpBatch::text(int id, const std::string& text, const std::string& runs, const Style& s, float maxWidth, int fontScaling,
                   float insetLeft, float insetTop, float insetRight) {
  ints.insert(ints.end(), {code(Op::Text), id, addString(text), color(s.color, 0xFF000000u), s.fontWeight, s.numberOfLines,
                           addStringOrNone(s.fontFamily), s.italic ? 1 : 0, static_cast<int32_t>(s.textAlign),
                           static_cast<int32_t>(s.decoration), fontScaling, addStringOrNone(runs)});
  floats.insert(floats.end(),
                {s.fontSize, maxWidth, s.lineHeight.value_or(0), s.letterSpacing.value_or(0), insetLeft, insetTop, insetRight});
  count_++;
}

void OpBatch::image(int id, const std::string& uri, const Style& s, ResizeMode mode, std::optional<uint32_t> tint,
                    const Headers& headers, const std::string& imageId) {
  ints.insert(ints.end(), {code(Op::Image), id, addString(uri), static_cast<int32_t>(mode), tint ? 1 : 0, color(tint, 0),
                           addStringOrNone(imageId), static_cast<int32_t>(headers.size())});
  for (const auto& [key, value] : headers) ints.insert(ints.end(), {addString(key), addString(value)});
  floats.insert(floats.end(), {s.width.pointsOr(0), s.height.pointsOr(0), bitmapRadius(s, 0), bitmapRadius(s, 1),
                               bitmapRadius(s, 2), bitmapRadius(s, 3)});
  count_++;
}

void OpBatch::textPlace(int id, TextPlace place, float insetBottom) {
  ints.insert(ints.end(), {code(Op::TextPlace), id, static_cast<int32_t>(place)});
  floats.push_back(insetBottom);
  count_++;
}

void OpBatch::pressable(int id, const std::string& pressId, float pressedOpacity, const std::array<float, 4>& hitSlop,
                        const Ripple& ripple, bool takesLong, bool silent) {
  const int look = (ripple.shown ? 1 : 0) | (ripple.borderless ? 2 : 0) | (ripple.foreground ? 4 : 0) | (ripple.color ? 8 : 0) |
                   (ripple.alone ? 16 : 0) | (takesLong ? 0 : 32) | (silent ? 64 : 0);
  ints.insert(ints.end(), {code(Op::Pressable), id, addString(pressId), look, color(ripple.color, 0)});
  floats.insert(floats.end(), {pressedOpacity, hitSlop[0], hitSlop[1], hitSlop[2], hitSlop[3], ripple.radius});
  count_++;
}

void OpBatch::accessibility(int id, const std::string& label, const Access& access, bool pressable) {
  const std::string role = access.role.empty() && pressable ? "button" : access.role;
  const int accessible = access.accessible ? (*access.accessible ? 1 : 0) : -1;
  const int state = access.state | (access.ignoresInvertColors ? kIgnoresInvertColors : 0) | (access.hidden ? kHidden : 0);
  ints.insert(ints.end(), {code(Op::Accessibility), id, addStringOrNone(label), addStringOrNone(access.testID),
                           addStringOrNone(role), addStringOrNone(access.hint), state, accessible});
  count_++;
}

void OpBatch::move(int id, int index) {
  ints.insert(ints.end(), {code(Op::Move), id, index});
  count_++;
}

void OpBatch::imageInsets(int id, float left, float top, float right, float bottom) {
  ints.insert(ints.end(), {code(Op::ImageInsets), id});
  floats.insert(floats.end(), {left, top, right, bottom});
  count_++;
}

void OpBatch::native(int id, const std::string& name, Value props) {
  values.push_back(std::move(props));
  ints.insert(ints.end(), {code(Op::Native), id, addString(name), static_cast<int32_t>(values.size() - 1)});
  count_++;
}

void OpBatch::part(int id, int part) {
  ints.insert(ints.end(), {code(Op::Part), id, part});
  count_++;
}

void OpBatch::clear() {
  ints.clear();
  floats.clear();
  strings.clear();
  values.clear();
  rootWidth = 0;
  rootHeight = 0;
  rawWidth = 0;
  rawHeight = 0;
  first = false;
  timed = false;
  stats.fill(0);
  count_ = 0;
}

int32_t OpBatch::addString(const std::string& s) {
  strings.push_back(s);
  return static_cast<int32_t>(strings.size() - 1);
}

int32_t OpBatch::addStringOrNone(const std::string& s) { return s.empty() ? -1 : addString(s); }

}  // namespace flume
