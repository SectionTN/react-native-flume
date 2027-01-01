package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

// Three rows of 100 in a viewport of 600.
class ContentPlacementTest {
  @Test
  fun shortContentMovesToTheCenterOnceAndStays() {
    assertEquals(150, ContentPlacement.shift(ContentJustify.Center, firstStart = 0, lastEnd = 300, viewportStart = 0, viewportEnd = 600))
    assertEquals(0, ContentPlacement.shift(ContentJustify.Center, firstStart = 150, lastEnd = 450, viewportStart = 0, viewportEnd = 600))
    assertEquals(0, ContentPlacement.shift(ContentJustify.Center, firstStart = 0, lastEnd = 900, viewportStart = 0, viewportEnd = 600))
  }

  @Test
  fun shortContentMovesToTheEndOnceAndStays() {
    assertEquals(300, ContentPlacement.shift(ContentJustify.End, firstStart = 0, lastEnd = 300, viewportStart = 0, viewportEnd = 600))
    assertEquals(0, ContentPlacement.shift(ContentJustify.End, firstStart = 300, lastEnd = 600, viewportStart = 0, viewportEnd = 600))
    assertEquals(0, ContentPlacement.shift(ContentJustify.End, firstStart = 0, lastEnd = 900, viewportStart = 0, viewportEnd = 600))
  }

  @Test
  fun justifyContentNamesMapToPlacements() {
    assertEquals(ContentJustify.End, ContentJustify.of("end"))
    assertEquals(ContentJustify.Center, ContentJustify.of("center"))
    assertEquals(ContentJustify.Start, ContentJustify.of(null))
  }

  @Test
  fun growingRowsSplitWhatTheFixedRowsLeave() {
    assertEquals(250, ContentPlacement.growSharePx(viewportPx = 600, fixedPx = 100, growers = 2))
    assertEquals(500, ContentPlacement.growSharePx(viewportPx = 600, fixedPx = 100, growers = 1))
    assertEquals(0, ContentPlacement.growSharePx(viewportPx = 600, fixedPx = 700, growers = 2))
  }

  @Test
  fun anEmptyListsGrowingRowsLeaveRoomForTheGapsBetweenItsRows() {
    // Header 100, the empty row, a growing footer and 10 between rows: 100 + 10 + 240 + 10 + 240 = 600.
    assertEquals(
      240,
      ContentPlacement.emptyListGrowSharePx(viewportPx = 600, headerPx = 100, footerPx = 50, footerGrows = true, rowCount = 3, mainGapPx = 10),
    )
    // A footer of 50 that keeps its height: 100 + 10 + 430 + 10 + 50 = 600.
    assertEquals(
      430,
      ContentPlacement.emptyListGrowSharePx(viewportPx = 600, headerPx = 100, footerPx = 50, footerGrows = false, rowCount = 3, mainGapPx = 10),
    )
  }

  @Test
  fun aGrowingFooterTakesWhatTheRowsAboveLeave() {
    assertEquals(300, ContentPlacement.footerMinPx(contentStart = 0, footerStart = 300, viewportPx = 600))
    assertEquals(0, ContentPlacement.footerMinPx(contentStart = 0, footerStart = 700, viewportPx = 600))
  }

  @Test
  fun shortContentFollowsTheKeyboard() {
    // It stays where it is as the room opens, goes where a scroll puts it, and no further than the room.
    assertEquals(0, ContentPlacement.liftPx(askedPx = null, nowPx = 0, roomPx = 300))
    assertEquals(120, ContentPlacement.liftPx(askedPx = 120, nowPx = 0, roomPx = 300))
    assertEquals(300, ContentPlacement.liftPx(askedPx = 400, nowPx = 0, roomPx = 300))
    // Content that is new to the list, or that got short, shows over the keyboard.
    assertEquals(300, ContentPlacement.liftPx(askedPx = null, nowPx = null, roomPx = 300))
    assertEquals(0, ContentPlacement.liftPx(askedPx = null, nowPx = 300, roomPx = 0))
  }
}
