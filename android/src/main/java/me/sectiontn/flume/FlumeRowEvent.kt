package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// Which data row pins, -1 for none, or is the first in view. A newer one takes the place of one JS has not read yet.
class FlumeRowEvent(surfaceId: Int, viewTag: Int, private val name: String, private val index: Int, private val key: String) :
  Event<FlumeRowEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = name

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putInt("index", index)
    putString("key", key)
  }

  companion object {
    const val STICKY = "topStickyChange"
    const val FIRST_VISIBLE = "topFirstVisibleChange"
  }
}
