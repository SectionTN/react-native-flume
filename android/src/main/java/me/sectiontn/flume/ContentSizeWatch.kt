package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// Decides when onContentSizeChange goes out: on the first layout, even at zero, then on every px change.
class ContentSizeWatch {
  private var sent: Pair<Int, Int>? = null

  fun report(widthPx: Int, heightPx: Int): Pair<Int, Int>? {
    val size = Pair(widthPx, heightPx)
    if (size == sent) return null
    sent = size
    return size
  }

  fun reset() {
    sent = null
  }
}

class FlumeContentSizeEvent(surfaceId: Int, viewTag: Int, private val widthDp: Double, private val heightDp: Double) :
  Event<FlumeContentSizeEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putDouble("width", widthDp)
    putDouble("height", heightDp)
  }

  companion object {
    const val NAME = "topContentSizeChange"
  }
}
