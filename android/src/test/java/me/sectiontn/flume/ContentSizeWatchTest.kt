package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ContentSizeWatchTest {
  @Test
  fun firstReportIsSentEvenAtZero() {
    assertEquals(Pair(1080, 0), ContentSizeWatch().report(1080, 0))
  }

  @Test
  fun anUnchangedSizeIsNotSentAgain() {
    val watch = ContentSizeWatch()
    watch.report(1080, 3150)
    assertNull(watch.report(1080, 3150))
  }

  @Test
  fun aOnePxChangeIsSent() {
    val watch = ContentSizeWatch()
    watch.report(1080, 3150)
    assertEquals(Pair(1080, 3151), watch.report(1080, 3151))
  }

  @Test
  fun resetSendsTheNextSizeAgain() {
    val watch = ContentSizeWatch()
    watch.report(1080, 3150)
    watch.reset()
    assertEquals(Pair(1080, 3150), watch.report(1080, 3150))
  }
}
