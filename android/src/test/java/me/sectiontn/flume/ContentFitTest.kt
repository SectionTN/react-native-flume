package me.sectiontn.flume

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ContentFitTest {
  @Test fun aListAsLongAsItAskedForFollowsItsContent() {
    assertTrue(ContentFit.changed(600.0, 432.0, 600.0))
    assertTrue(ContentFit.changed(432.0, 600.0, 432.0))
  }

  @Test fun aListItsParentKeepsShortReportsOnlyContentThatFitsInside() {
    assertFalse(ContentFit.changed(5000.0, 5400.0, 800.0))
    assertTrue(ContentFit.changed(5000.0, 300.0, 800.0))
  }

  @Test fun aListItsParentStretchesReportsOnlyLongerContent() {
    assertFalse(ContentFit.changed(200.0, 300.0, 800.0))
    assertTrue(ContentFit.changed(200.0, 900.0, 800.0))
  }

  @Test fun aRoundingDifferenceIsNotAChange() = assertFalse(ContentFit.changed(432.0, 432.3, 432.0))
}
