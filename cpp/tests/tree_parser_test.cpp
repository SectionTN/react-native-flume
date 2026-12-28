#include <cmath>
#include <sstream>
#include <utility>

#include "doctest.h"

#include "core/TextMeasurer.h"
#include "core/TextRuns.h"
#include "core/TreeParser.h"
#include "values.h"

TEST_CASE("parses the chat cell") {
  auto r = flume::parseTree(chatCell());
  REQUIRE(r.root);
  CHECK(r.error.empty());
  CHECK(r.root->type == flume::NodeType::View);
  CHECK(r.root->style.flexDirection == YGFlexDirectionRow);
  REQUIRE(r.root->children.size() == 2);
  CHECK(r.root->children[0]->type == flume::NodeType::Image);
  CHECK(r.root->children[0]->imageUri == "https://x/a.png");
  CHECK(r.root->children[0]->style.borderRadii[0] == 20.0f);
  auto& column = *r.root->children[1];
  CHECK(column.style.flex == 1.0f);
  REQUIRE(column.children.size() == 2);
  CHECK(column.children[0]->type == flume::NodeType::Text);
  CHECK(column.children[0]->text == "hello");
  CHECK(column.children[0]->style.fontSize == 16.0f);
  CHECK(column.children[1]->style.color == 0xFF666666u);
}

TEST_CASE("pressable parses as a pressable and object sources read uri") {
  auto r = flume::parseTree(obj({{"type", V("pressable")},
                                 {"id", V("like")},
                                 {"children", arr({obj({{"type", V("image")}, {"source", obj({{"uri", V("u")}})}})})}}));
  REQUIRE(r.root);
  CHECK(r.root->type == flume::NodeType::Pressable);
  REQUIRE(r.root->children.size() == 1);
  CHECK(r.root->children[0]->imageUri == "u");
}

TEST_CASE("text options") {
  auto r = flume::parseTree(obj({{"type", V("text")}, {"text", V("a")}, {"allowFontScaling", V(false)}, {"key", V("k")}}));
  REQUIRE(r.root);
  CHECK(r.root->children[0]->fontScaling == 0);
  CHECK(r.root->children[0]->key == "k");
  CHECK(flume::parseTree(obj({{"type", V("text")}})).root->children[0]->fontScaling == 1);
}

TEST_CASE("the largest font size multiplier of a text goes to its pieces, which can have their own") {
  const auto textWith = [](flume::Value::Object more, const char* words) {
    more.emplace_back("type", V("text"));
    more.emplace_back("text", V(words));
    return more;
  };
  const auto scalingOf = [&](flume::Value::Object more) {
    return flume::parseTree(flume::Value(textWith(std::move(more), "a"))).root->children[0]->fontScaling;
  };
  CHECK(scalingOf({{"maxFontSizeMultiplier", V(1.5)}}) == 1500);
  CHECK(scalingOf({{"maxFontSizeMultiplier", V(1)}}) == 1000);
  // No limit, as in React Native.
  CHECK(scalingOf({{"maxFontSizeMultiplier", V(0)}}) == 1);
  CHECK(scalingOf({{"maxFontSizeMultiplier", V(1.5)}, {"allowFontScaling", V(false)}}) == 0);
  CHECK(flume::fontScaleOf(1500, 2) == 1.5f);
  CHECK(flume::fontScaleOf(1500, 1.2f) == 1.2f);
  CHECK(flume::fontScaleOf(1, 2) == 2);
  CHECK(flume::fontScaleOf(0, 2) == 1);

  const auto piece = [&](flume::Value::Object more) {
    more.emplace_back("style", obj({{"fontSize", V(20)}}));
    return flume::Value(textWith(std::move(more), "b"));
  };
  const auto r = flume::parseTree(obj({{"type", V("text")}, {"maxFontSizeMultiplier", V(2)},
                                       {"text", arr({piece({}), piece({{"maxFontSizeMultiplier", V(0)}}), piece({{"maxFontSizeMultiplier", V(1.25)}})})}}));
  std::vector<std::string> scalings;
  std::istringstream runs(r.root->children[0]->runs);
  for (std::string run; std::getline(runs, run, flume::kRunEnd);) {
    std::istringstream fields(run);
    std::string field;
    for (int at = 0; at <= 10; at++) std::getline(fields, field, flume::kFieldEnd);
    scalings.push_back(field);
  }
  CHECK(scalings == std::vector<std::string>{"2000", "1", "1250"});
}

