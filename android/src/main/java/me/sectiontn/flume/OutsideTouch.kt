package me.sectiontn.flume

import android.view.MotionEvent

// Gesture handler's Native gesture hands its touches straight to the list's view, before the view hierarchy brings the same ones.
// The list takes each touch once: from outside for a gesture that began there, else from the hierarchy.
class OutsideTouch {
  private var gesture = NONE
  private var lastTime = NONE
  private var lastAction = -1
  private var lastPointer = -1

  fun takesInside(downTime: Long): Boolean = downTime != gesture

  // False for the touch that was just taken, which gesture handler sends again once the list drags.
  fun takesOutside(downTime: Long, eventTime: Long, action: Int, pointerId: Int): Boolean {
    if (action == MotionEvent.ACTION_DOWN) gesture = downTime
    // Two fingers can lift at the same moment.
    if (eventTime == lastTime && action == lastAction && pointerId == lastPointer) return false
    lastTime = eventTime
    lastAction = action
    lastPointer = pointerId
    return true
  }

  private companion object {
    const val NONE = -1L
  }
}
