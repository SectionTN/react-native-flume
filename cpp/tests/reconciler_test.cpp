#include "doctest.h"

#include <algorithm>
#include <array>
#include <string_view>
#include <vector>

#include "batch.h"
#include "core/Layout.h"
#include "core/Reconciler.h"
#include "core/TreeParser.h"
#include "fake_measurer.h"
#include "values.h"

namespace {

using Frame = std::array<float, 4>;

// One holder bound the way the engine does it: reconcile, layout, frames, then the text ops.
struct Rig {
  FakeMeasurer fake;
  flume::Layout layout{fake, 1};
  flume::Reconciler rec{layout};
  flume::Holder holder;
  flume::OpBatch batch;

  void bind(const flume::Value& tree, float width = 360) {
    batch.clear();
    auto parsed = flume::parseTree(tree);
    REQUIRE(parsed.root);
    rec.reconcile(holder, std::move(parsed.root), batch);
    layout.layout(*holder.root, width, NAN);
    layout.readFrames(*holder.root, batch);
    rec.emitAfterLayout(holder, batch);
  }
};

flume::Value imageNode(const char* uri) {
  return obj({{"type", V("image")},
              {"source", V(uri)},
              {"style", obj({{"width", V(40)}, {"height", V(40)}, {"borderRadius", V(20)}})}});
}

flume::Value textNode(const char* text, int fontSize, const char* color) {
  return obj({{"type", V("text")}, {"text", V(text)}, {"style", obj({{"fontSize", V(fontSize)}, {"color", V(color)}})}});
}

flume::Value rowCell(flume::Value first, std::vector<flume::Value> column, const char* background = nullptr) {
  flume::Value::Object style{{"flexDirection", V("row")}, {"padding", V(12)}, {"gap", V(12)}, {"alignItems", V("center")}};
  if (background != nullptr) style.emplace_back("backgroundColor", V(background));
  flume::Value::Array children{std::move(first)};
  if (!column.empty()) {
    children.push_back(obj({{"type", V("view")},
                            {"style", obj({{"flex", V(1)}})},
                            {"children", flume::Value(flume::Value::Array(column.begin(), column.end()))}}));
  }
  return flume::Value(flume::Value::Object{{"type", V("view")},
                                           {"style", flume::Value(std::move(style))},
                                           {"children", flume::Value(std::move(children))}});
}

flume::Value chatLike() {
  return rowCell(imageNode("https://x/a.png"), {textNode("hello", 16, "#111"), textNode("9:41", 12, "#666")});
}

std::vector<int> idsOf(const flume::OpBatch& batch, size_t count) {
  std::vector<int> ids;
  for (const auto& op : decode(batch)) {
    if (ids.size() == count) break;
    ids.push_back(op.id);
  }
  return ids;
}

}  // namespace

TEST_CASE("first bind creates every view in document order") {
  Rig rig;
  rig.bind(chatCell());
  CHECK(opsOf(rig.batch) == std::vector<int>{1, 6, 1, 1, 1, 3, 3, 3, 3, 3, 5, 5, 8});
  CHECK(rig.holder.root->children[1]->children[1]->viewId == 4);
  CHECK(createdParent(rig.batch, 3) == 2);
  CHECK(textMaxWidth(rig.batch, 3) == 284.0f);
  CHECK(rig.batch.rootHeight == 64.0f);
}

TEST_CASE("an equal tree emits nothing") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(chatLike());
  CHECK(rig.batch.opCount() == 0);
  CHECK(rig.batch.rootHeight == 64.0f);
}

TEST_CASE("a changed text emits one Text op") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(imageNode("https://x/a.png"), {textNode("hello", 16, "#111"), textNode("9:42", 12, "#666")}));
  CHECK(opsOf(rig.batch) == std::vector<int>{5, 8});
  CHECK(rig.batch.strings[textOp(rig.batch, 4).ints[0]] == "9:42");
}

TEST_CASE("fewer children remove from the end") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(imageNode("https://x/a.png"), {textNode("hello", 16, "#111")}));
  CHECK(opsOf(rig.batch) == std::vector<int>{2, 3, 8});
  CHECK(idsOf(rig.batch, 1) == std::vector<int>{4});
  CHECK(frameOf(rig.batch, 2) == Frame{64, 22, 284, 20});
  CHECK_FALSE(frameOf(rig.batch, 3).has_value());
}

TEST_CASE("more children create at the end") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(imageNode("https://x/a.png"),
                   {textNode("hello", 16, "#111"), textNode("9:41", 12, "#666"), textNode("x", 12, "#666")}));
  auto ops = opsOf(rig.batch);
  CHECK(ops.front() == 1);
  CHECK(ops.back() == 8);
  CHECK(createdParent(rig.batch, 5) == 2);
  CHECK(decode(rig.batch).front().ints[2] == 2);
  CHECK(rig.batch.rootHeight == 76.0f);
}

TEST_CASE("a type change at a position replaces the view") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(obj({{"type", V("view")}, {"style", obj({{"width", V(40)}, {"height", V(40)}})}}),
                   {textNode("hello", 16, "#111"), textNode("9:41", 12, "#666")}));
  auto ops = opsOf(rig.batch);
  REQUIRE(ops.size() >= 2);
  CHECK(ops[0] == 2);
  CHECK(ops[1] == 1);
  CHECK(idsOf(rig.batch, 2) == std::vector<int>{1, 5});
  CHECK(rig.holder.root->children[0]->viewId == 5);
}

TEST_CASE("removing a subtree removes children first") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(imageNode("https://x/a.png"), {}));
  auto ops = opsOf(rig.batch);
  REQUIRE(ops.size() >= 3);
  CHECK(std::vector<int>(ops.begin(), ops.begin() + 3) == std::vector<int>{2, 2, 2});
  CHECK(idsOf(rig.batch, 3) == std::vector<int>{3, 4, 2});
}

TEST_CASE("visual changes emit style and image ops") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(rowCell(imageNode("https://x/a.png"), {textNode("hello", 16, "#111"), textNode("9:41", 12, "#666")}, "#fff"));
  CHECK(opsOf(rig.batch) == std::vector<int>{4});
  CHECK(decode(rig.batch).front().id == 0);
  rig.bind(rowCell(imageNode("https://x/b.png"), {textNode("hello", 16, "#111"), textNode("9:41", 12, "#666")}, "#fff"));
  CHECK(opsOf(rig.batch) == std::vector<int>{6});
  CHECK(rig.batch.strings.back() == "https://x/b.png");
}