TEST_CASE("errors") {
  CHECK(flume::parseTree(V(3)).error == "cell is not an element");
  CHECK(flume::parseTree(V(3)).root == nullptr);
  CHECK(flume::parseTree(obj({{"type", V("svg")}})).error == "unknown element type: svg");
  CHECK(flume::parseTree(obj({{"type", V("view")}, {"children", arr({V("x")})}})).error == "child 0 is not an element");
  CHECK(flume::parseTree(obj({{"type", V("view")}, {"style", obj({{"foo", V(1)}})}})).root != nullptr);
  CHECK(flume::parseTree(obj({{"type", V("view")}, {"children", arr({obj({{"type", V("nope")}})})}})).error ==
        "unknown element type: nope");
}

TEST_CASE("a child that a condition left out is skipped") {
  const auto r = flume::parseTree(obj(
      {{"type", V("view")}, {"children", arr({V(false), obj({{"type", V("text")}, {"text", V("a")}}), flume::Value(), V(true)})}}));
  REQUIRE(r.root);
  REQUIRE(r.root->children.size() == 1);
  CHECK(r.root->children[0]->text == "a");
}

TEST_CASE("text and image elements drop their children") {
  auto text = flume::parseTree(
      obj({{"type", V("text")}, {"text", V("a")}, {"children", arr({obj({{"type", V("view")}})})}}));
  REQUIRE(text.root);
  CHECK(text.root->children[0]->children.empty());
  auto image = flume::parseTree(
      obj({{"type", V("image")}, {"source", V("u")}, {"children", arr({obj({{"type", V("view")}})})}}));
  REQUIRE(image.root);
  CHECK(image.root->children[0]->children.empty());
}

TEST_CASE("pressable keeps its id and pressed opacity") {
  auto r = flume::parseTree(obj({{"type", V("pressable")}, {"id", V("like")}, {"children", arr({obj({{"type", V("text")}, {"text", V("Like")}})})}}));
  REQUIRE(r.root);
  CHECK(r.root->type == flume::NodeType::Pressable);
  CHECK(r.root->pressId == "like");
  CHECK(r.root->pressedOpacity == 0.7f);
  CHECK(r.root->children.size() == 1);
  CHECK(flume::parseTree(obj({{"type", V("pressable")}, {"id", V("x")}, {"pressedOpacity", V(0.4)}})).root->pressedOpacity == 0.4f);
}

TEST_CASE("image reads resize mode, tint and headers") {
  auto r = flume::parseTree(obj({{"type", V("image")},
                                 {"source", obj({{"uri", V("u")}, {"headers", obj({{"Authorization", V("Bearer t")}})}})},
                                 {"resizeMode", V("contain")},
                                 {"tintColor", V("#f00")}}));
  REQUIRE(r.root);
  CHECK(r.root->children[0]->resizeMode == flume::ResizeMode::Contain);
  CHECK(r.root->children[0]->tintColor == 0xFFFF0000u);
  CHECK(r.root->children[0]->imageHeaders == std::vector<std::pair<std::string, std::string>>{{"Authorization", "Bearer t"}});
}

TEST_CASE("a text or an image that is the whole row sits in a box, which can draw neither") {
  for (const char* type : {"text", "image"}) {
    CAPTURE(type);
    auto r = flume::parseTree(obj({{"type", V(type)}, {"text", V("a")}, {"source", V("https://x/a.png")}, {"style", obj({{"margin", V(8)}})}}));
    REQUIRE(r.root);
    CHECK(r.root->type == flume::NodeType::View);
    REQUIRE(r.root->children.size() == 1);
    CHECK(r.root->children[0]->type == (std::string(type) == "text" ? flume::NodeType::Text : flume::NodeType::Image));
  }
  CHECK(flume::parseTree(obj({{"type", V("pressable")}, {"id", V("a")}})).root->type == flume::NodeType::Pressable);
}

