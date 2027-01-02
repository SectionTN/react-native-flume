package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

class AnchorPolicyTest {
  private val before = AnchorState(firstVisiblePosition = 3, firstVisibleOffsetPx = -12, distanceToVisualTopPx = 900, distanceToVisualBottomPx = 50, viewportPx = 1000)

  @Test fun theDefaultDoesNothing() =
    assertEquals(AnchorDecision(), AnchorPolicy.decide(AnchorConfig(), before, insertedAtVisualTop = true, insertedAtVisualBottom = true))

  @Test fun disabledRestoresTheFirstVisibleRow() =
    assertEquals(AnchorDecision(restore = 3 to -12), AnchorPolicy.decide(AnchorConfig(disabled = true), before, true, false))

  @Test fun anInsertAtTheBottomWithinTheThresholdScrollsThere() {
    val config = AnchorConfig(autoscrollToBottomThreshold = 0.2, animateAutoScrollToBottom = false)
    assertEquals(AnchorDecision(scrollTo = VisualEdge.BOTTOM, animated = false), AnchorPolicy.decide(config, before, false, true))
    assertEquals(AnchorDecision(), AnchorPolicy.decide(config, before.copy(distanceToVisualBottomPx = 300), false, true))
    assertEquals(AnchorDecision(), AnchorPolicy.decide(config, before, true, false))
  }

  @Test fun anInsertAtTheTopWithinTheThresholdScrollsThereAlwaysAnimated() {
    val config = AnchorConfig(autoscrollToTopThresholdPx = 900.0, animateAutoScrollToBottom = false)
    assertEquals(AnchorDecision(scrollTo = VisualEdge.TOP, animated = true), AnchorPolicy.decide(config, before, true, false))
  }

  @Test fun aTopThresholdIsInPixels() {
    assertEquals(
      AnchorDecision(scrollTo = VisualEdge.TOP, animated = true),
      AnchorPolicy.decide(AnchorConfig(autoscrollToTopThresholdPx = 900.0), before, true, false),
    )
    assertEquals(AnchorDecision(), AnchorPolicy.decide(AnchorConfig(autoscrollToTopThresholdPx = 899.0), before, true, false))
  }

  @Test fun aNegativeTopThresholdIsOff() {
    val config = AnchorConfig(autoscrollToTopThresholdPx = -2.625)
    assertEquals(AnchorDecision(), AnchorPolicy.decide(config, before.copy(distanceToVisualTopPx = -5), true, false))
  }

  @Test fun aChangeThatRemovesEveryLaidOutRowKeepsThePosition() {
    assertEquals(AnchorDecision(restore = 3 to -12), AnchorPolicy.decide(AnchorConfig(), before, true, false, anchorLost = true))
  }

  @Test fun aThresholdThatFiresAfterEveryRowIsLostScrollsFromTheKeptPosition() {
    val bottom = AnchorConfig(autoscrollToBottomThreshold = 0.2)
    assertEquals(
      AnchorDecision(restore = 3 to -12, scrollTo = VisualEdge.BOTTOM, animated = true),
      AnchorPolicy.decide(bottom, before, false, true, anchorLost = true),
    )
    val top = AnchorConfig(autoscrollToTopThresholdPx = 900.0)
    assertEquals(
      AnchorDecision(restore = 3 to -12, scrollTo = VisualEdge.TOP, animated = true),
      AnchorPolicy.decide(top, before, true, false, anchorLost = true),
    )
  }

  @Test fun theAnchorIsLostOnlyWhenNoLaidOutRowSurvives() {
    val everything = intArrayOf(0, 500)
    assertEquals(true, AnchorPolicy.losesEveryRow(intArrayOf(30, 31, 32), everything))
    assertEquals(false, AnchorPolicy.losesEveryRow(intArrayOf(30, 31, 32), intArrayOf(32, 1, 30, 1)))
    assertEquals(true, AnchorPolicy.losesEveryRow(intArrayOf(30, 31, 32), intArrayOf(32, 1, 30, 2)))
    assertEquals(false, AnchorPolicy.losesEveryRow(intArrayOf(), everything))
  }

  @Test fun aLaidOutHeaderOrFooterDoesNotKeepTheAnchor() {
    val everything = intArrayOf(0, 500)
    assertEquals(true, AnchorPolicy.losesEveryRow(intArrayOf(-1, 0, 1), everything))
    assertEquals(true, AnchorPolicy.losesEveryRow(intArrayOf(-1, 0, 1, -1), everything))
    assertEquals(false, AnchorPolicy.losesEveryRow(intArrayOf(-1, -1), everything))
  }

  @Test fun nothingHappensWithoutAState() =
    assertEquals(AnchorDecision(), AnchorPolicy.decide(AnchorConfig(disabled = true), null, true, true))

  @Test fun edgesMapToContentOrder() {
    assertEquals(9 to 1f, AnchorTargets.indexFor(VisualEdge.BOTTOM, 10, inverted = false))
    assertEquals(0 to 0f, AnchorTargets.indexFor(VisualEdge.BOTTOM, 10, inverted = true))
    assertEquals(9 to 1f, AnchorTargets.indexFor(VisualEdge.TOP, 10, inverted = true))
  }

  @Test
  fun `the row that takes the place of a removed one is the new one there, or the next that stays`() {
    val none = intArrayOf()
    // One card for another, and a card that goes.
    assertEquals(6, AnchorPolicy.placeOf(6, intArrayOf(6, 1), intArrayOf(6, 1), none))
    assertEquals(6, AnchorPolicy.placeOf(6, intArrayOf(6, 1), none, none))
    // 60 rows for 60 others, from 20 above the screen.
    assertEquals(100, AnchorPolicy.placeOf(100, intArrayOf(80, 60), intArrayOf(80, 60), none))
    // Without others, the first row after them is at 80.
    assertEquals(80, AnchorPolicy.placeOf(100, intArrayOf(80, 60), none, none))
    assertEquals(85, AnchorPolicy.placeOf(100, intArrayOf(80, 60), intArrayOf(80, 5), none))
    // Rows that come and go further up move the place.
    assertEquals(97, AnchorPolicy.placeOf(100, intArrayOf(100, 40, 10, 5), intArrayOf(0, 2, 97, 40), none))
    assertEquals(100, AnchorPolicy.placeOf(100, intArrayOf(0, 300), intArrayOf(0, 300), none))
  }

  @Test
  fun `a row that stays, or moves among the others, keeps its index`() {
    assertEquals(3, AnchorPolicy.placeOf(3, intArrayOf(6, 1), intArrayOf(6, 1), intArrayOf()))
    assertEquals(6, AnchorPolicy.placeOf(6, intArrayOf(6, 1), intArrayOf(), intArrayOf(0, 4)))
  }

  @Test
  fun `a row that moves elsewhere does not change which row takes the place`() {
    val none = intArrayOf()
    val removed = intArrayOf(50, 60)
    // 140 rows are left, and the last one moves up, below the place, then above it.
    assertEquals(50, AnchorPolicy.placeOf(100, removed, none, intArrayOf(139, 130)))
    assertEquals(51, AnchorPolicy.placeOf(100, removed, none, intArrayOf(139, 10)))
    // The row that would come there leaves, so the next one does.
    assertEquals(51, AnchorPolicy.placeOf(100, removed, none, intArrayOf(50, 0)))
    assertEquals(50, AnchorPolicy.placeOf(100, removed, none, intArrayOf(50, 139)))
    // The row before the place moves away, with five others for the ones that go.
    assertEquals(54, AnchorPolicy.placeOf(100, removed, intArrayOf(50, 5), intArrayOf(49, 144)))
  }
}
