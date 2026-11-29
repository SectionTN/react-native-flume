package me.sectiontn.flume

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OffsetWatchTest {
  @Test
  fun aScrollThenTheSameLayoutSendsNothing() {
    val watch = OffsetWatch()
    watch.scrolled(100)
    assertFalse(watch.laidOut(100))
  }

  @Test
  fun aCorrectionSendsOneEvent() {
    val watch = OffsetWatch()
    watch.scrolled(100)
    assertTrue(watch.laidOut(124))
    assertFalse(watch.laidOut(124))
  }
}
