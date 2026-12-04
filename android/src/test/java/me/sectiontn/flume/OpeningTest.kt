package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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
    assertEquals(Opening(50, 0.5f, 20.0), opening.viewportReady(horizontal = false))
    assertNull(opening.viewportReady(horizontal = false))
  }

  private val rows = ListRows(header = false, dataCount = 10, footer = true)

  @Test
  fun pastTheDataOpensAtTheContentEnd() {
    assertEquals(JumpTarget.End, Opening(40, 0f, 0.0).target(rows))
    assertEquals(JumpTarget.Index(9), Opening(9, 0f, 0.0).target(rows))
  }

  @Test
  fun theEndWinsOverAnIndex() {
    val opening = OpeningState().apply {
      index = 5
      atEnd = true
    }
    assertEquals(JumpTarget.End, opening.filled(viewportReady = true)?.target(rows))
  }

  @Test
  fun aListWithoutAnIndexOpensNowhereLater() {
    val opening = OpeningState()
    assertNull(opening.filled(viewportReady = true))
    opening.index = 50
    assertNull(opening.filled(viewportReady = true))
  }

  @Test
  fun anOffsetOpensOnTheFirstFill() {
    val opening = OpeningState().apply { offsetDp = 300.0 }
    assertEquals(300.0, opening.filled(viewportReady = true)?.offsetDp)
  }

  @Test
  fun aChangedContentOffsetMovesTheListOnce() {
    val opening = OpeningState()
    assertFalse(opening.contentOffset(0.0, 300.0))
    opening.filled(viewportReady = true)
    assertFalse(opening.contentOffset(0.0, 300.0))
    assertTrue(opening.contentOffset(0.0, 500.0))
    assertFalse(opening.contentOffset(0.0, 500.0))
  }

  @Test
  fun aContentOffsetChangedWhileTheOpeningWaitsForTheViewportOpensThere() {
    val opening = OpeningState().apply { offsetDp = 300.0 }
    assertFalse(opening.contentOffset(0.0, 300.0))
    assertNull(opening.filled(viewportReady = false))
    assertFalse(opening.contentOffset(0.0, 900.0))
    assertEquals(900.0, opening.viewportReady(horizontal = false)?.offsetDp)
    assertNull(opening.viewportReady(horizontal = false))
    assertTrue(opening.contentOffset(0.0, 1200.0))
  }

  @Test
  fun aListWithNoOpeningWaitingForTheViewportOpensAtAChangedOffset() {
    val opening = OpeningState()
    assertNull(opening.filled(viewportReady = false))
    assertFalse(opening.contentOffset(40.0, -5.0))
    assertEquals(40.0, opening.viewportReady(horizontal = true)?.offsetDp)
  }

  @Test
  fun aContentOffsetChangedBeforeTheOpeningIsPartOfIt() {
    val opening = OpeningState()
    assertFalse(opening.contentOffset(0.0, 300.0))
    assertFalse(opening.contentOffset(0.0, 500.0))
  }
}