TEST_CASE("release frees the tree") {
  Rig rig;
  rig.bind(chatCell());
  rig.rec.release(rig.holder);
  CHECK(rig.holder.root == nullptr);
}

TEST_CASE("a narrower width re-emits the text op with the new max width") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(chatCell(), 300);
  CHECK(textMaxWidth(rig.batch, 3) == 224.0f);
  CHECK(textMaxWidth(rig.batch, 4) == 224.0f);
}

TEST_CASE("invalidated text is measured and sent again at the same width") {
  Rig rig;
  rig.bind(chatCell());
  rig.layout.cache().clear();
  rig.layout.invalidateText(*rig.holder.root);
  int calls = rig.layout.measureCalls;
  rig.bind(chatCell());
  CHECK(rig.layout.measureCalls > calls);
  CHECK(textMaxWidth(rig.batch, 3) == 284.0f);
}

TEST_CASE("a width laid out before still re-measures and re-sends the text") {
  Rig rig;
  rig.bind(chatCell());
  rig.bind(chatCell(), 300);
  int calls = rig.layout.measureCalls;
  rig.bind(chatCell());
  CHECK(rig.layout.measureCalls > calls);
  CHECK(textMaxWidth(rig.batch, 3) == 284.0f);
}

TEST_CASE("a pressable mounts with its id and pressed opacity") {
  Rig rig;
  rig.bind(rowCell(obj({{"type", V("pressable")}, {"id", V("like")}, {"children", arr({textNode("Like", 14, "#0066ff")})}}), {}));
  auto op = firstOp(rig.batch, 7, 1);
  CHECK(rig.batch.strings[op.ints[0]] == "like");
  CHECK(op.floats[0] == 0.7f);
  CHECK(createdParent(rig.batch, 2) == 1);
}

TEST_CASE("a text is sent its place only when it is not at the top, or was not") {
  Rig rig;
  auto row = [](const char* key, const char* place) {
    return obj({{"type", V("view")},
                {"children", arr({obj({{"type", V("text")},
                                       {"text", V("a")},
                                       {"style", obj({{"height", V(40)}, {"paddingBottom", V(4)}, {key, V(place)}})}})})}});
  };
  auto places = [&rig] {
    std::vector<std::pair<int, float>> sent;
    for (const auto& op : decode(rig.batch))
      if (op.op == 16) sent.emplace_back(op.ints[0], op.floats[0]);
    return sent;
  };
  using Sent = std::vector<std::pair<int, float>>;
  rig.bind(row("textAlignVertical", "top"));
  CHECK(places().empty());
  rig.bind(row("textAlignVertical", "center"));
  CHECK(places() == Sent{{1, 4}});
  rig.bind(row("verticalAlign", "middle"));
  CHECK(places().empty());
  rig.bind(row("verticalAlign", "bottom"));
  CHECK(places() == Sent{{2, 4}});
  rig.bind(row("textAlignVertical", "auto"));
  CHECK(places() == Sent{{0, 0}});
}

TEST_CASE("a pressable is sent again when its ripple changes") {
  Rig rig;
  auto row = [](const char* color) {
    return rowCell(obj({{"type", V("pressable")}, {"id", V("like")}, {"android_ripple", obj({{"color", V(color)}})}}), {});
  };
  rig.bind(row("#ff0000"));
  rig.bind(row("#ff0000"));
  CHECK(rig.batch.ints.empty());
  rig.bind(row("#00ff00"));
  auto op = firstOp(rig.batch, 7, 1);
  CHECK(op.ints[1] == (1 | 8 | 16));
  CHECK(static_cast<uint32_t>(op.ints[2]) == 0xff00ff00u);
}

TEST_CASE("the press rules of a pressable are sent when they are not the defaults, and again after a change") {
  Rig rig;
  const auto bind = [&](std::optional<int> delay) {
    auto button = obj({{"type", V("pressable")}, {"id", V("like")}, {"delayPressIn", delay ? V(*delay) : flume::Value()}});
    rig.bind(rowCell(std::move(button), {}));
    const std::vector<int> ops = opsOf(rig.batch);
    return std::count(ops.begin(), ops.end(), 20);
  };
  CHECK(bind(std::nullopt) == 0);
  CHECK(bind(40) == 1);
  CHECK(bind(40) == 0);
}

TEST_CASE("a pressable without a label reads as the texts inside it") {
  auto row = [](const char* text) {
    return rowCell(obj({{"type", V("pressable")}, {"id", V("like")}, {"children", arr({textNode(text, 14, "#0066ff")})}}), {});
  };
  // The last accessibility op for the pressable, view 1.
  auto label = [](const flume::OpBatch& batch) -> std::optional<std::string> {
    std::optional<std::string> found;
    for (const auto& op : decode(batch)) {
      if (op.op == 8 && op.id == 1) found = op.ints[0] < 0 ? "" : batch.strings[op.ints[0]];
    }
    return found;
  };
  Rig rig;
  rig.bind(row("Like"));
  CHECK(label(rig.batch) == "Like");
  CHECK(rig.batch.strings[firstOp(rig.batch, 8, 1).ints[2]] == "button");
  rig.bind(row("Like"));
  CHECK_FALSE(label(rig.batch).has_value());
  rig.bind(row("Liked"));
  CHECK(label(rig.batch) == "Liked");
}

TEST_CASE("a text op carries the font options") {
  Rig rig;
  rig.bind(obj({{"type", V("text")}, {"text", V("a")}, {"allowFontScaling", V(false)},
                {"style", obj({{"fontFamily", V("Inter")}, {"fontStyle", V("italic")}, {"lineHeight", V(20)},
                               {"letterSpacing", V(0.5)}, {"textAlign", V("center")}, {"textDecorationLine", V("underline line-through")}})}}));
  auto op = textOp(rig.batch, 1);
  CHECK(rig.batch.strings[op.ints[4]] == "Inter");
  CHECK(op.ints[5] == 1);
  CHECK(op.ints[6] == 3);
  CHECK(op.ints[7] == 3);
  CHECK(op.floats[2] == 20.0f);
  CHECK(op.floats[3] == 0.5f);
  CHECK(op.ints[8] == 0);
}

