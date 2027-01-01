package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class OffsetModelConfigTest {
  @Test
  fun packsTheLengthsInTheOrderTheNativeReads() {
    val config = OffsetModelConfig(paddingStartPx = 16, separatorPx = 3f, justify = ContentJustify.Center)
    assertArrayEquals(floatArrayOf(16f, 0f, 0f, 0f, -1f, 0f, 3f, 0f, 0f, 0f, 0f, 0f, 0f), config.floats(), 0f)
  }

  @Test
  fun packsTheFlagsInTheOrderTheNativeReads() {
    val config = OffsetModelConfig(horizontal = true, inverted = true, lanes = 2, justify = ContentJustify.Center, growFooter = true)
    assertArrayEquals(intArrayOf(1, 1, 2, 0, 1, 1, 0, 0, 0, 0), config.ints())
  }

  @Test
  fun contentGrowsTravelsInTheConfigArray() {
    assertEquals(1, OffsetModelConfig(contentGrows = true).ints()[6])
    assertEquals(0, OffsetModelConfig().ints()[6])
    assertEquals(listOf(1, 1, 1), OffsetModelConfig(masonry = true, masonryInTurn = true, rightToLeft = true).ints().drop(7))
  }

  @Test
  fun anEstimateKeepsItsFractionOfAPixel() {
    assertEquals(157.5f, OffsetModelConfig.estimatePx(60.0, 2.625f), 0f)
    assertEquals(-1f, OffsetModelConfig.estimatePx(-1.0, 2.625f), 0f)
    val floats = OffsetModelConfig(estimatedPx = 157.5f, floorPx = 131.25f).floats()
    assertEquals(157.5f, floats[4], 0f)
    assertEquals(131.25f, floats[5], 0f)
  }
}