TEST_CASE("accessibility and test ids") {
  auto r = flume::parseTree(obj({{"type", V("view")}, {"testID", V("row-1")}, {"accessibilityLabel", V("Row one")}, {"accessible", V(false)}}));
  REQUIRE(r.root);
  CHECK(r.root->access.testID == "row-1");
  CHECK(r.root->accessibilityLabel == "Row one");
  CHECK(r.root->access.accessible == false);
}

// The fields of each run.
std::vector<std::vector<std::string>> runsOf(const std::string& runs) {
  std::vector<std::vector<std::string>> out;
  std::vector<std::string> run;
  std::string field;
  for (char c : runs) {
    if (c == '\x1f') run.push_back(std::exchange(field, {}));
    else if (c == '\x1e') out.push_back(std::exchange(run, {}));
    else field += c;
  }
  return out;
}

TEST_CASE("a text of pieces is one text, and the pieces that look different are its runs") {
  auto piece = [](const flume::Value& text, const flume::Value& style) { return obj({{"type", V("text")}, {"text", text}, {"style", style}}); };
  auto r = flume::parseTree(obj({{"type", V("text")},
                                 {"style", obj({{"fontSize", V(16)}, {"color", V("#112233")}, {"backgroundColor", V("#eeeeee")}})},
                                 {"text", arr({V("Olé 🎉 "), piece(arr({V("Ada"), piece(V("!"), obj({{"color", V("#ff0000")}, {"backgroundColor", V("#00ff00")}}))}), obj({{"fontWeight", V("700")}})), V(" liked"),
                                               piece(V(" it"), obj({{"fontSize", V(16)}}))})}}));
  REQUIRE(r.root);
  const flume::Node& text = *r.root->children[0];
  CHECK(text.text == "Olé 🎉 Ada! liked it");
  const auto runs = runsOf(text.runs);
  // The emoji is two units long, and a piece that looks like the text around it is no run.
  REQUIRE(runs.size() == 2);
  CHECK(runs[0] == std::vector<std::string>{"7", "10", "16", "700", "0", "0", "0", std::to_string(0xFF112233u), "0", "0", "1", ""});
  CHECK(runs[1] == std::vector<std::string>{"10", "11", "16", "700", "0", "0", "0", std::to_string(0xFFFF0000u), std::to_string(0xFF00FF00u), "0", "1", ""});
  CHECK(flume::parseTree(obj({{"type", V("text")}, {"text", arr({V("a"), V("b")})}})).root->children[0]->runs.empty());
}

// The one run of a text whose only piece with a look of its own is this one.
std::vector<std::string> runOf(const flume::Value& style, const flume::Value& outer = obj({})) {
  auto r = flume::parseTree(obj({{"type", V("text")}, {"style", outer}, {"text", arr({V("a"), obj({{"type", V("text")}, {"text", V("b")}, {"style", style}})})}}));
  const auto runs = runsOf(r.root->children[0]->runs);
  return runs.empty() ? std::vector<std::string>{} : runs[0];
}

TEST_CASE("a piece has its own opacity, line height and font scaling") {
  const auto faded = runOf(obj({{"opacity", V(0.5)}, {"color", V("#ff0000")}, {"backgroundColor", V("#00ff00")}}), obj({{"opacity", V(0.2)}}));
  CHECK(faded[7] == std::to_string(0x80FF0000u));
  CHECK(faded[8] == std::to_string(0x8000FF00u));
  CHECK(runOf(obj({{"lineHeight", V(30)}}))[9] == "30");
  auto r = flume::parseTree(obj({{"type", V("text")}, {"text", arr({V("a"), obj({{"type", V("text")}, {"text", V("b")}, {"allowFontScaling", V(false)}})})}}));
  CHECK(runsOf(r.root->children[0]->runs)[0][10] == "0");
}

