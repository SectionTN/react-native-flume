package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapPropsTest {
  @Test
  fun snapIndicesCountTheHeaderAndDropRowsTheDataDoesNotHave() {
    val config = SnapProps(indices = listOf(0, 3, 10)).config(2f, ListRows(header = true, dataCount = 10, footer = true))
    assertArrayEquals(intArrayOf(1, 4), config.positions)
  }

  @Test
  fun snapPointsCrossInPx() {
    val config = SnapProps(intervalDp = 100.0, offsetsDp = listOf(0.0, 250.5)).config(2f, ListRows(dataCount = 10))
    assertEquals(200.0, config.intervalPx, 0.0)
    assertArrayEquals(doubleArrayOf(0.0, 501.0), config.offsetsPx, 0.0)
  }

  @Test
  fun anAlignmentAloneSnapsNothing() {
    assertFalse(SnapProps(align = SnapAlign.Center).active)
    assertTrue(SnapProps(paging = true).active)
  }

  @Test
  fun onlyPagesAndOneIntervalPerSwipeStopAtTheNextPoint() {
    val rows = ListRows(dataCount = 10)
    assertTrue(SnapProps(paging = true).config(1f, rows).oneStep)
    assertFalse(SnapProps(paging = true, intervalDp = 100.0).config(1f, rows).oneStep)
    assertTrue(SnapProps(intervalDp = 100.0, oneInterval = true).config(1f, rows).oneStep)
  }

  @Test
  fun theFlagsKeepTheOrderTheCoreReadsThemIn() {
    val rows = ListRows(dataCount = 10)
    assertArrayEquals(intArrayOf(0, -1, 1, 1, 0), SnapProps(intervalDp = 10.0).config(1f, rows).flags())
    assertArrayEquals(intArrayOf(1, 2, 1, 0, 0), SnapProps(paging = true, align = SnapAlign.End, toEnd = false).config(1f, rows).flags())
    assertArrayEquals(intArrayOf(0, 0, 0, 1, 1), SnapProps(align = SnapProps.alignOf("start"), toStart = false, oneInterval = true).config(1f, rows).flags())
    assertEquals(null, SnapProps.alignOf("none"))
  }

  @Test
  fun aSnapLandsByItsRowUnlessThePaddingShowsBesideIt() {
    val rows = ListRows(header = true, dataCount = 10)
    assertEquals(JumpTarget.Index(3), SnapTargets.jump(SnapTarget(0.0, 4), rows))
    assertEquals(JumpTarget.Position(0), SnapTargets.jump(SnapTarget(0.0, 0, SnapAlign.Center), rows))
    assertEquals(JumpTarget.Position(10), SnapTargets.jump(SnapTarget(0.0, 10, SnapAlign.End), rows))
    assertEquals(JumpTarget.Position(0), SnapTargets.jump(SnapTarget(0.0, 0), ListRows(dataCount = 10)))
  }
}