TEST_CASE("an image op carries resize mode, tint and headers") {
  Rig rig;
  rig.bind(rowCell(obj({{"type", V("image")}, {"source", obj({{"uri", V("u")}, {"headers", obj({{"A", V("b")}})}})},
                        {"resizeMode", V("stretch")}, {"tintColor", V("#f00")},
                        {"style", obj({{"width", V(40)}, {"height", V(40)}, {"borderTopLeftRadius", V(8)}})}}), {}));
  auto op = firstOp(rig.batch, 6, 1);
  CHECK(op.ints[1] == 2);
  CHECK(op.ints[2] == 1);
  CHECK(static_cast<uint32_t>(op.ints[3]) == 0xFFFF0000u);
  CHECK(op.ints[5] == 1);
  CHECK(rig.batch.strings[op.ints[6]] == "A");
  CHECK(op.floats[2] == 8.0f);
  CHECK(op.floats[3] == 0.0f);
}

TEST_CASE("a hidden part is no part of the row's label, and its button is no other stop") {
  Rig rig;
  const auto words = [](const char* text) { return obj({{"type", V("text")}, {"text", V(text)}}); };
  const auto row = [&](bool hidden) {
    return obj({{"type", V("pressable")},
                {"id", V("open")},
                {"children", arr({words("Name"), obj({{"type", V("view")},
                                                      {"accessibilityElementsHidden", V(hidden)},
                                                      {"children", arr({words("icon"), obj({{"type", V("pressable")}, {"id", V("x")}})})}})})}});
  };
  const auto label = [&] {
    std::string found;
    for (const auto& op : decode(rig.batch)) {
      if (op.op == 8 && op.id == 0) found = (op.ints[0] < 0 ? "" : rig.batch.strings[op.ints[0]]) + (op.ints[5] == 1 ? " one stop" : "");
    }
    return found;
  };
  rig.bind(row(true));
  CHECK(label() == "Name one stop");
  bool told = false;
  for (const auto& op : decode(rig.batch)) told = told || (op.op == 8 && (op.ints[4] & flume::kHidden) != 0);
  CHECK(told);
  rig.bind(row(false));
  CHECK(label() == "Name, icon");
}

TEST_CASE("the root label joins the texts in order") {
  Rig rig;
  rig.bind(chatCell());
  auto op = firstOp(rig.batch, 8, 0);
  CHECK(rig.batch.strings[op.ints[0]] == "hello, 9:41");
  rig.bind(chatCell());
  auto ops = opsOf(rig.batch);
  CHECK(std::count(ops.begin(), ops.end(), 8) == 0);
}

TEST_CASE("a root testID change keeps the label derived from the texts") {
  auto row = [](const char* type, const char* testID) {
    auto text = arr({obj({{"type", V("text")}, {"text", V("hello")}})});
    if (std::string_view(type) == "pressable") {
      return obj({{"type", V(type)}, {"id", V("row")}, {"testID", V(testID)}, {"children", text}});
    }
    return obj({{"type", V(type)}, {"testID", V(testID)}, {"children", text}});
  };
  auto lastRootOp = [](const flume::OpBatch& batch) {
    std::optional<DecodedOp> last;
    for (const auto& op : decode(batch)) {
      if (op.op == 8 && op.id == 0) last = op;
    }
    return last;
  };
  Rig rig;
  rig.bind(row("view", "a"));
  rig.bind(row("view", "b"));
  auto last = lastRootOp(rig.batch);
  REQUIRE(last.has_value());
  CHECK(rig.batch.strings[last->ints[0]] == "hello");
  CHECK(rig.batch.strings[last->ints[1]] == "b");
  CHECK(last->ints[2] == -1);

  Rig pressable;
  pressable.bind(row("pressable", "a"));
  pressable.bind(row("pressable", "b"));
  last = lastRootOp(pressable.batch);
  REQUIRE(last.has_value());
  CHECK(pressable.batch.strings[last->ints[0]] == "hello");
  CHECK(pressable.batch.strings[last->ints[2]] == "button");
}

TEST_CASE("a row reads the labels of what is inside it, and a row that is one pressable is one element") {
  auto last = [](const flume::OpBatch& batch) {
    std::optional<DecodedOp> found;
    for (const auto& op : decode(batch)) {
      if (op.op == 8 && op.id == 0) found = op;
    }
    return found;
  };
  auto likes = obj({{"type", V("text")}, {"text", V("12")}, {"accessibilityLabel", V("12 likes")}});
  auto photo = obj({{"type", V("image")}, {"source", V("https://x/a.png")}, {"accessibilityLabel", V("Photo of Ada")}});
  auto button = obj({{"type", V("pressable")}, {"id", V("like")}, {"children", arr({textNode("Like", 14, "#111")})}});
  Rig rig;
  rig.bind(obj({{"type", V("pressable")}, {"id", V("row")}, {"children", arr({photo, textNode("Ada", 14, "#111"), likes})}}));
  auto op = last(rig.batch);
  REQUIRE(op.has_value());
  CHECK(rig.batch.strings[op->ints[0]] == "Photo of Ada, Ada, 12 likes");
  CHECK(op->ints[5] == 1);
  // A button that comes into the row stays reachable, and says its own words.
  rig.bind(obj({{"type", V("pressable")}, {"id", V("row")}, {"children", arr({photo, textNode("Ada", 14, "#111"), likes, button})}}));
  op = last(rig.batch);
  REQUIRE(op.has_value());
  CHECK(rig.batch.strings[op->ints[0]] == "Photo of Ada, Ada, 12 likes");
  CHECK(op->ints[5] == -1);
}

