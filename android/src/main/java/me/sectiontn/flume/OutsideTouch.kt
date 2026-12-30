package me.sectiontn.flume

import android.view.MotionEvent

// Gesture handler's Native gesture hands its touches straight to the list's view, before the view hierarchy brings the same ones.
// The list takes each touch once: from outside for a gesture that began there, else from the hierarchy.
class OutsideTouch {
  private var gesture = NONE
  private var lastTime = NONE
  private var lastAction = -1

  fun takesInside(downTime: Long): Boolean = downTime != gesture

  // False for the touch that was just taken, which gesture handler sends again once the list drags.
  fun takesOutside(downTime: Long, eventTime: Long, action: Int): Boolean {
    if (action == MotionEvent.ACTION_DOWN) gesture = downTime
    if (eventTime == lastTime && action == lastAction) return false
    lastTime = eventTime
    lastAction = action
    return true
  }

  private companion object {
    const val NONE = -1L
  }
}
