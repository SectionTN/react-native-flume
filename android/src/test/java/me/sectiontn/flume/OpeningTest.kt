package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OpeningTest {
  private fun centered() = OpeningState().apply {
    index = 50
    viewPosition = 0.5f
    viewOffsetDp = 20.0
  }

  @Test
  fun aSetValueOpensOnceOnTheFirstFill() {
    val opening = centered()
    assertEquals(Opening(50, 0.5f, 20.0), opening.filled(viewportReady = true))
    assertNull(opening.filled(viewportReady = true))
  }

  @Test
  fun aLaterValueDoesNotOpenAgain() {
    val opening = centered()
    opening.filled(viewportReady = true)
    opening.index = 60
    assertNull(opening.filled(viewportReady = true))
  }

  @Test
  fun aCommandDropsAWaitingOpening() {
    val opening = centered()
    opening.dropped()
    assertNull(opening.filled(viewportReady = true))
  }

  @Test
  fun anOpeningWaitsForTheViewport() {
    val opening = centered()
    assertNull(opening.filled(viewportReady = false))
    assertEquals(Opening(50, 0.5f, 20.0), opening.viewportReady())
    assertNull(opening.viewportReady())
  }

  @Test
  fun aListWithoutAnIndexOpensNowhereLater() {
    val opening = OpeningState()
    assertNull(opening.filled(viewportReady = true))
    opening.index = 50
    assertNull(opening.filled(viewportReady = true))
  }
}
