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
    val out = IntArray(8)
    val count = LengthFeed.pairs(listOf(sample(4, 80), sample(5, 120), sample(6, 80)), out)
    assertEquals(3, count)
    assertArrayEquals(intArrayOf(4, 80, 5, 120, 6, 80), out.copyOf(6))
  }

  @Test
  fun skipsAnUnrenderedReactRowAndALeavingRow() {
    val out = IntArray(8)
    val count = LengthFeed.pairs(listOf(sample(4, 80), sample(5, 0, measured = false), sample(6, 80, leaving = true)), out)
    assertEquals(1, count)
    assertArrayEquals(intArrayOf(4, 80), out.copyOf(2))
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