TEST_CASE("a border on one side takes room there, and goes away with its style") {
  auto row = [](const char* key, double width) {
    return obj({{"type", V("view")}, {"style", obj({{"padding", V(4)}, {key, V(width)}})}, {"children", arr({textNode("a", 14, "#111")})}});
  };
  auto count = [](const flume::OpBatch& batch) {
    const auto ops = decode(batch);
    return std::count_if(ops.begin(), ops.end(), [](const auto& op) { return op.op == 13; });
  };
  Rig rig;
  rig.bind(row("borderBottomWidth", 3));
  auto op = firstOp(rig.batch, 13, 0);
  CHECK(std::vector<float>(op.floats.begin(), op.floats.begin() + 4) == std::vector<float>{0, 0, 3, 0});
  CHECK(firstOp(rig.batch, 4, 0).floats[5] == 0);
  const float tall = rig.batch.rootHeight;
  rig.bind(row("borderWidth", 1));
  CHECK(count(rig.batch) == 0);
  CHECK(firstOp(rig.batch, 4, 0).floats[5] == 1);
  CHECK(tall - rig.batch.rootHeight == 1);
  // Four sides that say the same are one border.
  rig.bind(obj({{"type", V("view")}, {"style", obj({{"borderWidth", V(2)}, {"borderTopWidth", V(2)}, {"borderLeftColor", V("#000")}})}}));
  CHECK(count(rig.batch) == 0);
  CHECK(firstOp(rig.batch, 4, 0).floats[5] == 2);
}

TEST_CASE("a new look for a piece of a text measures and sends the text again") {
  auto row = [](const char* weight) {
    return obj({{"type", V("view")}, {"children", arr({obj({{"type", V("text")}, {"text", arr({V("a "), obj({{"type", V("text")}, {"text", V("b")}, {"style", obj({{"fontWeight", V(weight)}})}})})}})})}});
  };
  Rig rig;
  rig.bind(row("700"));
  const auto op = textOp(rig.batch, 1);
  CHECK(rig.batch.strings[op.ints[0]] == "a b");
  const std::string before = rig.batch.strings[op.ints[9]];
  rig.bind(row("400"));
  CHECK(rig.batch.strings[textOp(rig.batch, 1).ints[9]] != before);
  rig.bind(row("400"));
  const auto ops = decode(rig.batch);
  CHECK(std::none_of(ops.begin(), ops.end(), [](const auto& each) { return each.op == 5; }));
}

TEST_CASE("a root whose transform comes and goes keeps its views") {
  auto row = [](const flume::Value& transform) {
    return obj({{"type", V("view")}, {"style", obj({{"transform", transform}})}, {"children", arr({obj({{"type", V("text")}, {"text", V("a")}})})}});
  };
  Rig rig;
  rig.bind(row(arr({})));
  rig.bind(row(arr({obj({{"scale", V(0.95)}})})));
  const auto ops = decode(rig.batch);
  CHECK(std::count_if(ops.begin(), ops.end(), [](const auto& op) { return op.op == 1 || op.op == 2; }) == 0);
  CHECK(std::count_if(ops.begin(), ops.end(), [](const auto& op) { return op.op == 14; }) == 1);
}

TEST_CASE("a box says when its overflow is hidden, and when it is not any more") {
  auto row = [](const char* type, const char* overflow) {
    return obj({{"type", V(type)}, {"style", obj({{"overflow", V(overflow)}})}, {"children", arr({obj({{"type", V("text")}, {"text", V("a")}, {"style", obj({{"overflow", V("hidden")}})}})})}});
  };
  auto clips = [](Rig& rig) {
    std::vector<std::pair<int, int>> out;
    for (const auto& op : decode(rig.batch)) {
      if (op.op == 15) out.emplace_back(op.id, op.ints[0]);
    }
    return out;
  };
  using Sent = std::vector<std::pair<int, int>>;
  Rig rig;
  rig.bind(row("view", "hidden"));
  CHECK(clips(rig) == Sent{{0, 1}});
  rig.bind(row("view", "hidden"));
  CHECK(clips(rig).empty());
  rig.bind(row("view", "visible"));
  CHECK(clips(rig) == Sent{{0, 0}});
  rig.bind(row("view", "hidden"));
  // A root of another type takes the same view.
  rig.bind(row("pressable", "visible"));
  CHECK(clips(rig) == Sent{{0, 0}});
}

TEST_CASE("a transform is sent with its box, again when the size it depends on changes, and once when it goes") {
  auto row = [](const flume::Value& transform, double width) {
    return obj({{"type", V("view")}, {"children", arr({obj({{"type", V("view")}, {"style", obj({{"width", V(width)}, {"height", V(10)}, {"transform", transform}})}})})}});
  };
  auto sent = [](Rig& rig) {
    std::vector<flume::Matrix> out;
    for (const auto& op : decode(rig.batch)) {
      if (op.op != 14) continue;
      flume::Matrix m;
      std::copy(op.floats.begin(), op.floats.end(), m.begin());
      out.push_back(m);
    }
    return out;
  };
  const auto half = arr({obj({{"translateX", V("50%")}})});
  Rig rig;
  rig.bind(row(half, 40));
  REQUIRE(sent(rig).size() == 1);
  CHECK(sent(rig)[0][12] == 20);
  rig.bind(row(half, 40));
  CHECK(sent(rig).empty());
  rig.bind(row(half, 60));
  REQUIRE(sent(rig).size() == 1);
  CHECK(sent(rig)[0][12] == 30);
  rig.bind(row(flume::Value(), 60));
  CHECK(sent(rig) == std::vector<flume::Matrix>{flume::kIdentity});
  rig.bind(row(flume::Value(), 60));
  CHECK(sent(rig).empty());
}

TEST_CASE("a border change re-emits the view style") {
  Rig rig;
  rig.bind(rowCell(imageNode("u"), {}, "#fff"));
  rig.bind(obj({{"type", V("view")},
                {"style", obj({{"flexDirection", V("row")}, {"padding", V(12)}, {"gap", V(12)}, {"alignItems", V("center")},
                               {"backgroundColor", V("#fff")}, {"borderWidth", V(2)}, {"borderColor", V("#000")}})},
                {"children", arr({imageNode("u")})}}));
  auto op = firstOp(rig.batch, 4, 0);
  CHECK(op.floats[5] == 2.0f);
  CHECK(static_cast<uint32_t>(op.ints[1]) == 0xFF000000u);
}

