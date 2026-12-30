package me.sectiontn.flume

import android.view.MotionEvent.ACTION_CANCEL
import android.view.MotionEvent.ACTION_DOWN
import android.view.MotionEvent.ACTION_MOVE
import android.view.MotionEvent.ACTION_POINTER_UP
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
    assertTrue(touch.takesOutside(100, 100, ACTION_DOWN, 0))
    assertFalse(touch.takesInside(100))
    assertTrue(touch.takesOutside(100, 116, ACTION_MOVE, 0))
    assertFalse(touch.takesOutside(100, 116, ACTION_MOVE, 0))
    assertTrue(touch.takesOutside(100, 132, ACTION_MOVE, 0))
    assertTrue(touch.takesOutside(100, 132, ACTION_UP, 0))
    assertFalse(touch.takesInside(100))
  }

  @Test
  fun takesTheNextGestureFromTheHierarchyAgain() {
    touch.takesOutside(100, 100, ACTION_DOWN, 0)
    touch.takesOutside(100, 140, ACTION_UP, 0)
    assertTrue(touch.takesInside(500))
  }

  @Test
  fun keepsDroppingTheRestOfAGestureThatWasCancelledFromOutside() {
    touch.takesOutside(100, 100, ACTION_DOWN, 0)
    // Gesture handler makes its own cancel event, with times of its own.
    assertTrue(touch.takesOutside(150, 150, ACTION_CANCEL, 0))
    assertFalse(touch.takesInside(100))
  }

  @Test
  fun takesTwoFingersThatLiftAtTheSameMoment() {
    touch.takesOutside(100, 100, ACTION_DOWN, 0)
    assertTrue(touch.takesOutside(100, 200, ACTION_POINTER_UP, 1))
    assertTrue(touch.takesOutside(100, 200, ACTION_POINTER_UP, 2))
    assertFalse(touch.takesOutside(100, 200, ACTION_POINTER_UP, 2))
  }
}
