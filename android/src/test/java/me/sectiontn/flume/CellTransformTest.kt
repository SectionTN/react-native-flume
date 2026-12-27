package me.sectiontn.flume

import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CellTransformTest {
  private fun flat(a: Float, b: Float, c: Float, d: Float) = floatArrayOf(a, b, 0f, 0f, c, d, 0f, 0f, 0f, 0f, 1f, 0f, 3f, 4f, 0f, 1f)

  @Test
  fun aTurnedAndScaledBoxIsNotSkewed() {
    val angle = 0.7f
    assertFalse(CellTransform.isSkewed(flat(2 * cos(angle), 2 * sin(angle), -3 * sin(angle), 3 * cos(angle))))
    assertFalse(CellTransform.isSkewed(flat(-1f, 0f, 0f, 1f)))
  }

  @Test
  fun aFlatMatrixWhoseAxesLeanIsSkewed() {
    assertTrue(CellTransform.isSkewed(flat(1f, 0f, 0.5f, 1f)))
    // Out of the plane of the screen the view's own properties draw it.
    assertFalse(CellTransform.isSkewed(flat(1f, 0f, 0.5f, 1f).also { it[11] = -0.01f }))
  }
}