TEST_CASE("a shadow change re-emits the view style") {
  auto card = [](double opacity) {
    return obj({{"type", V("view")},
                {"style", obj({{"backgroundColor", V("#fff")}, {"shadowColor", V("#000")},
                               {"shadowOpacity", V(opacity)}, {"shadowRadius", V(4)}})}});
  };
  Rig rig;
  rig.bind(card(0.4));
  rig.bind(card(0));
  CHECK(firstOp(rig.batch, 4, 0).floats[7] == 0.0f);
}

namespace {

flume::Value styledImage(flume::Value::Object extra) {
  flume::Value::Object style{{"width", V(40)}, {"height", V(40)}, {"borderRadius", V(20)}};
  for (auto& entry : extra) style.push_back(std::move(entry));
  return rowCell(obj({{"type", V("image")}, {"source", V("u")}, {"style", flume::Value(std::move(style))}}), {});
}

int indexOf(const flume::OpBatch& batch, int code, int id) {
  auto ops = decode(batch);
  for (size_t i = 0; i < ops.size(); i++) {
    if (ops[i].op == code && ops[i].id == id) return static_cast<int>(i);
  }
  return -1;
}

}  // namespace

TEST_CASE("a node with a layoutId tells its frame once, and again for another frame or another id") {
  Rig rig;
  const auto box = [](const char* id, int height) {
    return obj({{"type", V("view")}, {"layoutId", V(id)}, {"style", obj({{"height", V(height)}})}});
  };
  const auto told = [&] {
    std::string out;
    for (const auto& op : decode(rig.batch)) {
      if (op.op == 17) out += rig.batch.strings[op.ints[0]] + " " + std::to_string(static_cast<int>(op.floats[3])) + ";";
    }
    return out;
  };
  rig.bind(rowCell(box("a", 40), {}));
  CHECK(told() == "a 40;");
  rig.bind(rowCell(box("a", 40), {}));
  CHECK(told() == "");
  rig.bind(rowCell(box("a", 50), {}));
  CHECK(told() == "a 50;");
  rig.bind(rowCell(box("b", 50), {}));
  CHECK(told() == "b 50;");
}

TEST_CASE("a piece of a text with an id is a link over its words, one inside another after it") {
  Rig rig;
  const auto text = [](const char* words) {
    return obj({{"type", V("text")},
                {"id", V("post")},
                {"suppressHighlighting", V(true)},
                {"text", arr({V("h\xC3\xA9 "), obj({{"type", V("text")}, {"id", V("user")}, {"longPress", V(false)},
                                                 {"text", arr({V(words), obj({{"type", V("text")}, {"id", V("tag")}, {"text", V("!")}})})}})})}});
  };
  const auto told = [&] {
    std::string out;
    for (const auto& op : decode(rig.batch)) {
      if (op.op != 19) continue;
      for (int i = 0; i < op.ints[0]; i++) {
        const int* link = op.ints.data() + 1 + 4 * i;
        out += rig.batch.strings[link[2]] + " " + std::to_string(link[0]) + "-" + std::to_string(link[1]) + " " + std::to_string(link[3]) + ";";
      }
      if (op.ints[0] == 0) out += "none";
    }
    return out;
  };
  rig.bind(rowCell(text("Bob"), {}));
  CHECK(told() == "post 0-0 12;user 3-7 1;tag 6-7 0;");
  rig.bind(rowCell(text("Bob"), {}));
  CHECK(told() == "");
  rig.bind(rowCell(text("Anna"), {}));
  CHECK(told() == "post 0-0 12;user 3-8 1;tag 7-8 0;");
  rig.bind(rowCell(obj({{"type", V("text")}, {"text", V("plain")}}), {}));
  CHECK(told() == "none");
}

TEST_CASE("a text with a linesId tells its lines once, and again for other words or another id") {
  Rig rig;
  const auto words = [](const char* id, const char* text) {
    return obj({{"type", V("text")}, {"text", V(text)}, {"linesId", V(id)}});
  };
  const auto told = [&] {
    std::string out;
    for (const auto& op : decode(rig.batch)) {
      if (op.op == 18) out += rig.batch.strings[op.ints[0]] + " " + std::to_string(op.ints[1]) + ";";
    }
    return out;
  };
  rig.bind(rowCell(words("a", "one"), {}), 60);
  CHECK(told() == "a 1;");
  rig.bind(rowCell(words("a", "one"), {}), 60);
  CHECK(told() == "");
  rig.bind(rowCell(words("a", "one two three"), {}), 60);
  CHECK(told().starts_with("a "));
  rig.bind(rowCell(words("b", "one two three"), {}), 60);
  CHECK(told().starts_with("b "));
}

TEST_CASE("an image with another id is told of again, and one without an id has none") {
  Rig rig;
  const auto photo = [](const char* id) {
    flume::Value::Object image{{"type", V("image")}, {"source", V("u")}};
    if (id != nullptr) image.emplace_back("id", V(id));
    return flume::Value(std::move(image));
  };
  const auto idOf = [&] {
    const auto op = firstOp(rig.batch, 6, 1);
    return op.ints[4] < 0 ? std::string("none") : rig.batch.strings[op.ints[4]];
  };
  rig.bind(rowCell(photo("a"), {}));
  CHECK(idOf() == "a");
  rig.bind(rowCell(photo("a"), {}));
  CHECK(indexOf(rig.batch, 6, 1) == -1);
  rig.bind(rowCell(photo("b"), {}));
  CHECK(idOf() == "b");
  rig.bind(rowCell(photo(nullptr), {}));
  CHECK(idOf() == "none");
}

TEST_CASE("an image's background and border reach it as a view style before its image op") {
  Rig rig;
  rig.bind(styledImage({{"backgroundColor", V("#ddd")}, {"borderWidth", V(2)}, {"borderColor", V("#f00")}}));
  auto op = firstOp(rig.batch, 4, 1);
  CHECK(static_cast<uint32_t>(op.ints[0]) == 0xFFDDDDDDu);
  CHECK(static_cast<uint32_t>(op.ints[1]) == 0xFFFF0000u);
  CHECK(op.floats[1] == 20.0f);
  CHECK(op.floats[5] == 2.0f);
  CHECK(indexOf(rig.batch, 4, 1) < indexOf(rig.batch, 6, 1));
}

