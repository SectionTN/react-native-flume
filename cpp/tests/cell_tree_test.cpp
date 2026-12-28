#include "doctest.h"

#include <algorithm>
#include <cstdio>
#include <memory>

#include "adapter/CellTree.h"
#include "values.h"

using namespace flume;

namespace {

struct FakeView {
  std::string name;
};

std::string number(float value) {
  char buffer[32];
  std::snprintf(buffer, sizeof(buffer), "%g", value);
  return buffer;
}

// Names the root `root` and created views v1, v2, ... and logs every call it gets.
class FakeViews : public CellViews {
 public:
  std::vector<std::string> log;
  ViewStyleSpec lastStyle{};
  TextSpec lastText{};
  float insetLeft = 0, insetTop = 0, insetRight = 0;
  ImageSpec lastImage{};
  Value lastProps;
  bool lastTakesLong = true;
  std::pair<std::string, std::vector<float>> lastLines;
  std::vector<TextLink> lastLinks;
  std::pair<std::string, std::array<float, 4>> lastLayout;

  ViewHandle root() override { return &root_; }
  ViewHandle create(ViewKind kind) override {
    views_.push_back(std::make_unique<FakeView>(FakeView{"v" + std::to_string(views_.size() + 1)}));
    log.push_back("create " + views_.back()->name + " kind " + std::to_string(static_cast<int>(kind)));
    return views_.back().get();
  }
  void add(ViewHandle parent, ViewHandle child, int index) override {
    log.push_back("add " + name(parent) + " " + name(child) + " @" + std::to_string(index));
  }
  void remove(ViewHandle parent, ViewHandle child) override { log.push_back("remove " + name(parent) + " " + name(child)); }
  void move(ViewHandle parent, ViewHandle child, int index) override {
    log.push_back("move " + name(parent) + " " + name(child) + " @" + std::to_string(index));
  }
  void removeAll() override { log.push_back("removeAll"); }
  void frame(ViewHandle view, float x, float y, float width, float height) override {
    log.push_back("frame " + name(view) + " " + number(x) + " " + number(y) + " " + number(width) + " " + number(height));
  }
  void viewStyle(ViewHandle view, const ViewStyleSpec& s) override {
    lastStyle = s;
    log.push_back("style " + name(view));
  }
  void text(ViewHandle view, const TextSpec& t, float left, float top, float right) override {
    lastText = t;
    insetRight = right;
    insetLeft = left;
    insetTop = top;
    log.push_back("text " + name(view));
  }
  void image(ViewHandle view, const ImageSpec& i) override {
    lastImage = i;
    log.push_back("image " + name(view));
  }
  void part(ViewHandle view, int part) override {
    log.push_back("part " + name(view) + " " + std::to_string(part));
  }
  void native(ViewHandle view, const std::string& viewName, const Value& props) override {
    lastProps = props;
    log.push_back("native " + name(view) + " " + viewName);
  }
  void imageInsets(ViewHandle view, float left, float top, float right, float bottom) override {
    log.push_back("insets " + name(view) + " " + number(left) + " " + number(top) + " " + number(right) + " " +
                  number(bottom));
  }
  flume::Matrix lastTransform = flume::kIdentity;
  void transform(ViewHandle, const flume::Matrix& matrix) override { lastTransform = matrix; }
  void clip(ViewHandle view, bool clips) override { log.push_back("clip " + name(view) + (clips ? " on" : " off")); }
  void sides(ViewHandle view, const SidesSpec& sides) override {
    log.push_back("sides " + name(view) + " " + number(sides.widths[0]) + " " + number(sides.widths[2]) + " " + std::to_string(sides.colors[2]) +
                  " " + number(sides.radii[3]));
  }
  void pressable(ViewHandle view, const std::string& pressId, float pressedOpacity, const std::array<float, 4>& slop,
                 bool takesLong) override {
    lastTakesLong = takesLong;
    std::string past;
    if (slop != std::array<float, 4>{}) past = " slop " + number(slop[0]) + " " + number(slop[1]) + " " + number(slop[2]) + " " + number(slop[3]);
    log.push_back("pressable " + name(view) + " " + pressId + " " + number(pressedOpacity) + past);
  }
  void textLinks(ViewHandle, const std::vector<TextLink>& links) override { lastLinks = links; }
  std::vector<std::pair<int, flume::PressRules>> rules;
  void pressRules(ViewHandle, int link, const flume::PressRules& given) override { rules.emplace_back(link, given); }
  void textLines(const std::string& linesId, const std::vector<float>& lines) override { lastLines = {linesId, lines}; }
  void layout(const std::string& layoutId, const std::array<float, 4>& frame) override {
    lastLayout = {layoutId, frame};
  }
  void accessibility(ViewHandle view, const std::optional<std::string>& label, const Access& access) override {
    log.push_back("access " + name(view) + " " + label.value_or("-") + " id=" + access.testID + " role=" + access.role +
                  " hint=" + access.hint + " state=" + std::to_string(access.state) + " " +
                  (access.accessible ? std::to_string(*access.accessible) : "-"));
  }

