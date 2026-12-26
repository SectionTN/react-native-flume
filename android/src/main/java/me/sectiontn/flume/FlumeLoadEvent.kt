package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// Sent once per list, when every row on screen has its content.
class FlumeLoadEvent(surfaceId: Int, viewTag: Int, private val timeMs: Double) : Event<FlumeLoadEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  override fun getEventData(): WritableMap = Arguments.createMap().apply { putDouble("time", timeMs) }

  companion object {
    const val NAME = "topListLoad"
  }
}