TEST_CASE("an image that drops its background gets a view style that clears it") {
  Rig rig;
  rig.bind(styledImage({{"backgroundColor", V("#ddd")}}));
  rig.bind(styledImage({}));
  CHECK(firstOp(rig.batch, 4, 1).ints[0] == 0);
}

TEST_CASE("a bordered image rounds its bitmap at its radii less the border, as React Native's iOS Image does") {
  Rig rig;
  rig.bind(styledImage({{"borderWidth", V(3)}, {"borderTopLeftRadius", V(2)}, {"padding", V(6)}}));
  auto image = firstOp(rig.batch, 6, 1);
  CHECK(std::vector<float>(image.floats.begin() + 2, image.floats.begin() + 6) == std::vector<float>{0, 17, 17, 17});
  CHECK(firstOp(rig.batch, 4, 1).floats[2] == 20.0f);
  rig.bind(styledImage({{"borderWidth", V(5)}, {"borderTopLeftRadius", V(2)}, {"padding", V(6)}}));
  CHECK(firstOp(rig.batch, 6, 1).floats[3] == 15.0f);
}

TEST_CASE("an image that changes its source and its border in one bind gets the new source") {
  Rig rig;
  auto image = [](const char* uri, int border) {
    return rowCell(obj({{"type", V("image")}, {"source", V(uri)},
                        {"style", obj({{"width", V(40)}, {"height", V(40)}, {"borderWidth", V(border)}})}}),
                   {});
  };
  rig.bind(image("u", 2));
  rig.bind(image("v", 4));
  CHECK(rig.batch.strings[firstOp(rig.batch, 6, 1).ints[0]] == "v");
}

TEST_CASE("an image that drops its paint leaves its box unclipped, so a later radius is the bitmap's alone") {
  Rig rig;
  rig.bind(styledImage({{"backgroundColor", V("#ddd")}}));
  rig.bind(styledImage({}));
  auto cleared = firstOp(rig.batch, 4, 1);
  CHECK(std::vector<float>(cleared.floats.begin() + 1, cleared.floats.begin() + 5) == std::vector<float>{0, 0, 0, 0});
  rig.bind(styledImage({{"borderRadius", V(8)}}));
  CHECK(indexOf(rig.batch, 4, 1) == -1);
  CHECK(firstOp(rig.batch, 6, 1).floats[2] == 8.0f);
}

TEST_CASE("an image's content insets are its padding and border, sent after layout when they change") {
  Rig rig;
  rig.bind(styledImage({{"borderWidth", V(2)}, {"padding", V(3)}, {"paddingLeft", V(5)}}));
  auto op = firstOp(rig.batch, 10, 1);
  CHECK(op.floats == std::vector<float>{7, 5, 5, 5});
  CHECK(indexOf(rig.batch, 10, 1) > indexOf(rig.batch, 3, 1));
  rig.bind(styledImage({}));
  CHECK(firstOp(rig.batch, 10, 1).floats == std::vector<float>{0, 0, 0, 0});
  rig.bind(styledImage({}));
  CHECK(indexOf(rig.batch, 10, 1) == -1);
}

TEST_CASE("a text's background, border and radius reach it as a view style") {
  Rig rig;
  rig.bind(rowCell(obj({{"type", V("text")},
                        {"text", V("tag")},
                        {"style", obj({{"backgroundColor", V("#e8f0ff")}, {"borderRadius", V(6)},
                                       {"borderWidth", V(1)}, {"paddingHorizontal", V(8)}})}}),
                   {}));
  auto op = firstOp(rig.batch, 4, 1);
  CHECK(static_cast<uint32_t>(op.ints[0]) == 0xFFE8F0FFu);
  CHECK(op.floats[1] == 6.0f);
  CHECK(op.floats[5] == 1.0f);
}

TEST_CASE("a fixed-size text Yoga never measures wraps inside its padding and border") {
  Rig rig;
  rig.bind(rowCell(obj({{"type", V("text")},
                        {"text", V("9")},
                        {"style", obj({{"width", V(24)}, {"height", V(24)}, {"borderWidth", V(2)},
                                       {"paddingHorizontal", V(1)}, {"textAlign", V("center")}})}}),
                   {}));
  auto op = textOp(rig.batch, 1);
  CHECK(op.floats[1] == 18.0f);
  CHECK(op.floats[4] == 3.0f);
}

TEST_CASE("a measured text that gets a fixed size drops the width it was measured at") {
  Rig rig;
  rig.bind(rowCell(obj({{"type", V("text")}, {"text", V("9")}, {"style", obj({{"textAlign", V("center")}})}}), {}));
  rig.bind(rowCell(obj({{"type", V("text")},
                        {"text", V("9")},
                        {"style", obj({{"width", V(24)}, {"height", V(24)}, {"borderWidth", V(2)},
                                       {"paddingHorizontal", V(1)}, {"textAlign", V("center")}})}}),
                   {}));
  CHECK(textMaxWidth(rig.batch, 1) == 18.0f);
}

TEST_CASE("a view styled with a shadow only gets a view style") {
  Rig rig;
  rig.bind(obj({{"type", V("view")}, {"style", obj({{"shadowOpacity", V(0.3)}, {"shadowRadius", V(6)}})}}));
  auto op = firstOp(rig.batch, 4, 0);
  CHECK(op.floats[7] == doctest::Approx(0.3));
  CHECK(op.floats[8] == 6.0f);
}

namespace {

flume::Value keyed(const char* key, const char* text) {
  return obj({{"type", V("text")}, {"key", V(key)}, {"text", V(text)}, {"style", obj({{"fontSize", V(16)}})}});
}

flume::Value column(std::vector<flume::Value> children) {
  return flume::Value(flume::Value::Object{
      {"type", V("view")}, {"children", flume::Value(flume::Value::Array(children.begin(), children.end()))}});
}

}  // namespace

TEST_CASE("keyed children reorder with move ops") {
  Rig rig;
  rig.bind(column({keyed("a", "A"), keyed("b", "B"), keyed("c", "C")}));
  rig.bind(column({keyed("c", "C"), keyed("a", "A"), keyed("b", "B")}));
  auto ops = opsOf(rig.batch);
  CHECK(std::count(ops.begin(), ops.end(), 1) == 0);
  CHECK(std::count(ops.begin(), ops.end(), 2) == 0);
  CHECK(std::count(ops.begin(), ops.end(), 9) == 1);
  auto move = firstOp(rig.batch, 9, 3);
  CHECK(move.ints[0] == 0);
  CHECK(frameOf(rig.batch, 3) == Frame{0, 0, 360, 20});
  CHECK(frameOf(rig.batch, 1) == Frame{0, 20, 360, 20});
}