 private:
  static std::string name(ViewHandle view) { return static_cast<FakeView*>(view)->name; }
  FakeView root_{"root"};
  std::vector<std::unique_ptr<FakeView>> views_;
};

bool logged(const FakeViews& views, const std::string& prefix) {
  for (const auto& line : views.log) {
    if (line.rfind(prefix, 0) == 0) return true;
  }
  return false;
}

}  // namespace

TEST_CASE("a first bind clears the cell and builds the tree under the root") {
  OpBatch batch;
  batch.first = true;
  batch.create(1, ViewKind::View, 0, 0);
  batch.create(2, ViewKind::Text, 1, 0);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log ==
        std::vector<std::string>{"removeAll", "create v1 kind 0", "add root v1 @0", "create v2 kind 1", "add v1 v2 @0"});
}

TEST_CASE("frames reach their views and the root frame sizes the cell") {
  OpBatch batch;
  batch.first = true;
  batch.create(1, ViewKind::View, 0, 0);
  batch.frame(0, 0, 0, 320, 64);
  batch.frame(1, 8, 8, 48, 48);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log.back() == "frame v1 8 8 48 48");
  CHECK_FALSE(logged(views, "frame root"));
  CHECK(tree.rootWidth() == 320);
  CHECK(tree.rootHeight() == 64);
}

TEST_CASE("a removed view takes no later ops") {
  OpBatch batch;
  batch.first = true;
  batch.create(1, ViewKind::View, 0, 0);
  batch.remove(1);
  batch.viewStyle(1, Style{});
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log.back() == "remove root v1");
  CHECK_FALSE(logged(views, "style"));
}

TEST_CASE("a view style decodes every field") {
  Style s;
  s.backgroundColor = 0xFF112233u;
  s.borderColor = 0xFF445566u;
  s.shadowColor = 0xFF778899u;
  s.opacity = 0.5f;
  s.borderRadii = {1.f, 2.f, 3.f, 4.f};
  s.borderWidth = 2;
  s.elevation = 3;
  s.shadowOpacity = 0.25f;
  s.shadowRadius = 5;
  s.shadowOffset = std::pair<float, float>{1, -1};
  OpBatch batch;
  batch.create(1, ViewKind::View, 0, 0);
  batch.viewStyle(1, s);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastStyle.backgroundColor == 0xFF112233u);
  CHECK(views.lastStyle.borderColor == 0xFF445566u);
  CHECK(views.lastStyle.shadowColor == 0xFF778899u);
  CHECK(views.lastStyle.opacity == 0.5f);
  CHECK(views.lastStyle.radii == std::array<float, 4>{1, 2, 3, 4});
  CHECK(views.lastStyle.borderWidth == 2);
  CHECK(views.lastStyle.elevation == 3);
  CHECK(views.lastStyle.shadowOpacity == 0.25f);
  CHECK(views.lastStyle.shadowRadius == 5);
  CHECK(views.lastStyle.shadowOffsetX == 1);
  CHECK(views.lastStyle.shadowOffsetY == -1);
}

TEST_CASE("image insets decode and the op after them still applies") {
  OpBatch batch;
  batch.create(1, ViewKind::Image, 0, 0);
  batch.imageInsets(1, 7, 5, 4, 3);
  batch.pressable(1, "after", 0.5f);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log[2] == "insets v1 7 5 4 3");
  CHECK(views.log[3] == "pressable v1 after 0.5");
}

