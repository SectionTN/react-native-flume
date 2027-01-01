package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class OffsetReaderTest {
  // Rows of 100 px inside padding of 16 and 16, in the visual frame, so an inverted list starts its last row at the top.
  private class RowsModel(
    var count: Int,
    private val inverted: Boolean = false,
    private val rowPx: Int = 100,
    private val modelPx: Double = 100.0,
    private val roomPx: Int = 0,
  ) : OffsetModel {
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
    override fun push(positions: IntArray, lengthsPx: FloatArray, viewsPx: IntArray, count: Int, laidOut: Int): Int = 0
    override fun invalidateLengths(resized: Boolean) = Unit
    override fun scrollBegan() = Unit
    override fun scrollEnded() = Unit
    override fun takeMeans() = Unit
    override fun catchUp(firstShown: Int, lastShown: Int) = false
    override fun startPx(position: Int, viewportPx: Int): Double = 16.0 + modelPx * (if (inverted) count - 1 - position else position)
    override fun contentStartPx(position: Int, viewportPx: Int): Double = 16.0 + roomPx + modelPx * position
    override fun screenPx(from: Int, to: Int): Int = rowPx * (to - from)
    override fun viewErrorPx(position: Int): Double = rowPx - modelPx
    override fun itemLengthPx(position: Int): Int = 100
    override fun contentLengthPx(viewportPx: Int): Double = if (roomPx > 0) (viewportPx + roomPx).toDouble() else 32.0 + modelPx * count
    override fun contentBoxPx(viewportPx: Int): Double = contentLengthPx(viewportPx)

    override fun measuredWithin(lengthPx: Int): Boolean = true
    override fun landing(contentOffsetPx: Double, viewportPx: Int): OffsetLanding = OffsetLanding(-1, 0.0)
    override fun drop() = Unit
  }

  private class Frame(var children: List<ChildSample>) : OffsetFrame {
    override val attached = true
    override val viewportPx = 400
    override val paddingStartPx = 16
    override var paddingEndPx = 16
    override var keyboardRoomPx = 0
    override var reversed = false
    override var lastPosition = -1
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
    val reader = OffsetReader(RowsModel(10, inverted = true), Frame((0..4).map { sample(it, 316 - 100 * it) }).also { it.reversed = true })
    val offset = reader.offsetPx()
    assertEquals(600, offset)
    assertEquals(32, ScrollMetrics.fromContentStart(offset, reader.rangePx(), reader.extentPx(), true))
  }

  @Test
  fun shortContentReadsHowFarItIsOverTheKeyboard() {
    // Two rows of an inverted list, 20 px up over a keyboard of 100.
    val frame = Frame(listOf(sample(0, 264), sample(1, 164))).also {
      it.reversed = true
      it.lastPosition = 1
      it.paddingEndPx = 116
      it.keyboardRoomPx = 100
    }
    val read = OffsetReader(RowsModel(2, inverted = true, roomPx = 100), frame).read()!!
    assertEquals(80.0, read.reportedPx, 0.0)
    assertEquals(20, read.leftPx)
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

  // Rows of 100 in the model that take 101 px on screen, in a viewport of 368 inside the padding, scrolled by some px from the way
  // the last one comes into view.
  private fun reading(scrolled: Int, reversed: Boolean = false, last: Int = 9): Int {
    val startOfNine = 400 - scrolled
    val rows = (0..9).map { startOfNine - 101 * (9 - it) }.withIndex().filter { (_, start) -> start + 101 > 0 && start < 400 }
    val frame = Frame(rows.map { (position, start) -> sample(position, if (reversed) 400 - start - 101 else start).copy(extentPx = 101) })
    frame.reversed = reversed
    frame.lastPosition = last
    return OffsetReader(RowsModel(10, inverted = reversed, rowPx = 101), frame).offsetPx()
  }

  @Test
  fun theEndOfTheListIsTheEndOfItsLastRow() {
    // It ends at 384, where the padding starts, after 117 px.
    assertEquals(632, reading(117))
    assertEquals(0, reading(117, reversed = true))
  }

  @Test
  fun theOffsetNeverJumpsOnTheWayToTheEnd() {
    for (reversed in listOf(false, true)) {
      var before = reading(0, reversed)
      for (scrolled in 1..117) {
        val offset = reading(scrolled, reversed)
        // A row that leaves takes its own pixel with it.
        assertTrue("$before to $offset at $scrolled", abs(offset - before) <= 2)
        before = offset
      }
    }
  }

  @Test
  fun aWallReadsFromItsFirstRowAlone() {
    assertEquals(reading(0, last = -1) + 50, reading(50, last = -1))
  }

  @Test
  fun rowsLaidOutBeforeTheViewportDoNotCount() {
    // Row 2 starts at the top. The two before it are 101 px each and the model says 100.
    val reader = OffsetReader(RowsModel(10), Frame((0..5).map { sample(it, 101 * (it - 2)).copy(extentPx = 101) }))
    assertEquals(216, reader.offsetPx())
    assertEquals(RowInView(2, 0), reader.firstInView())
  }

  private fun at(scrolled: Int, count: Int, rowPx: Int): OffsetReader {
    val rows = (0 until count).map { sample(it, 16 - scrolled + rowPx * it).copy(extentPx = rowPx) }.filter { it.startPx + rowPx > 0 && it.startPx < 400 }
    return OffsetReader(RowsModel(count, rowPx = rowPx), Frame(rows).also { it.lastPosition = count - 1 })
  }

  @Test
  fun theTopReadsZeroHoweverLittleIsLeftToScroll() {
    // Rows a pixel shorter and a pixel longer on screen than in the model, from a list that just scrolls to one of two screens.
    for (rowPx in listOf(99, 101)) for (count in 4..9) {
      val top = at(0, count, rowPx)
      assertEquals("$count rows of $rowPx", 0, top.offsetPx())
      val leftPx = rowPx * count - 368
      val end = at(leftPx, count, rowPx)
      assertEquals("$count rows of $rowPx at the end", end.rangePx() - end.extentPx(), end.offsetPx())
    }
  }

  @Test
  fun rowsThatAllFitOnScreenLeaveNothingToScroll() {
    // Four rows of 93 px need 4 px more than there are, and on screen they take 91 each.
    val rows = (0..3).map { sample(it, 16 + 91 * it).copy(extentPx = 91) }
    val reader = OffsetReader(RowsModel(4, rowPx = 91, modelPx = 93.0), Frame(rows).also { it.lastPosition = 3 })
    assertEquals(0, reader.offsetPx())
    assertEquals(OffsetReading(0.0, 0.0, 0), reader.read())
    assertEquals(-4, reader.rangePx() - reader.extentPx())
  }

  @Test
  fun rowsThatFitInTheModelAloneStillScroll() {
    // Four rows of 92 are the 368 px that fit, and on screen each takes a px more.
    val model = RowsModel(4, rowPx = 93, modelPx = 92.0)
    fun at(scrolled: Int) = OffsetReader(model, Frame((0..3).map { sample(it, 16 - scrolled + 93 * it).copy(extentPx = 93) }).also { it.lastPosition = 3 })
    assertEquals(0, at(0).offsetPx())
    assertEquals(4, at(0).rangePx() - at(0).extentPx())
    assertEquals(4, at(4).offsetPx())
  }

  @Test
  fun anAlignmentReadsFromTheRowOnItsLine() {
    // Rows 2 to 5 of 101 px on screen, row 5 at the viewport's end. Its rest is 100 * 5 + 16 less the 300 px before it.
    val reader = OffsetReader(RowsModel(10, rowPx = 101), Frame((2..5).map { sample(it, 299 - 101 * (5 - it)).copy(extentPx = 101) }))
    assertEquals(216.0, reader.exactPx(1.0)!!, 1e-9)
    // The start edge goes by row 2, which is 4 px off by then.
    assertEquals(220.0, reader.exactPx(0.0)!!, 1e-9)
  }

  @Test
  fun cardsNearTheEndKeepTheirOwnOffset() {
    // Row 5 of 10 rests at the top, 121 px before the end of the screen's rows.
    val reader = at(521, 10, 101)
    assertEquals(516.0, reader.read()!!.exactPx, 0.0)
    assertEquals(121, reader.read()!!.leftPx)
  }

  @Test
  fun aPixelOnScreenCountsAsTheRowsInViewDo() {
    assertEquals(100.0 / 101, at(200, 10, 101).modelPerScreenPx(), 1e-9)
    assertEquals(1.0, OffsetReader(RowsModel(1), Frame(listOf(sample(0, 16)))).modelPerScreenPx(), 0.0)
  }
}