TEST_CASE("a keyed child that leaves is removed and a new key mounts at its index") {
  Rig rig;
  rig.bind(column({keyed("a", "A"), keyed("b", "B"), keyed("c", "C")}));
  rig.bind(column({keyed("a", "A"), keyed("x", "X"), keyed("c", "C")}));
  auto ops = opsOf(rig.batch);
  CHECK(firstOp(rig.batch, 2, 2).id == 2);
  CHECK(firstOp(rig.batch, 1, 4).ints[2] == 1);
  CHECK(std::count(ops.begin(), ops.end(), 9) == 0);
}

// Yoga before React Native 0.87 does not mark a node dirty when one of its children is freed.
TEST_CASE("a cell gets shorter when it only loses its last child") {
  Rig rig;
  rig.bind(column({keyed("a", "A"), keyed("b", "B")}));
  CHECK(rig.batch.rootHeight == 40);
  rig.bind(column({keyed("a", "A")}));
  CHECK(rig.batch.rootHeight == 20);
}

TEST_CASE("a keyed child whose type changes remounts") {
  Rig rig;
  rig.bind(column({keyed("a", "A")}));
  rig.bind(column({obj({{"type", V("view")}, {"key", V("a")}, {"style", obj({{"height", V(10)}})}})}));
  auto ops = opsOf(rig.batch);
  CHECK(std::count(ops.begin(), ops.end(), 2) == 1);
  CHECK(std::count(ops.begin(), ops.end(), 1) == 1);
}

TEST_CASE("a text scales with the font by default") {
  Rig rig;
  rig.bind(obj({{"type", V("text")}, {"text", V("a")}}));
  CHECK(textOp(rig.batch, 1).ints[8] == 1);
}

TEST_CASE("a text op carries the leading padding and border insets") {
  Rig rig;
  flume::Value text = obj({{"type", V("text")},
                           {"text", V("hello")},
                           {"style", obj({{"paddingHorizontal", V(12)}, {"paddingTop", V(4)}, {"borderWidth", V(1)}})}});
  rig.bind(obj({{"type", V("view")}, {"children", flume::Value(flume::Value::Array{text})}}));
  auto ops = decode(rig.batch);
  auto op = std::find_if(ops.begin(), ops.end(), [](const DecodedOp& o) { return o.op == 5; });
  REQUIRE(op != ops.end());
  CHECK(op->floats[1] == 334.0f);
  CHECK(op->floats[4] == 13.0f);
  CHECK(op->floats[5] == 5.0f);
}

TEST_CASE("a holder rebound from a pressable root to a plain root sends no role for the root") {
  auto root = [](const char* type, const char* text) {
    return obj({{"type", V(type)}, {"id", V("row")}, {"children", arr({textNode(text, 14, "#111")})}});
  };
  Rig rig;
  rig.bind(root("pressable", "Open"));
  CHECK(rig.batch.strings[firstOp(rig.batch, 8, 0).ints[2]] == "button");
  rig.bind(root("view", "Borders"));
  CHECK(firstOp(rig.batch, 8, 0).ints[2] == -1);
  rig.bind(root("pressable", "Same"));
  rig.bind(root("view", "Same"));
  CHECK(firstOp(rig.batch, 8, 0).ints[2] == -1);
}

TEST_CASE("a holder rebound from a painted pressable root to a plain root clears the root's paint") {
  Rig rig;
  rig.bind(obj({{"type", V("pressable")},
                {"id", V("row")},
                {"style", obj({{"backgroundColor", V("#fff")}, {"borderRadius", V(12)}, {"elevation", V(4)}})},
                {"children", arr({textNode("Open", 14, "#111")})}}));
  rig.bind(obj({{"type", V("view")}, {"children", arr({textNode("Borders", 14, "#111")})}}));
  auto op = firstOp(rig.batch, 4, 0);
  CHECK(op.ints[0] == 0);
  CHECK(op.floats[1] == 0.0f);
  CHECK(op.floats[6] == 0.0f);
}

namespace {

flume::Value nativeNode(const char* name, flume::Value props, const char* key = nullptr) {
  flume::Value::Object node{{"type", V("native")},
                            {"name", V(name)},
                            {"props", std::move(props)},
                            {"style", obj({{"width", V(40)}, {"height", V(40)}})}};
  if (key != nullptr) node.emplace_back("key", V(key));
  return flume::Value(std::move(node));
}

flume::Value rowOf(std::initializer_list<flume::Value> children) {
  return obj({{"type", V("view")}, {"children", arr(children)}});
}

// The name and the props of the Native op of that view.
std::pair<std::string, flume::Value> nativeOp(const flume::OpBatch& batch, int id) {
  const auto op = firstOp(batch, 11, id);
  if (op.ints[0] < 0) return {};
  return {batch.strings[op.ints[0]], batch.values[op.ints[1]]};
}

}  // namespace

TEST_CASE("a native view mounts with its name and every prop") {
  Rig rig;
  rig.bind(rowOf({nativeNode("Lottie", obj({{"loop", V(true)}, {"speed", V(2)}}))}));
  CHECK(firstOp(rig.batch, 1, 1).ints[0] == static_cast<int>(flume::ViewKind::Native));
  CHECK(nativeOp(rig.batch, 1) == std::pair<std::string, flume::Value>("Lottie", obj({{"loop", V(true)}, {"speed", V(2)}})));
  CHECK(frameOf(rig.batch, 1) == Frame{0, 0, 40, 40});
}

TEST_CASE("a native view without props still gets its name") {
  Rig rig;
  rig.bind(rowOf({nativeNode("Lottie", obj({}))}));
  CHECK(nativeOp(rig.batch, 1).first == "Lottie");
}

