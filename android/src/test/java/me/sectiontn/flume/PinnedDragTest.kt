package me.sectiontn.flume

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinnedDragTest {
  @Test fun aTapOnThePinnedHeaderStaysWithIt() =
    assertFalse(PinnedDrag.takesOver(onPinned = true, along = 7f, across = 0f, slopPx = 8))

  @Test fun aDragOnThePinnedHeaderGoesToTheList() =
    assertTrue(PinnedDrag.takesOver(onPinned = true, along = -12f, across = 3f, slopPx = 8))

  @Test fun aDragAcrossTheListStaysWithTheHeader() =
    assertFalse(PinnedDrag.takesOver(onPinned = true, along = 9f, across = 30f, slopPx = 8))

  @Test fun aDragElsewhereIsLeftAlone() =
    assertFalse(PinnedDrag.takesOver(onPinned = false, along = 40f, across = 0f, slopPx = 8))
}
