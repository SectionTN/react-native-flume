#include "doctest.h"

#include "core/HiddenHeader.h"

using flume::HiddenHeader;

TEST_CASE("headers leave with the rows on the way down, by their length at most") {
  HiddenHeader header;
  header.scrolled(20, 20, 50);
  CHECK(header.hidden() == 20);
  header.scrolled(100, 120, 50);
  CHECK(header.hidden() == 50);
}

TEST_CASE("they come back with the first pixels up, wherever the list is") {
  HiddenHeader header;
  header.scrolled(500, 500, 50);
  header.scrolled(-10, 490, 50);
  CHECK(header.hidden() == 40);
  header.scrolled(-200, 290, 50);
  CHECK(header.hidden() == 0);
}

TEST_CASE("they rest where the scroll leaves them") {
  HiddenHeader header;
  header.scrolled(300, 300, 50);
  header.scrolled(-30, 270, 50);
  header.scrolled(5, 275, 50);
  CHECK(header.hidden() == 25);
}

TEST_CASE("nothing is hidden at the start, where the headers are in their place") {
  HiddenHeader header;
  header.scrolled(30, 30, 50);
  // A bounce past the start and its way back.
  header.scrolled(-60, -30, 50);
  CHECK(header.hidden() == 0);
  header.scrolled(30, 0, 50);
  CHECK(header.hidden() == 0);
}

TEST_CASE("a scroll the app asked for shows them in either direction") {
  HiddenHeader header;
  header.scrolled(400, 400, 50);
  header.moved(20, 420, 50);
  CHECK(header.hidden() == 30);
  header.moved(-20, 400, 50);
  CHECK(header.hidden() == 10);
  header.moved(900, 1300, 50);
  CHECK(header.hidden() == 0);
}

TEST_CASE("a header that got shorter is hidden by its new length") {
  HiddenHeader header;
  header.scrolled(400, 400, 80);
  header.scrolled(0, 400, 50);
  CHECK(header.hidden() == 50);
  header.show();
  CHECK(header.hidden() == 0);
}