TEST_CASE("text and image ops decode their specs") {
  Style t;
  t.fontSize = 17;
  t.fontWeight = 600;
  t.numberOfLines = 2;
  t.fontFamily = "Menlo";
  t.italic = true;
  t.lineHeight = 22;
  t.letterSpacing = 0.5f;
  t.textAlign = TextAlign::Center;
  t.decoration = 1;
  t.color = 0xFF010203u;
  Style i;
  i.width = Dimension{Dimension::Unit::Point, 40};
  i.height = Dimension{Dimension::Unit::Point, 30};
  i.borderRadii = {6.f, 6.f, 0.f, 0.f};
  OpBatch batch;
  batch.create(1, ViewKind::Text, 0, 0);
  batch.text(1, "Hi", "runs", t, 200, false, 3, 4, 5);
  batch.create(2, ViewKind::Image, 0, 1);
  batch.image(2, "a.png", i, ResizeMode::Contain, 0xFF0000FFu, {{"A", "1"}, {"B", "2"}}, "7");
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastText.text == "Hi");
  CHECK(views.lastText.color == 0xFF010203u);
  CHECK(views.lastText.fontSize == 17);
  CHECK(views.lastText.fontWeight == 600);
  CHECK(views.lastText.numberOfLines == 2);
  CHECK(views.lastText.fontFamily == "Menlo");
  CHECK(views.lastText.italic);
  CHECK(views.lastText.lineHeight == 22);
  CHECK(views.lastText.letterSpacing == 0.5f);
  CHECK(views.lastText.textAlign == static_cast<int>(TextAlign::Center));
  CHECK(views.lastText.decoration == 1);
  CHECK(views.lastText.maxWidth == 200);
  CHECK(views.lastText.fontScaling == 0);
  CHECK(views.insetLeft == 3);
  CHECK(views.insetTop == 4);
  CHECK(views.insetRight == 5);
  CHECK(views.lastImage.uri == "a.png");
  CHECK(views.lastImage.id == "7");
  CHECK(views.lastImage.resizeMode == static_cast<int>(ResizeMode::Contain));
  CHECK(views.lastImage.tint == std::optional<uint32_t>{0xFF0000FFu});
  CHECK(views.lastImage.headers == Headers{{"A", "1"}, {"B", "2"}});
  CHECK(views.lastImage.width == 40);
  CHECK(views.lastImage.height == 30);
  CHECK(views.lastImage.radii == std::array<float, 4>{6, 6, 0, 0});
}

TEST_CASE("a transform is decoded with its sixteen numbers, and what follows it stays in place") {
  FakeViews views;
  CellTree tree(views);
  OpBatch batch;
  batch.first = true;
  batch.create(1, ViewKind::View, 0, 0);
  flume::Matrix matrix = flume::kIdentity;
  matrix[12] = 7;
  matrix[15] = 2;
  batch.transform(1, matrix);
  batch.frame(1, 1, 2, 3, 4);
  tree.apply(batch);
  CHECK(views.lastTransform == matrix);
}

TEST_CASE("a text without a family decodes an empty family") {
  OpBatch batch;
  batch.create(1, ViewKind::Text, 0, 0);
  batch.text(1, "Hi", "", Style{}, 100, true, 0, 0, 0);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastText.fontFamily.empty());
  CHECK(views.lastText.runs.empty());
  CHECK(views.lastText.fontScaling == 1);
}

TEST_CASE("a border that differs by side reaches its view, and the op after it still applies") {
  Style style;
  style.borderWidth = 1;
  style.sideWidths[2] = 3;
  style.sideColors[2] = 7;
  style.borderRadii[3] = 5;
  OpBatch batch;
  batch.create(1, ViewKind::Pressable, 0, 0);
  batch.sides(1, style);
  batch.pressable(1, "after", 0.5f);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log[views.log.size() - 2] == "sides v1 1 3 7 5");
  CHECK(views.log.back() == "pressable v1 after 0.5");
}

TEST_CASE("pressables and accessibility reach their views") {
  OpBatch batch;
  batch.create(1, ViewKind::Pressable, 0, 0);
  batch.pressable(1, "like", 0.5f, {1, 2, 3, 4}, {.shown = true, .color = 0xffff0000u, .radius = 20});
  batch.accessibility(1, "Like", {.hint = "Adds a like", .state = 8, .accessible = true}, true);
  batch.textPlace(1, flume::TextPlace::Center, 4);
  batch.accessibility(1, "", {.testID = "like", .role = "switch"}, true);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log[views.log.size() - 3] == "pressable v1 like 0.5 slop 1 2 3 4");
  CHECK(views.log[views.log.size() - 2] == "access v1 Like id= role=button hint=Adds a like state=8 1");
  CHECK(views.log.back() == "access v1 - id=like role=switch hint= state=0 -");
}

TEST_CASE("a native view gets its name and props, and the op after it still applies") {
  OpBatch batch;
  batch.create(1, ViewKind::Native, 0, 0);
  batch.native(1, "Lottie", obj({{"loop", V(true)}}));
  batch.create(2, ViewKind::Pressable, 0, 1);
  batch.pressable(2, "like", 0.5f);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(std::find(views.log.begin(), views.log.end(), "native v1 Lottie") != views.log.end());
  CHECK(views.lastProps == obj({{"loop", V(true)}}));
  CHECK(views.log.back() == "pressable v2 like 0.5");
}

