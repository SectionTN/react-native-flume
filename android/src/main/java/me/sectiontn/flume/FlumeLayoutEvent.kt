package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// The x, y, width and height in dp of a node of a row the app listens to. The row is told by its key.
class FlumeLayoutEvent(
  surfaceId: Int,
  viewTag: Int,
  private val key: String,
  private val node: String,
  private val frame: FloatArray,
) : Event<FlumeLayoutEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  // Two nodes of a row are two events.
  override fun canCoalesce(): Boolean = false

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putString("key", key)
    putString("id", node)
    putDouble("x", frame[0].toDouble())
    putDouble("y", frame[1].toDouble())
    putDouble("width", frame[2].toDouble())
    putDouble("height", frame[3].toDouble())
  }

  companion object {
    const val NAME = "topCellLayout"
  }
}
