package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event
import kotlin.math.abs

// A list without a height asks its parent for its content's length, in dp.
object ContentFit {
  private const val TOLERANCE = 0.5

  // Whether asking for another length can change the list's frame.
  fun changed(asked: Double, content: Double, frame: Double): Boolean = when {
    abs(content - asked) <= TOLERANCE -> false
    content > frame -> frame >= asked - TOLERANCE
    else -> frame <= asked + TOLERANCE
  }
}

class FlumeFitLengthEvent(surfaceId: Int, viewTag: Int, private val lengthDp: Double) :
  Event<FlumeFitLengthEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  override fun getEventData(): WritableMap = Arguments.createMap().apply { putDouble("length", lengthDp) }

  companion object {
    const val NAME = "topFitLength"
  }
}