TEST_CASE("move reorders a child within its parent") {
  OpBatch batch;
  batch.first = true;
  batch.create(1, ViewKind::View, 0, 0);
  batch.create(2, ViewKind::View, 1, 0);
  batch.create(3, ViewKind::View, 1, 1);
  batch.move(3, 0);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log.back() == "move v1 v3 @0");
}

TEST_CASE("a pressable says whether it takes a long press, next to its ripple") {
  OpBatch batch;
  batch.create(1, ViewKind::Pressable, 0, 0);
  batch.pressable(1, "like", 0.5f, {}, {.shown = true, .color = 0xffff0000u}, false, true);
  CHECK(batch.ints[8] == (1 | 8 | 32 | 64));
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK_FALSE(views.lastTakesLong);
  batch.clear();
  batch.pressable(1, "like", 0.5f, {}, {.shown = true});
  tree.apply(batch);
  CHECK(views.lastTakesLong);
}

TEST_CASE("the press rules of a pressable and of a link reach their view, and the op after them still applies") {
  const PressRules slow{.retention = {1, 2, 3, 4}, .delayIn = 50, .delayOut = 60, .delayLong = 700, .least = 0};
  OpBatch batch;
  batch.create(1, ViewKind::Text, 0, 0);
  batch.pressRules(1, -1, slow);
  batch.textLinks(1, {{.end = 2, .id = "a"}, {.start = 2, .end = 4, .id = "b", .rules = slow}});
  batch.part(1, 5);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  REQUIRE(views.rules.size() == 2);
  CHECK(views.rules[0] == std::pair(-1, slow));
  CHECK(views.rules[1] == std::pair(1, slow));
  CHECK(views.log.back() == "part v1 5");
}

TEST_CASE("an unknown op code stops the batch") {
  OpBatch batch;
  batch.ints = {42, 1};
  batch.create(1, ViewKind::View, 0, 0);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.log.empty());
}

TEST_CASE("a React part reaches its place, and the op after it still applies") {
  OpBatch batch;
  batch.create(1, ViewKind::React, 0, 0);
  batch.part(1, 3);
  batch.create(2, ViewKind::Pressable, 0, 1);
  batch.pressable(2, "open", 0.5f);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(std::find(views.log.begin(), views.log.end(), "part v1 3") != views.log.end());
  CHECK(views.log.back() == "pressable v2 open 0.5");
}

TEST_CASE("the frame of a node with a layoutId is told, and the op after it still applies") {
  OpBatch batch;
  batch.create(1, ViewKind::View, 0, 0);
  batch.layout(1, "7", {1, 2, 30, 40});
  batch.create(2, ViewKind::View, 0, 1);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastLayout == std::pair<std::string, std::array<float, 4>>{"7", {1, 2, 30, 40}});
  CHECK(std::find(views.log.begin(), views.log.end(), "create v2 kind 0") != views.log.end());
}

TEST_CASE("the lines of a text with a linesId are told, and the op after them still applies") {
  OpBatch batch;
  batch.create(1, ViewKind::Text, 0, 0);
  batch.textLines(1, "7", {{0, 4, 0, 0, 28, 18, 4, 10, 14, 7}, {4, 6, 0, 18, 14, 18, 4, 10, 14, 7}});
  batch.create(2, ViewKind::View, 0, 1);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastLines.first == "7");
  CHECK(views.lastLines.second == std::vector<float>{0, 4, 0, 0, 28, 18, 4, 10, 14, 7, 4, 6, 0, 18, 14, 18, 4, 10, 14, 7});
  CHECK(std::find(views.log.begin(), views.log.end(), "create v2 kind 0") != views.log.end());
}

TEST_CASE("the links of a text reach its view, and the op after them still applies") {
  const std::vector<TextLink> links{{0, 9, "post", true, false, true, true}, {4, 8, "user", false, true, false, false}};
  OpBatch batch;
  batch.create(1, ViewKind::Text, 0, 0);
  batch.textLinks(1, links);
  batch.create(2, ViewKind::View, 0, 1);
  FakeViews views;
  CellTree tree(views);
  tree.apply(batch);
  CHECK(views.lastLinks == links);
  CHECK(std::find(views.log.begin(), views.log.end(), "create v2 kind 0") != views.log.end());
}