TEST_CASE("a size that is not a number leaves a piece as the text around it") {
  const double nan = std::nan("");
  CHECK(runOf(obj({{"fontSize", V(nan)}, {"letterSpacing", V(nan)}}), obj({{"fontSize", V(20)}})).empty());
  CHECK(runOf(obj({{"fontWeight", V("700")}}), obj({{"fontSize", V(nan)}, {"letterSpacing", V(nan)}}))[2] == "14");
}

TEST_CASE("a piece keeps every digit of the size around it") {
  CHECK(std::stof(runOf(obj({{"fontWeight", V("700")}}), obj({{"fontSize", V(32.0 / 3)}}))[2]) == static_cast<float>(32.0 / 3));
}

TEST_CASE("a font name with a separator in it stays in its field") {
  const auto run = runOf(obj({{"fontFamily", flume::Value(std::string("In\x1f\x1e\0ter", 8))}}));
  REQUIRE(run.size() == 12);
  CHECK(run[11] == "Inter");
}

TEST_CASE("words next to each other with one look are one run") {
  auto name = obj({{"type", V("text")}, {"style", obj({{"fontWeight", V("700")}})}, {"text", arr({V("Grace"), V(" "), V("Hopper")})}});
  auto r = flume::parseTree(obj({{"type", V("text")}, {"text", arr({name, V(" liked it")})}}));
  const auto runs = runsOf(r.root->children[0]->runs);
  REQUIRE(runs.size() == 1);
  CHECK(runs[0][1] == "12");
}

TEST_CASE("a text says so when a piece is not a text") {
  auto image = obj({{"type", V("image")}, {"source", V("https://x.y/z.png")}});
  CHECK(flume::parseTree(obj({{"type", V("text")}, {"text", arr({V("a"), image})}})).error == "a text can only hold words and other texts");
}

TEST_CASE("a style that is not a finite number counts as not set") {
  const double nan = std::nan("");
  const auto style = flume::Style::fromValue(obj({{"fontSize", V(nan)}, {"letterSpacing", V(nan)}, {"lineHeight", V(HUGE_VAL)}, {"opacity", V(nan)}, {"fontWeight", V(nan)}}));
  CHECK(style.fontSize == 14);
  CHECK_FALSE(style.letterSpacing.has_value());
  CHECK_FALSE(style.lineHeight.has_value());
  CHECK_FALSE(style.opacity.has_value());
  CHECK(style.fontWeight == flume::Style{}.fontWeight);
}

TEST_CASE("a text leaves out its NUL characters") {
  auto r = flume::parseTree(obj({{"type", V("text")}, {"text", flume::Value(std::string("a\0b", 3))}}));
  CHECK(r.root->children[0]->text == "ab");
}

TEST_CASE("an image of the app comes by its number, with its size where the style has none") {
  flume::AppImages images;
  images.add(3, {"file:///app/star@2x.png", 24, 20});
  auto image = [&](const flume::Value& source, const flume::Value& style) {
    auto r = flume::parseTree(obj({{"type", V("view")}, {"children", arr({obj({{"type", V("image")}, {"source", source}, {"style", style}})})}}), nullptr, &images);
    REQUIRE(r.root);
    return std::pair(std::move(r.root->children[0]), r.warnings);
  };
  using Unit = flume::Dimension::Unit;
  auto [own, none] = image(V(3), obj({}));
  CHECK(own->imageUri == "file:///app/star@2x.png");
  CHECK(own->style.width == flume::Dimension{Unit::Point, 24});
  CHECK(own->style.height == flume::Dimension{Unit::Point, 20});
  CHECK(none.empty());
  auto [styled, _] = image(V(3), obj({{"width", V("50%")}}));
  CHECK(styled->style.width == flume::Dimension{Unit::Percent, 50});
  CHECK(styled->style.height == flume::Dimension{Unit::Point, 20});
  auto [sized, __] = image(obj({{"uri", V("https://x.y/z.png")}, {"width", V(8)}, {"height", V(9)}}), obj({{"height", V(5)}}));
  CHECK(sized->style.width == flume::Dimension{Unit::Point, 8});
  CHECK(sized->style.height == flume::Dimension{Unit::Point, 5});
  auto [unknown, warnings] = image(V(4), obj({}));
  CHECK(unknown->imageUri.empty());
  CHECK(warnings == std::vector<std::string>{"cell.image got 4, which is not an image of the app"});
}

