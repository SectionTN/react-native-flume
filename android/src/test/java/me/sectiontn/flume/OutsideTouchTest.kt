package me.sectiontn.flume

import android.view.MotionEvent.ACTION_CANCEL
import android.view.MotionEvent.ACTION_DOWN
import android.view.MotionEvent.ACTION_MOVE
import android.view.MotionEvent.ACTION_UP
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OutsideTouchTest {
  private val touch = OutsideTouch()

  @Test
  fun takesEveryTouchOfTheHierarchyWhileNothingComesFromOutside() {
    assertTrue(touch.takesInside(100))
    assertTrue(touch.takesInside(900))
  }

  @Test
  fun takesAGestureFromOutsideOnceAndDropsTheCopyOfTheHierarchy() {
    assertTrue(touch.takesOutside(100, 100, ACTION_DOWN))
    assertFalse(touch.takesInside(100))
    assertTrue(touch.takesOutside(100, 116, ACTION_MOVE))
    assertFalse(touch.takesOutside(100, 116, ACTION_MOVE))
    assertTrue(touch.takesOutside(100, 132, ACTION_MOVE))
    assertTrue(touch.takesOutside(100, 132, ACTION_UP))
    assertFalse(touch.takesInside(100))
  }

  @Test
  fun takesTheNextGestureFromTheHierarchyAgain() {
    touch.takesOutside(100, 100, ACTION_DOWN)
    touch.takesOutside(100, 140, ACTION_UP)
    assertTrue(touch.takesInside(500))
  }

  @Test
  fun keepsDroppingTheRestOfAGestureThatWasCancelledFromOutside() {
    touch.takesOutside(100, 100, ACTION_DOWN)
    // Gesture handler makes its own cancel event, with times of its own.
    assertTrue(touch.takesOutside(150, 150, ACTION_CANCEL))
    assertFalse(touch.takesInside(100))
  }
}