TEST_CASE("a rebind sends a native view only the props that changed, and null for one that is gone") {
  Rig rig;
  rig.bind(rowOf({nativeNode("Lottie", obj({{"loop", V(true)}, {"speed", V(2)}, {"color", V("red")}}))}));
  rig.bind(rowOf({nativeNode("Lottie", obj({{"loop", V(true)}, {"speed", V(3)}, {"name", V("heart")}}))}));
  CHECK(opsOf(rig.batch) == std::vector<int>{11});
  CHECK(nativeOp(rig.batch, 1).second == obj({{"speed", V(3)}, {"name", V("heart")}, {"color", flume::Value()}}));
  rig.bind(rowOf({nativeNode("Lottie", obj({{"loop", V(true)}, {"speed", V(3)}, {"name", V("heart")}}))}));
  CHECK(opsOf(rig.batch).empty());
}

TEST_CASE("equal native props in another order send nothing") {
  Rig rig;
  rig.bind(rowOf({nativeNode("Lottie", obj({{"a", V(1)}, {"b", arr({V(1), obj({{"c", V(2)}})})}}))}));
  rig.bind(rowOf({nativeNode("Lottie", obj({{"b", arr({V(1), obj({{"c", V(2)}})})}, {"a", V(1)}}))}));
  CHECK(opsOf(rig.batch).empty());
}

TEST_CASE("another native view at the same place is a new view, with or without a key") {
  for (const char* key : {static_cast<const char*>(nullptr), "k"}) {
    Rig rig;
    rig.bind(rowOf({nativeNode("Lottie", obj({{"loop", V(true)}}), key)}));
    rig.bind(rowOf({nativeNode("Switch", obj({{"value", V(true)}}), key)}));
    CHECK(firstOp(rig.batch, 2, 1).id == 1);
    CHECK(nativeOp(rig.batch, 2) == std::pair<std::string, flume::Value>("Switch", obj({{"value", V(true)}})));
  }
}

namespace {

flume::Value partNode(double part, flume::Value standIn = arr({})) {
  return obj({{"type", V("react")}, {"part", V(part)}, {"style", obj({{"width", V(44)}, {"height", V(30)}})}, {"children", std::move(standIn)}});
}

int partOp(const flume::OpBatch& batch, int id) { return firstOp(batch, 12, id).ints[0]; }

}  // namespace

TEST_CASE("a react part mounts with its number and its place, and a rebind sends nothing") {
  Rig rig;
  rig.bind(rowOf({partNode(3)}));
  CHECK(firstOp(rig.batch, 1, 1).ints[0] == static_cast<int>(flume::ViewKind::React));
  CHECK(partOp(rig.batch, 1) == 3);
  CHECK(frameOf(rig.batch, 1) == Frame{0, 0, 44, 30});
  rig.bind(rowOf({partNode(3)}));
  CHECK(opsOf(rig.batch).empty());
}

TEST_CASE("another part at the same place is a new view") {
  Rig rig;
  rig.bind(rowOf({partNode(3)}));
  rig.bind(rowOf({partNode(4)}));
  CHECK(partOp(rig.batch, 2) == 4);
}

TEST_CASE("what stands in for a part is laid out inside its place and left out of the row's label") {
  Rig rig;
  auto text = obj({{"type", V("text")}, {"text", V("...")}});
  auto row = obj({{"type", V("pressable")}, {"id", V("row")}, {"children", arr({obj({{"type", V("text")}, {"text", V("Title")}}), partNode(3, arr({text}))})}});
  rig.bind(row);
  bool reads = false;
  for (const auto& s : rig.batch.strings) reads = reads || s == "Title ...";
  CHECK_FALSE(reads);
  CHECK(firstOp(rig.batch, 1, 3).ints[1] == 2);
}

TEST_CASE("a row's joined label goes while it holds a part, since only the platform knows what React drew") {
  auto rootLabel = [](const flume::OpBatch& batch) {
    std::string label = "not sent";
    for (const auto& op : decode(batch)) {
      if (op.op == 8 && op.id == 0) label = op.ints[0] < 0 ? "" : batch.strings[op.ints[0]];
    }
    return label;
  };
  Rig rig;
  const auto title = obj({{"type", V("text")}, {"text", V("Title")}});
  rig.bind(rowOf({title}));
  CHECK(rootLabel(rig.batch) == "Title");
  rig.bind(rowOf({title, partNode(3)}));
  CHECK(rootLabel(rig.batch) == "");
  rig.bind(rowOf({title}));
  CHECK(rootLabel(rig.batch) == "Title");
}

TEST_CASE("a row that is no element of its own leaves the words to its texts") {
  const auto row = [](bool silent) {
    flume::Value::Object props{{"type", V("view")},
                               {"children", arr({obj({{"type", V("text")}, {"text", V("Title")}, {"accessible", V(true)}})})}};
    if (silent) props.emplace_back("accessible", V(false));
    return flume::Value(std::move(props));
  };
  const auto said = [](const flume::OpBatch& batch, int id) {
    std::string label = "not sent";
    for (const auto& op : decode(batch)) {
      if (op.op == 8 && op.id == id) label = (op.ints[0] < 0 ? "" : batch.strings[op.ints[0]]) + " " + std::to_string(op.ints[5]);
    }
    return label;
  };
  Rig rig;
  rig.bind(row(true));
  CHECK(said(rig.batch, 0) == " 0");
  CHECK(said(rig.batch, 1) == " 1");
  rig.bind(row(false));
  CHECK(said(rig.batch, 0) == "Title -1");
  rig.bind(row(true));
  CHECK(said(rig.batch, 0) == " 0");
}

TEST_CASE("a row that is a pressable gives its id to the row's view, and another kind of row takes it back") {
  const auto pressOf = [](const flume::OpBatch& batch) {
    std::string id = "not sent";
    for (const auto& op : decode(batch)) {
      if (op.op == 7 && op.id == 0) id = batch.strings[op.ints[0]];
    }
    return id;
  };
  Rig rig;
  rig.bind(obj({{"type", V("pressable")}, {"id", V("open")}}));
  CHECK(pressOf(rig.batch) == "open");
  rig.bind(obj({{"type", V("view")}}));
  CHECK(pressOf(rig.batch) == "");
  rig.bind(obj({{"type", V("view")}, {"testID", V("a")}}));
  CHECK(pressOf(rig.batch) == "not sent");
}