TEST_CASE("a root with a transform sits in the cell's own box") {
  auto step = obj({{"rotate", V("45deg")}});
  auto r = flume::parseTree(obj({{"type", V("pressable")}, {"style", obj({{"transform", arr({step})}})}}));
  REQUIRE(r.root->children.size() == 1);
  CHECK_FALSE(r.root->style.transform.has_value());
  CHECK(r.root->children[0]->type == flume::NodeType::Pressable);
}

TEST_CASE("hitSlop is one number, or one for some sides") {
  auto slop = [](const flume::Value& value) {
    return flume::parseTree(obj({{"type", V("pressable")}, {"id", V("a")}, {"hitSlop", value}})).root->hitSlop;
  };
  CHECK(slop(V(8)) == std::array<float, 4>{8, 8, 8, 8});
  CHECK(slop(obj({{"left", V(4)}, {"top", V(1)}})) == std::array<float, 4>{1, 0, 0, 4});
}

TEST_CASE("a pressable and a link take the press props of React Native, with its defaults") {
  const flume::PressRules slow{.retention = {5, 5, 5, 5}, .delayIn = 50, .delayOut = 0, .delayLong = 0, .least = 130};
  flume::Value button = obj({{"type", V("pressable")}, {"id", V("a")}, {"delayPressIn", V(50)}, {"delayLongPress", V(-5)},
                             {"pressRetentionOffset", V(5)}});
  CHECK(flume::parseTree(button).root->rules == slow);
  CHECK(flume::parseTree(obj({{"type", V("pressable")}, {"id", V("a")}, {"delayPressIn", V("x")}})).root->rules == flume::PressRules{});
  auto link = obj({{"type", V("text")}, {"text", V("b")}, {"id", V("b")}, {"minPressDuration", V(0)}, {"pressRetentionOffset", obj({{"left", V(3)}})}});
  auto row = flume::parseTree(obj({{"type", V("view")}, {"children", arr({obj({{"type", V("text")}, {"text", arr({link})}})})}}));
  REQUIRE(row.root->children[0]->links.size() == 1);
  CHECK(row.root->children[0]->links[0].rules == flume::PressRules{.retention = {20, 20, 30, 3}, .least = 0});
}

TEST_CASE("a ripple is Pressable's, and none without a color, a radius or borderless") {
  auto of = [](const flume::Value& ripple) {
    return flume::parseTree(obj({{"type", V("pressable")}, {"id", V("a")}, {"android_ripple", ripple}})).root->ripple;
  };
  CHECK(!flume::parseTree(obj({{"type", V("pressable")}, {"id", V("a")}})).root->ripple.shown);
  CHECK(!of(obj({{"foreground", V(true)}})).shown);
  CHECK(of(obj({{"color", V("#ff0000")}})) == flume::Ripple{.shown = true, .alone = true, .color = 0xffff0000u});
  CHECK(of(obj({{"borderless", V(true)}, {"radius", V(20)}, {"foreground", V(true)}})) ==
        flume::Ripple{.shown = true, .borderless = true, .foreground = true, .alone = true, .radius = 20});
  CHECK(of(obj({{"color", V("#ff0000")}, {"alpha", V(0.5)}})).color == 0x80ff0000u);
  const flume::Value dimmed = obj({{"type", V("pressable")},
                                   {"id", V("a")},
                                   {"pressedOpacity", V(0.5)},
                                   {"android_ripple", obj({{"radius", V(20)}})}});
  CHECK(!flume::parseTree(dimmed).root->ripple.alone);
}

