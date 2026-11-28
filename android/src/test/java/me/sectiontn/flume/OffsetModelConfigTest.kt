package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Test

class OffsetModelConfigTest {
  @Test
  fun packsTheLengthsInTheOrderTheNativeReads() {
    val config = OffsetModelConfig(paddingStartPx = 16, separatorPx = 3, justify = ContentJustify.Center)
    assertArrayEquals(floatArrayOf(16f, 0f, 0f, 0f, -1f, 0f, 3f, 0f, 0f, 0f, 0f, 0f), config.floats(), 0f)
  }

  @Test
  fun packsTheFlagsInTheOrderTheNativeReads() {
    val config = OffsetModelConfig(horizontal = true, inverted = true, lanes = 2, justify = ContentJustify.Center, growFooter = true)
    assertArrayEquals(intArrayOf(1, 1, 2, 0, 1, 1), config.ints())
  }
}
