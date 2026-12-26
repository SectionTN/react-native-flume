package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// Which data row pins, -1 for none. A newer one takes the place of one JS has not read yet.
class FlumeStickyEvent(surfaceId: Int, viewTag: Int, private val index: Int, private val key: String) :
  Event<FlumeStickyEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putInt("index", index)
    putString("key", key)
  }

  companion object {
    const val NAME = "topStickyChange"
  }
}
