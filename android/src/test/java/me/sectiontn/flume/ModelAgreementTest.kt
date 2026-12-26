package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ModelAgreementTest {
  private fun sample(position: Int, start: Int, length: Int = 100, leaving: Boolean = false) =
    ChildSample(position, startPx = start, lengthPx = length, measured = true, leaving = leaving)

  private fun starts(vararg values: Double): (Int) -> Double = { values[it] }

  @Test
  fun agreesWhenStartsMatch() {
    assertNull(ModelAgreement.firstMismatch(listOf(sample(0, 16), sample(1, 96), sample(2, 216)), starts(16.0, 96.0, 216.0)))
  }

  @Test
  fun reportsTheFirstDrift() {
    assertEquals(Mismatch(1, 99.0, 96), ModelAgreement.firstMismatch(listOf(sample(0, 16), sample(1, 96), sample(2, 216)), starts(16.0, 99.0, 216.0)))
  }

  @Test
  fun wholePixelsInViewAreNoMismatch() {
    val rows = (0..19).map { sample(it, 131 * it, 131) }
    assertNull(ModelAgreement.firstMismatch(rows, { 131.5 * it }))
  }

  @Test
  fun ignoresLeavingChildren() {
    assertNull(ModelAgreement.firstMismatch(listOf(sample(0, 16), sample(1, 500, leaving = true)), starts(16.0, 96.0)))
  }

  @Test
  fun cellsOfOneGridRowShareAStart() {
    assertNull(ModelAgreement.firstMismatch(listOf(sample(2, 216), sample(3, 216)), starts(0.0, 0.0, 216.0, 216.0)))
  }

  @Test
  fun startDriftIsZeroAtTheTopWithSlack() {
    assertEquals(0.0, ModelAgreement.startDrift(sample(0, 116), 116.0, false, 16, 16, 400, 400.0)!!, 0.0)
  }

  @Test
  fun startDriftShowsAPaddingError() {
    assertEquals(8.0, ModelAgreement.startDrift(sample(0, 116), 124.0, false, 16, 16, 400, 400.0)!!, 0.0)
  }

  @Test
  fun noStartDriftOncePositionZeroIsCut() {
    assertNull(ModelAgreement.startDrift(sample(0, 6), 16.0, false, 16, 16, 400, 1032.0))
  }

  @Test
  fun startDriftMirrorsAnInvertedList() {
    assertEquals(0.0, ModelAgreement.startDrift(sample(0, 284), 916.0, true, 16, 16, 400, 1032.0)!!, 0.0)
  }

  @Test
  fun noStartDriftWhenATallerGridRowCutsPositionZero() {
    val cell = ChildSample(0, startPx = 300, lengthPx = 80, measured = true, leaving = false, extentPx = 120)
    assertNull(ModelAgreement.startDrift(cell, 900.0, true, 0, 0, 400, 1000.0))
  }
}
