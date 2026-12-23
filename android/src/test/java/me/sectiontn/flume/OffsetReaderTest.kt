package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OffsetReaderTest {
  // Rows of 100 px inside padding of 16 and 16, in the visual frame, so an inverted list starts its last row at the top.
  private class RowsModel(var count: Int, private val inverted: Boolean = false) : OffsetModel {
    override fun configure(config: OffsetModelConfig, fullSpanPositions: IntArray) = Unit
    override fun reset(storeId: Int, rows: ListRows) = Unit
    override fun components(storeId: Int, rows: ListRows, fullSpanPositions: IntArray) = Unit
    override fun apply(
      storeId: Int,
      rows: ListRows,
      reset: Boolean,
      removed: IntArray,
      inserted: IntArray,
      moved: IntArray,
      changed: IntArray,
      fullSpanPositions: IntArray,
    ) = Unit
    override fun push(pairs: IntArray, count: Int, laidOut: Int): Int = 0
    override fun invalidateLengths(resized: Boolean) = Unit
    override fun scrollBegan() = Unit
    override fun scrollEnded() = Unit
    override fun takeMeans() = Unit
    override fun catchUp(firstShown: Int, lastShown: Int) = false
    override fun startPx(position: Int, viewportPx: Int): Double = 16.0 + 100.0 * (if (inverted) count - 1 - position else position)
    override fun itemLengthPx(position: Int): Int = 100
    override fun contentLengthPx(viewportPx: Int): Double = 32.0 + 100.0 * count
    override fun contentBoxPx(viewportPx: Int): Double = contentLengthPx(viewportPx)

    override fun measuredWithin(lengthPx: Int): Boolean = true
    override fun landing(contentOffsetPx: Double, viewportPx: Int): OffsetLanding = OffsetLanding(-1, 0.0)
    override fun drop() = Unit
  }

  private class Frame(var children: List<ChildSample>) : OffsetFrame {
    override val attached = true
    override val viewportPx = 400
    override val paddingStartPx = 16
    override val paddingEndPx = 16
    override fun samples(): List<ChildSample> = children
  }

  private fun sample(position: Int, start: Int, leaving: Boolean = false) =
    ChildSample(position, startPx = start, lengthPx = 100, measured = true, leaving = leaving)

  @Test
  fun topRowAtThePaddingReadsZero() {
    val reader = OffsetReader(RowsModel(10), Frame((0..3).map { sample(it, 16 + 100 * it) }))
    assertEquals(0, reader.offsetPx())
    assertEquals(1000, reader.rangePx())
    assertEquals(368, reader.extentPx())
  }

  @Test
  fun midListReadsTheExactOffset() {
    val reader = OffsetReader(RowsModel(10), Frame(listOf(sample(3, 40), sample(4, 140), sample(5, 240))))
    assertEquals(276, reader.offsetPx())
  }

  @Test
  fun invertedWithPaddingCountsFromTheContentStart() {
    val reader = OffsetReader(RowsModel(10, inverted = true), Frame((0..4).map { sample(it, 316 - 100 * it) }))
    val offset = reader.offsetPx()
    assertEquals(600, offset)
    assertEquals(32, ScrollMetrics.fromContentStart(offset, reader.rangePx(), reader.extentPx(), true))
  }

  @Test
  fun keepsTheLastOffsetWhileNoChildHasAPosition() {
    val frame = Frame(listOf(sample(3, 40)))
    val reader = OffsetReader(RowsModel(10), frame)
    assertEquals(276, reader.offsetPx())
    frame.children = listOf(sample(3, 90, leaving = true), sample(-1, 0))
    assertEquals(276, reader.offsetPx())
  }

  @Test
  fun anEmptiedListClampsTheLastOffset() {
    val model = RowsModel(10)
    val frame = Frame(listOf(sample(3, 40)))
    val reader = OffsetReader(model, frame)
    assertEquals(276, reader.offsetPx())
    model.count = 0
    frame.children = emptyList()
    assertEquals(0, reader.offsetPx())
  }

  @Test
  fun shortContentNeverScrolls() {
    val reader = OffsetReader(RowsModel(2), Frame(listOf(sample(0, 16), sample(1, 116))))
    assertTrue(reader.rangePx() - reader.extentPx() < 0)
    assertEquals(0, reader.offsetPx())
  }
}
