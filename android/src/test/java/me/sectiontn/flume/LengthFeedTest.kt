package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LengthFeedTest {
  private fun sample(position: Int, length: Int, measured: Boolean = true, leaving: Boolean = false) =
    ChildSample(position, startPx = 0, lengthPx = length, measured = measured, leaving = leaving)

  @Test
  fun pushesMeasuredChildren() {
    val positions = IntArray(4)
    val lengths = FloatArray(4)
    val views = IntArray(4)
    val count = LengthFeed.fill(listOf(sample(4, 80), sample(5, 120).copy(exactPx = 120.25f), sample(6, 80)), positions, lengths, views)
    assertEquals(3, count)
    assertArrayEquals(intArrayOf(4, 5, 6), positions.copyOf(3))
    assertArrayEquals(floatArrayOf(80f, 120.25f, 80f), lengths.copyOf(3), 0f)
    assertArrayEquals(intArrayOf(80, 120, 80), views.copyOf(3))
  }

  @Test
  fun skipsAnUnrenderedReactRowAndALeavingRow() {
    val positions = IntArray(4)
    val count = LengthFeed.fill(listOf(sample(4, 80), sample(5, 0, measured = false), sample(6, 80, leaving = true)), positions, FloatArray(4), IntArray(4))
    assertEquals(1, count)
    assertEquals(4, positions[0])
  }

  @Test
  fun aRowKeepsTheFractionItsViewLeavesOut() {
    assertEquals(131.25f, LengthFeed.exactPx(50f, 2.625f, 131), 0f)
    assertEquals(200f, LengthFeed.exactPx(50f, 2.625f, 200), 0f)
  }

  @Test
  fun theLastRowLaidOutCountsUnrenderedOnesButNotLeavingOnes() {
    assertEquals(5, LengthFeed.lastPosition(listOf(sample(4, 80), sample(5, 0, measured = false), sample(9, 80, leaving = true))))
    assertEquals(-1, LengthFeed.lastPosition(emptyList()))
  }

  @Test
  fun aReloadResetsTheModelWithTheNewRows() {
    assertTrue(ModelOps.reloads(true, ListRows(dataCount = 3), ListRows(dataCount = 3)))
    assertTrue(ModelOps.reloads(false, ListRows(dataCount = 1, emptyComponent = true), ListRows(dataCount = 0, emptyComponent = true)))
    assertFalse(ModelOps.reloads(false, ListRows(dataCount = 3), ListRows(dataCount = 4)))
  }

  @Test
  fun aReAttachOfTheSameStoreKeepsTheLengths() {
    assertFalse(ModelOps.resetsOnAttach(previousStore = 7, store = 7, previousCount = 40, count = 40))
    assertTrue(ModelOps.resetsOnAttach(previousStore = 7, store = 8, previousCount = 40, count = 40))
    assertTrue(ModelOps.resetsOnAttach(previousStore = 7, store = 7, previousCount = 40, count = 41))
  }
}
