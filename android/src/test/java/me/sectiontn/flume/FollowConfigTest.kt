package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class FollowConfigTest {
  @Test
  fun packsTheThresholdsInTheOrderTheNativeReads() {
    assertArrayEquals(doubleArrayOf(0.2, 26.25), FollowConfig(thresholdViewports = 0.2, thresholdPx = 26.25).thresholds(), 0.0)
  }

  @Test
  fun packsEachFlagAtTheIndexTheNativeReads() {
    val none = FollowConfig(onData = false, onItemLayout = false, onComponentLayout = false, onViewport = false)
    val each = listOf(
      none.copy(enabled = true), none.copy(animateAppend = true), none.copy(onData = true), none.copy(appendOnly = true),
      none.copy(onItemLayout = true), none.copy(onComponentLayout = true), none.copy(onViewport = true),
    )
    assertArrayEquals(IntArray(7), none.flags())
    each.forEachIndexed { index, config -> assertArrayEquals(IntArray(7) { if (it == index) 1 else 0 }, config.flags()) }
  }

  @Test
  fun aPointsThresholdCrossesInPx() {
    assertEquals(26.25, FollowConfig.thresholdPx(10.0, 2.625f), 0.0)
    assertEquals(-1.0, FollowConfig.thresholdPx(-1.0, 2.625f), 0.0)
  }

  @Test
  fun triggersKeepTheOrderOfTheCore() {
    assertEquals(listOf("Data", "Append", "ItemLayout", "ComponentLayout", "Viewport"), FollowTrigger.entries.map { it.name })
  }
}
