package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EndFillTest {
  @Test
  fun fillsTheSpaceTheRowsLeave() {
    assertArrayEquals(intArrayOf(300, 1000), ContentBackground.pastEnd(intArrayOf(0, 300), 1000, reversed = false))
    assertArrayEquals(intArrayOf(0, 700), ContentBackground.pastEnd(intArrayOf(700, 1000), 1000, reversed = true))
    assertArrayEquals(intArrayOf(0, 1000), ContentBackground.pastEnd(null, 1000, reversed = false))
  }

  @Test
  fun fillsNothingBehindRowsThatReachTheEnd() {
    assertNull(ContentBackground.pastEnd(intArrayOf(-200, 1000), 1000, reversed = false))
    assertNull(ContentBackground.pastEnd(intArrayOf(-200, 1000), 1000, reversed = true))
  }

  @Test
  fun theShorterEdgeFadesByItsShareOfTheLongerOne() {
    val edges = FadingEdges(startPx = 10, endPx = 40)
    assertEquals(40, edges.lengthPx)
    assertEquals(0.25f, edges.share(atStart = true))
    assertEquals(1f, edges.share(atStart = false))
    assertEquals(0f, FadingEdges(0, 0).share(atStart = true))
  }
}
