package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class BoxCornersTest {
  @Test
  fun cornersShrinkTogetherUntilTheyFit() {
    assertArrayEquals(floatArrayOf(10f, 10f, 10f, 10f), BoxCorners.fitting(FloatArray(4) { 10f }, 60f, 28f), 0f)
    assertArrayEquals(floatArrayOf(14f, 14f, 14f, 14f), BoxCorners.fitting(FloatArray(4) { 40f }, 60f, 28f), 0f)
  }

  @Test
  fun theInsideOfABorderIsRounderAlongItsThinnerSide() {
    val inside = BoxCorners.inside(floatArrayOf(10f, 10f, 2f, 0f), floatArrayOf(4f, 0f, 6f, 0f))
    assertArrayEquals(floatArrayOf(10f, 6f, 10f, 6f, 2f, 0f, 0f, 0f), inside, 0f)
  }
}
