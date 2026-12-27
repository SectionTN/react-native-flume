#include <memory>
#include <string>

#include "bindings/Engine.h"
#include "bindings/FlumeHost.h"
#include "core/RowMeasurer.h"
#include "doctest.h"
#include "fake_measurer.h"
#include "fake_worklets.h"
#include "hermes_rig.h"

namespace {

struct MeasureSide {
  HermesRig rig;
  float fontScale = 0;
  MeasureSide() {
    flume::FlumeHost::install(rig.rt(), std::make_shared<QueueInvoker>());
    flume::Engine::instance().setRowMeasurers([this](float scale) {
      fontScale = scale;
      return std::make_unique<flume::RowMeasurer>(std::make_unique<FakeMeasurer>(), 1);
    });
  }
  ~MeasureSide() { flume::Engine::instance().setRowMeasurers(nullptr); }
  std::string measure(const std::string& args, bool rightToLeft = false) {
    return rig.stringify(rig.eval("__flume.measureRows(" + args + (rightToLeft ? ", true)" : ", false)")));
  }
};

}  // namespace

TEST_CASE("measureRows gives the width and the height of each tree") {
  MeasureSide side;
  CHECK(side.measure("[{type: 'view', style: {height: 10}}, {type: 'text', text: 'aaaaaaaaaaaaaaaaaaaa'}],"
                     " null, false, false, 100, NaN, 1.5") == "[100,10,100,36]");
  CHECK(side.fontScale == 1.5f);
}

TEST_CASE("measureRows gives a tree no one can parse no size") {
  MeasureSide side;
  CHECK(side.measure("[null, {type: 'view', style: {height: 10}}], null, false, false, 100, NaN, 1") ==
        "[null,null,100,10]");
}

TEST_CASE("measureRows lays a row out with its separator") {
  MeasureSide side;
  CHECK(side.measure("[{type: 'view', style: {height: 10}}, {type: 'view', style: {height: 10}}],"
                     " [{type: 'view', style: {height: 3}}, null], false, false, 100, NaN, 1") == "[100,13,100,10]");
}

TEST_CASE("measureRows measures a row with its own width inside a full one, as a right to left list binds it") {
  MeasureSide side;
  CHECK(side.measure("[{type: 'view', style: {width: 40, aspectRatio: 1}}, {type: 'view', style: {height: 10}}],"
                     " null, false, false, 100, NaN, 1", true) == "[100,40,100,10]");
}

TEST_CASE("measureRows without a measurer gives null") {
  MeasureSide side;
  flume::Engine::instance().setRowMeasurers(nullptr);
  CHECK(side.measure("[], null, false, false, 100, NaN, 1") == "null");
}

TEST_CASE("addImages gives a runtime's cells the size of an image they name by number") {
  const std::string row = "[{type: 'view', children: [{type: 'image', source: 1}]}], null, false, false, 100, NaN, 1";
  {
    MeasureSide side;
    side.rig.eval("__flume.addImages([[1, 'file:///a.png', 30, 12]])");
    CHECK(side.measure(row) == "[100,12]");
  }
  // A reload starts counting its images from 1 again.
  MeasureSide reloaded;
  CHECK(reloaded.measure(row) == "[100,0]");
}
