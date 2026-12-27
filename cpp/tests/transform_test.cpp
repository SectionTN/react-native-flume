#include "core/Transform.h"

#include <cmath>
#include <utility>

#include "doctest.h"
#include "values.h"

namespace {

using flume::Matrix;

// Where a point of a 100 by 40 box ends up, measured from the center as the matrix is.
std::pair<float, float> moved(const flume::Value& transform, float x, float y, const flume::Value& origin = flume::Value()) {
  const Matrix m = flume::matrixOf(flume::transformFrom(transform), flume::transformOriginFrom(origin), 100, 40);
  const float w = x * m[3] + y * m[7] + m[15];
  return {(x * m[0] + y * m[4] + m[12]) / w, (x * m[1] + y * m[5] + m[13]) / w};
}

void near(std::pair<float, float> at, float x, float y) {
  CHECK(at.first == doctest::Approx(x).epsilon(0.001));
  CHECK(at.second == doctest::Approx(y).epsilon(0.001));
}

flume::Value step(const char* name, const flume::Value& value) { return obj({{name, value}}); }

}  // namespace

TEST_CASE("each step moves a point as React Native's does") {
  near(moved(arr({step("rotate", V("90deg"))}), 10, 0), 0, 10);
  near(moved(arr({step("rotate", V("0.25turn"))}), 10, 0), 0, 10);
  near(moved(arr({step("rotateZ", V(M_PI / 2))}), 10, 0), 0, 10);
  near(moved(arr({step("scale", V(2))}), 10, 5), 20, 10);
  near(moved(arr({step("scaleX", V(-1))}), 10, 5), -10, 5);
  near(moved(arr({step("scaleY", V(0.5))}), 10, 6), 10, 3);
  near(moved(arr({step("translateX", V(7)), step("translateY", V("50%"))}), 0, 0), 7, 20);
  near(moved(arr({step("translate", arr({V("10%"), V(3)}))}), 0, 0), 10, 3);
  near(moved(arr({step("skewX", V("45deg"))}), 0, 10), 10, 10);
  near(moved(arr({step("rotateY", V("60deg"))}), 10, 5), 5, 5);
  near(moved(arr({step("matrix", arr({V(1), V(0), V(0), V(0), V(1), V(0), V(4), V(6), V(1)}))}), 1, 1), 5, 7);
}

TEST_CASE("the last step of the list changes the box first") {
  near(moved(arr({step("translateX", V(10)), step("scale", V(2))}), 1, 0), 12, 0);
  near(moved(arr({step("scale", V(2)), step("translateX", V(10))}), 1, 0), 22, 0);
}

TEST_CASE("a perspective comes nearer with rotateX") {
  auto [x, y] = moved(arr({step("perspective", V(100)), step("rotateX", V("60deg"))}), 10, 10);
  CHECK(y == doctest::Approx(5 / (1 - 0.0866)).epsilon(0.01));
  CHECK(x == doctest::Approx(10 / (1 - 0.0866)).epsilon(0.01));
}

TEST_CASE("a scale also counts in depth, and one for each side does not") {
  const auto deep = [](const flume::Value& scale) {
    return flume::matrixOf(flume::transformFrom(arr({step("perspective", V(100)), scale, step("rotateX", V("60deg"))})), std::nullopt, 100, 40)[7];
  };
  CHECK(deep(step("scale", V(2))) == doctest::Approx(-0.01732).epsilon(0.001));
  CHECK(deep(step("scaleX", V(2))) == doctest::Approx(-0.00866).epsilon(0.001));
}

TEST_CASE("the string form is the array form") {
  near(moved(V("translateX(10px) scale(2)"), 1, 0), 12, 0);
  near(moved(V("rotate(90deg)"), 10, 0), 0, 10);
  near(moved(V("translate(50%, 5px)"), 0, 0), 50, 5);
  near(moved(V("matrix(1, 0, 0, 1, 4, 6)"), 1, 1), 5, 7);
  near(moved(V("rotate(90deg), scale(2) and more"), 10, 0), 0, 20);
}

TEST_CASE("the origin stays where it is") {
  near(moved(arr({step("rotate", V("90deg"))}), -50, -20, V("left top")), -50, -20);
  near(moved(arr({step("scale", V(3))}), 50, 20, V("bottom right")), 50, 20);
  near(moved(arr({step("scale", V(3))}), -40, 20, arr({V(10), V("100%"), V(0)})), -40, 20);
}

TEST_CASE("a step that is not valid drops the transform") {
  CHECK(flume::transformFrom(arr({step("rotate", V("fast")), step("scale", V(2))})).empty());
  CHECK(flume::transformFrom(arr({step("spin", V(2))})).empty());
  CHECK(flume::transformFrom(arr({step("matrix", arr({V(1)}))})).empty());
  CHECK(flume::transformFrom(V("rotate(")).empty());
  CHECK(flume::transformFrom(arr({step("translateX", V(std::nan("")))})).empty());
  CHECK(flume::transformFrom(flume::Value()).empty());
}
