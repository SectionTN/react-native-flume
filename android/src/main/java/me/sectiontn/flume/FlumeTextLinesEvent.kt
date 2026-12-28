package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// The lines of a text of a row the app listens to, as FlumeTextMeasurer.lines gives them. The row is told by its key.
class FlumeTextLinesEvent(
  surfaceId: Int,
  viewTag: Int,
  private val key: String,
  private val node: String,
  private val lines: FloatArray,
) : Event<FlumeTextLinesEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  // Two texts of a row are two events.
  override fun canCoalesce(): Boolean = false

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putString("key", key)
    putString("id", node)
    putArray("lines", Arguments.createArray().apply { lines.forEach { pushDouble(it.toDouble()) } })
  }

  companion object {
    const val NAME = "topCellTextLines"
  }
}