TEST_CASE("a role, a hint and a state") {
  auto r = flume::parseTree(obj({{"type", V("view")},
                                 {"accessibilityRole", V("checkbox")},
                                 {"accessibilityHint", V("Marks it as done")},
                                 {"accessibilityState", obj({{"disabled", V(false)}, {"selected", V(true)}, {"checked", V("mixed")}})}}));
  REQUIRE(r.root);
  CHECK(r.root->access.role == "checkbox");
  CHECK(r.root->access.hint == "Marks it as done");
  CHECK(r.root->access.state == (1 | 2 << 2 | 3 << 4));
}

TEST_CASE("a native element keeps its name and props, apart from its style") {
  const auto r = flume::parseTree(obj({{"type", V("view")},
                                       {"children", arr({obj({{"type", V("native")},
                                                              {"name", V("LottieAnimationView")},
                                                              {"props", obj({{"width", V(3)}, {"loop", V(true)}})},
                                                              {"style", obj({{"width", V(40)}})}})})}}));
  REQUIRE(r.root);
  REQUIRE(r.root->children.size() == 1);
  const auto& native = *r.root->children[0];
  CHECK(native.type == flume::NodeType::Native);
  CHECK(native.nativeName == "LottieAnimationView");
  CHECK(native.nativeProps == obj({{"width", V(3)}, {"loop", V(true)}}));
  CHECK(native.style.width.pointsOr(0) == 40.0f);
}

TEST_CASE("a native prop set to null counts as not set") {
  const auto r = flume::parseTree(
      obj({{"type", V("view")},
           {"children", arr({obj({{"type", V("native")}, {"name", V("A")}, {"props", obj({{"a", flume::Value()}, {"b", V(1)}})}})})}}));
  REQUIRE(r.root);
  CHECK(r.root->children[0]->nativeProps == obj({{"b", V(1)}}));
}

TEST_CASE("a native element needs a name, and its props an object") {
  CHECK(flume::parseTree(obj({{"type", V("native")}})).error == "native element without a view name");
  CHECK(flume::parseTree(obj({{"type", V("native")}, {"name", V("")}})).error == "native element without a view name");
  CHECK(flume::parseTree(obj({{"type", V("native")}, {"name", V("A")}, {"props", V("x")}})).error ==
        "the props of the native view A are not an object");
}

TEST_CASE("a row that is a native element gets a view around it") {
  const auto r = flume::parseTree(obj({{"type", V("native")}, {"name", V("A")}, {"style", obj({{"height", V(60)}})}}));
  REQUIRE(r.root);
  CHECK(r.root->type == flume::NodeType::View);
  REQUIRE(r.root->children.size() == 1);
  CHECK(r.root->children[0]->nativeName == "A");
  CHECK(r.root->children[0]->style.height.pointsOr(0) == 60.0f);
}

TEST_CASE("a native element drops its children") {
  const auto r = flume::parseTree(
      obj({{"type", V("native")}, {"name", V("A")}, {"children", arr({obj({{"type", V("text")}, {"text", V("a")}})})}}));
  REQUIRE(r.root);
  CHECK(r.root->children[0]->children.empty());
}

TEST_CASE("a react element keeps its part, its style and what stands in for it") {
  const auto r = flume::parseTree(obj({{"type", V("view")},
                                       {"children", arr({obj({{"type", V("react")},
                                                              {"part", V(3.0)},
                                                              {"style", obj({{"width", V(44)}})},
                                                              {"children", arr({obj({{"type", V("view")}})})}})})}}));
  REQUIRE(r.root != nullptr);
  const auto& part = *r.root->children[0];
  CHECK(part.type == flume::NodeType::React);
  CHECK(part.part == 3);
  CHECK(part.style.width.pointsOr(0) == 44.0f);
  CHECK(part.children.size() == 1);
}

TEST_CASE("a react element needs a part, and a row that is one gets a view around it") {
  CHECK(flume::parseTree(obj({{"type", V("react")}})).error == "react element without what cellPart returned");
  const auto r = flume::parseTree(obj({{"type", V("react")}, {"part", V(3.0)}}));
  REQUIRE(r.root != nullptr);
  CHECK(r.root->type == flume::NodeType::View);
  CHECK(r.root->children[0]->part == 3);
}
