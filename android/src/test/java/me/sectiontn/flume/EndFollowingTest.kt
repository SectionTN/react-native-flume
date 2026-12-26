package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EndFollowingTest {
  private val none = IntArray(0)
  private val rest = ScrollCommands.Rest(moving = false, dragging = false, jumpWaiting = false, realignPending = false)

  private fun trigger(inserted: IntArray, count: Int, inverted: Boolean = false, removed: IntArray = none, moved: IntArray = none, reset: Boolean = false) =
    FollowTriggers.of(reset, removed, inserted, moved, count, inverted)

  @Test
  fun rowsAddedAtTheVisualBottomAloneAreAnAppend() {
    assertEquals(FollowTrigger.Append, trigger(intArrayOf(10, 2), 12))
    assertEquals(FollowTrigger.Append, trigger(intArrayOf(0, 2), 12, inverted = true))
    assertEquals(FollowTrigger.Append, trigger(intArrayOf(9, 1, 10, 2), 12))
  }

  @Test
  fun anyOtherChangeIsData() {
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(0, 2), 12))
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(10, 2), 12, inverted = true))
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(0, 1, 11, 1), 12))
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(10, 2), 12, removed = intArrayOf(3, 1)))
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(10, 2), 12, moved = intArrayOf(1, 2)))
    assertEquals(FollowTrigger.Data, trigger(none, 12))
    assertEquals(FollowTrigger.Data, trigger(intArrayOf(10, 2), 12, reset = true))
  }

  @Test
  fun aScrollStaysOpenUntilTheListRestsWithItsPositionLaidOut() {
    val scroll = ScrollInFlight()
    assertFalse(scroll.settle(rest, positionPending = false))
    scroll.start()
    assertFalse(scroll.settle(rest.copy(moving = true), positionPending = false))
    assertFalse(scroll.settle(rest.copy(dragging = true), positionPending = false))
    assertFalse(scroll.settle(rest.copy(jumpWaiting = true), positionPending = false))
    assertFalse(scroll.settle(rest.copy(realignPending = true), positionPending = false))
    assertFalse(scroll.settle(rest, positionPending = true))
    assertTrue(scroll.settle(rest, positionPending = false))
    assertFalse(scroll.settle(rest, positionPending = false))
  }

  @Test
  fun growthBelowTheViewportSinceTheLiftDoesNotCountAgainstAFling() {
    val credit = LiftCredit()
    credit.lifted(ScrollRange(offsetPx = 1000, rangePx = 3000, extentPx = 800))
    credit.scrolled(1200) { 1.0 }
    // 400 px streamed in below while the fling ran to the old end.
    assertEquals(0, credit.distancePx(ScrollRange(offsetPx = 2200, rangePx = 3400, extentPx = 800)))
  }

  @Test
  fun growthAboveTheViewportIsNoCredit() {
    val credit = LiftCredit()
    credit.lifted(ScrollRange(offsetPx = 1000, rangePx = 3000, extentPx = 800))
    credit.scrolled(900) { 1.0 }
    // 300 px measured in above moved the offset too, and the fling stopped 300 px short.
    assertEquals(300, credit.distancePx(ScrollRange(offsetPx = 2200, rangePx = 3300, extentPx = 800)))
  }

  @Test
  fun withoutALiftTheWholeDistanceCounts() {
    assertEquals(400, LiftCredit().distancePx(ScrollRange(offsetPx = 2200, rangePx = 3400, extentPx = 800)))
  }

  @Test
  fun contentThatEndsInsideTheViewportHasNoOverflow() {
    assertEquals(137, EndDistance.overflowPx(contentEndPx = 1700, viewportEndPx = 1563))
    assertEquals(0, EndDistance.overflowPx(contentEndPx = 900, viewportEndPx = 1563))
  }

  private val grew = EndPass(overflowPx = 50, gapPx = 0, resting = true)
  private val all: (FollowTrigger) -> Boolean = { true }

  @Test
  fun aPassThatGrewARowKeepsTheEnd() {
    assertTrue(grew.keepsEnd(all))
    assertFalse(grew.keepsEnd { false })
  }

  @Test
  fun aScrollOnItsWayIsNeverCutShortByAPass() {
    assertFalse(grew.copy(resting = false).keepsEnd(all))
  }

  @Test
  fun aPassWhereNothingGrewLeavesAListReleasedNearItsEndAlone() {
    assertFalse(grew.copy(overflowPx = 60, gapPx = 60).keepsEnd(all))
    assertFalse(grew.copy(overflowPx = 0, gapPx = 0).keepsEnd(all))
  }

  @Test
  fun aResizeKeepsTheEndOnlyWhenTheFollowIsOnForIt() {
    val growth: (FollowTrigger) -> Boolean = { it == FollowTrigger.ItemLayout }
    assertTrue(grew.keepsEnd(growth))
    assertFalse(grew.copy(viewportChanged = true).keepsEnd(growth))
    assertTrue(grew.copy(viewportChanged = true).keepsEnd { it == FollowTrigger.Viewport })
    assertFalse(grew.copy(componentsChanged = true).keepsEnd(growth))
    assertTrue(grew.copy(componentsChanged = true).keepsEnd { it == FollowTrigger.ComponentLayout })
  }

  @Test
  fun aFooterThatFillsTheFreeSpaceGivesWayFirst() {
    assertFalse(grew.copy(footerFills = true).keepsEnd(all))
  }

  private class FakeModel : EndFollowModel {
    val calls = mutableListOf<String>()

    override fun configureFollow(config: FollowConfig) = Unit

    override fun rested(distancePx: Double, viewportPx: Int) {
      calls += "rested ${distancePx.toInt()}"
    }

    override fun dragBegan() {
      calls += "dragBegan"
    }

    override fun dragEnded(distancePx: Double, viewportPx: Int) {
      calls += "dragEnded ${distancePx.toInt()}"
    }

    override fun commandStarted(toEnd: Boolean, underFinger: Boolean) {
      calls += "commandStarted $toEnd $underFinger"
    }

    override fun commandEnded(distancePx: Double, viewportPx: Int) {
      calls += "commandEnded ${distancePx.toInt()}"
    }

    override fun following(): Boolean = false

    override fun follows(trigger: FollowTrigger): Boolean = false
  }

  @Test
  fun aDragTakesTheListFromAScrollInFlight() {
    val model = FakeModel()
    val driver = EndFollowDriver(model)
    driver.scrollStarted(toEnd = true, underFinger = false)
    driver.dragBegan()
    driver.settle(rest, positionPending = false, { ScrollRange(0, 3000, 800) }, 800)
    driver.dragSettled(ScrollRange(1000, 3000, 800), 800)
    assertEquals(listOf("commandStarted true false", "dragBegan", "dragEnded 1200"), model.calls)
  }

  @Test
  fun aTouchThatStopsAFlingKeepsItsCredit() {
    val model = FakeModel()
    val driver = EndFollowDriver(model)
    driver.dragBegan()
    driver.lifted(ScrollRange(1000, 3000, 800))
    driver.scrolled(1200, underFinger = false) { 1.0 }
    // The touch stops the fling: RecyclerView goes back to dragging and lifts without a move.
    driver.dragBegan()
    driver.dragSettled(ScrollRange(2200, 3400, 800), 800)
    assertEquals("dragEnded 0", model.calls.last())
  }

  @Test
  fun aNewDragAfterAFlingCountsItsWholeDistance() {
    val model = FakeModel()
    val driver = EndFollowDriver(model)
    driver.dragBegan()
    driver.lifted(ScrollRange(1000, 3000, 800))
    driver.scrolled(1200, underFinger = false) { 1.0 }
    driver.dragBegan()
    driver.scrolled(-100, underFinger = true) { 1.0 }
    driver.dragSettled(ScrollRange(2100, 3400, 800), 800)
    assertEquals("dragEnded 500", model.calls.last())
  }

  @Test
  fun leavingTheWindowEndsAScrollWhereTheListIs() {
    val model = FakeModel()
    val driver = EndFollowDriver(model)
    driver.scrollStarted(toEnd = true, underFinger = false)
    driver.left(ScrollRange(1900, 3000, 800), 800, positionPending = false)
    driver.left(ScrollRange(1900, 3000, 800), 800, positionPending = false)
    assertEquals(listOf("commandStarted true false", "commandEnded 300"), model.calls)
  }

  @Test
  fun aScrollNotLaidOutWhenTheListLeavesEndsOnceItIsBack() {
    val model = FakeModel()
    val driver = EndFollowDriver(model)
    driver.scrollStarted(toEnd = false, underFinger = false)
    driver.left(ScrollRange(2200, 3000, 800), 800, positionPending = true)
    assertEquals(listOf("commandStarted false false"), model.calls)
    driver.settle(rest, positionPending = false, { ScrollRange(0, 3000, 800) }, 800)
    assertEquals("commandEnded 2200", model.calls.last())
  }

  @Test
  fun aLongFlingOverWholePixelsIsNoNewContent() {
    val credit = LiftCredit()
    credit.lifted(ScrollRange(offsetPx = 0, rangePx = 30000, extentPx = 800))
    // 150 rows of 137.55 px that take 138 px each on screen.
    repeat(150) { credit.scrolled(138) { 137.55 / 138 } }
    assertEquals(30000 - 20633 - 800, credit.distancePx(ScrollRange(offsetPx = 20633, rangePx = 30000, extentPx = 800)))
  }
}
