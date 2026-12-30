package me.sectiontn.flume

import androidx.recyclerview.widget.RecyclerView.SCROLL_STATE_DRAGGING
import androidx.recyclerview.widget.RecyclerView.SCROLL_STATE_IDLE
import androidx.recyclerview.widget.RecyclerView.SCROLL_STATE_SETTLING
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScrollEventsTest {
  @Test
  fun transitionsFollowTheScrollView() {
    assertEquals(listOf(ScrollKind.BEGIN_DRAG), ScrollStateMachine.transition(SCROLL_STATE_IDLE, SCROLL_STATE_DRAGGING))
    assertEquals(listOf(ScrollKind.END_DRAG, ScrollKind.MOMENTUM_BEGIN), ScrollStateMachine.transition(SCROLL_STATE_DRAGGING, SCROLL_STATE_SETTLING))
    // ScrollView runs its momentum pair after every release, also when no fling follows.
    assertEquals(
      listOf(ScrollKind.END_DRAG, ScrollKind.MOMENTUM_BEGIN, ScrollKind.MOMENTUM_END),
      ScrollStateMachine.transition(SCROLL_STATE_DRAGGING, SCROLL_STATE_IDLE),
    )
    assertEquals(listOf(ScrollKind.MOMENTUM_END), ScrollStateMachine.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
    assertEquals(listOf(ScrollKind.MOMENTUM_END, ScrollKind.BEGIN_DRAG), ScrollStateMachine.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_DRAGGING))
    assertEquals(listOf(ScrollKind.MOMENTUM_BEGIN), ScrollStateMachine.transition(SCROLL_STATE_IDLE, SCROLL_STATE_SETTLING))
    assertEquals(emptyList<ScrollKind>(), ScrollStateMachine.transition(SCROLL_STATE_IDLE, SCROLL_STATE_IDLE))
  }

  @Test
  fun theThrottleEmitsOncePerIntervalAndFlushesTheRest() {
    val throttle = ScrollThrottle(16)
    assertTrue(throttle.shouldEmit(0))
    assertFalse(throttle.shouldEmit(10))
    assertTrue(throttle.flush())
    assertFalse(throttle.flush())
    assertTrue(throttle.shouldEmit(16))
  }

  @Test
  fun anInvertedOffsetCountsFromTheContentStart() {
    assertEquals(100, ScrollMetrics.fromContentStart(100, 1000, 300, inverted = false))
    assertEquals(600, ScrollMetrics.fromContentStart(100, 1000, 300, inverted = true))
  }

  @Test
  fun distanceToAnOffsetStaysInsideTheEnds() {
    assertEquals(-60, ScrollMetrics.distanceTo(40, offsetPx = 100, rangePx = 1000, extentPx = 300, inverted = false))
    assertEquals(-100, ScrollMetrics.distanceTo(-20, offsetPx = 100, rangePx = 1000, extentPx = 300, inverted = false))
    assertEquals(600, ScrollMetrics.distanceTo(5000, offsetPx = 100, rangePx = 1000, extentPx = 300, inverted = false))
    assertEquals(600, ScrollMetrics.distanceTo(0, offsetPx = 100, rangePx = 1000, extentPx = 300, inverted = true))
    assertEquals(0, ScrollMetrics.distanceTo(50, offsetPx = 0, rangePx = 200, extentPx = 300, inverted = false))
  }

  @Test
  fun contentSizeReportsTheBoxNotTheRange() {
    // A short inverted list: the range fills the 1050 px list, the box is the content's own 446 px.
    assertEquals(Pair(1080, 446), ScrollMetrics.contentSizePx(false, 446, 1080, 1050))
    assertEquals(Pair(2400, 300), ScrollMetrics.contentSizePx(true, 2400, 360, 300))
  }

  @Test
  fun theCommandEndEventNeverCoalesces() {
    assertFalse(FlumeScrollCommandEndEvent(1, 2, 7).canCoalesce())
  }

  @Test
  fun theCommandEndEventCarriesTheId() {
    assertEquals(7, FlumeScrollCommandEndEvent(1, 2, 7).commandId)
  }

  @Test
  fun aCommandSentAgainMidGlideKeepsOneMomentum() {
    val hold = MomentumHold()
    hold.hold(settling = true)
    assertEquals(emptyList<ScrollKind>(), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
    assertEquals(emptyList<ScrollKind>(), hold.transition(SCROLL_STATE_IDLE, SCROLL_STATE_SETTLING))
    assertEquals(listOf(ScrollKind.MOMENTUM_END), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
  }

  @Test
  fun aDragInTheGapEndsTheHeldMomentumFirst() {
    val hold = MomentumHold()
    hold.hold(settling = true)
    hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE)
    assertEquals(listOf(ScrollKind.MOMENTUM_END, ScrollKind.BEGIN_DRAG), hold.transition(SCROLL_STATE_IDLE, SCROLL_STATE_DRAGGING))
  }

  @Test
  fun aCommandThatLandsWithoutANewGlideReleasesTheEnd() {
    val hold = MomentumHold()
    hold.hold(settling = true)
    hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE)
    assertEquals(listOf(ScrollKind.MOMENTUM_END), hold.release())
    assertEquals(emptyList<ScrollKind>(), hold.release())
  }

  @Test
  fun withoutAHoldOrAtRestTheEventsPassThrough() {
    val hold = MomentumHold()
    assertEquals(listOf(ScrollKind.MOMENTUM_END), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
    hold.hold(settling = false)
    assertEquals(listOf(ScrollKind.MOMENTUM_BEGIN), hold.transition(SCROLL_STATE_IDLE, SCROLL_STATE_SETTLING))
    hold.hold(settling = true)
    assertEquals(listOf(ScrollKind.MOMENTUM_END, ScrollKind.BEGIN_DRAG), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_DRAGGING))
    assertEquals(listOf(ScrollKind.END_DRAG, ScrollKind.MOMENTUM_BEGIN), hold.transition(SCROLL_STATE_DRAGGING, SCROLL_STATE_SETTLING))
    assertEquals(listOf(ScrollKind.MOMENTUM_END), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
  }

  @Test
  fun aCommandThatEndsBeforeItsResendRunsLetsTheGlideEnd() {
    val hold = MomentumHold()
    hold.hold(settling = true)
    assertEquals(emptyList<ScrollKind>(), hold.release())
    assertEquals(listOf(ScrollKind.MOMENTUM_END), hold.transition(SCROLL_STATE_SETTLING, SCROLL_STATE_IDLE))
  }
}
