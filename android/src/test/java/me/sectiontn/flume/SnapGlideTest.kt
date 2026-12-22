package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapGlideTest {
  @Test
  fun aSnapLeavesAtTheFingersSpeedAndEndsOnItsPoint() {
    val glide = SnapGlide()
    glide.aim(distancePx = 1000, velocityPxPerMs = 4f, durationMs = 300, nowMs = 50L)
    assertEquals(4f, glide.velocityPxPerMs(50L), 0.01f)
    assertEquals(0f, glide.velocityPxPerMs(350L), 0.01f)
    assertEquals(1000, glide.remainingPx(50L))
    assertEquals(0, glide.remainingPx(350L))
    assertEquals(200, glide.remainingMs(150L))
    assertEquals(0, glide.remainingMs(900L))
  }

  @Test
  fun aSnapNeverPassesItsPoint() {
    val glide = SnapGlide()
    // The fastest a snap leaves its duration for, three times the distance over the time.
    glide.aim(distancePx = -600, velocityPxPerMs = -6f, durationMs = 300, nowMs = 0L)
    val left = (0..300 step 10).map { glide.remainingPx(it.toLong()) }
    assertTrue("$left", left.zipWithNext().all { (before, after) -> after >= before } && left.all { it <= 0 })
  }

  @Test
  fun aFingerFasterThanItsWayLeavesAtTheMostTheCurveCanTake() {
    val glide = SnapGlide()
    glide.aim(distancePx = 300, velocityPxPerMs = 9f, durationMs = 300, nowMs = 0L)
    assertEquals(3f, glide.velocityPxPerMs(0L), 0.01f)
    assertTrue((0..300 step 10).all { glide.remainingPx(it.toLong()) in 0..300 })
  }

  @Test
  fun theSpeedOnTheWayIsTheOneTheListMovesAt() {
    val glide = SnapGlide()
    glide.aim(distancePx = 90000, velocityPxPerMs = 400f, durationMs = 300, nowMs = 0L)
    for (at in listOf(60L, 150L, 240L)) {
      val moved = (glide.remainingPx(at - 1) - glide.remainingPx(at + 1)) / 2f
      assertEquals(moved, glide.velocityPxPerMs(at), 2f)
    }
  }

  @Test
  fun aSnapBackDoesNotRunOnWithTheFingerFirst() {
    val glide = SnapGlide()
    glide.aim(distancePx = -200, velocityPxPerMs = 2f, durationMs = 250, nowMs = 0L)
    assertEquals(0f, glide.velocityPxPerMs(0L), 0.01f)
    assertTrue(glide.remainingPx(50L) in -199..-1)
  }

  @Test
  fun aSnapTakesTheFlingsTimeUnlessTheFingerIsFasterThanThat() {
    assertEquals(250, SnapTiming.durationMs(300, 0f, flingMs = 0, oneStep = false))
    assertEquals(900, SnapTiming.durationMs(2000, 3f, flingMs = 900, oneStep = false))
    assertEquals(250, SnapTiming.durationMs(300, 0.6f, flingMs = 180, oneStep = false))
    // 100 px at 3 px per ms: a longer glide would have to pass the point and come back.
    assertEquals(100, SnapTiming.durationMs(100, 3f, flingMs = 900, oneStep = false))
    assertEquals(250, SnapTiming.durationMs(-300, 3f, flingMs = 900, oneStep = false))
  }

  @Test
  fun aPageTurnsInAPagersTime() {
    assertEquals(300, SnapTiming.durationMs(2000, 1f, flingMs = 700, oneStep = true))
    assertEquals(150, SnapTiming.durationMs(400, 8f, flingMs = 1500, oneStep = true))
  }
}
