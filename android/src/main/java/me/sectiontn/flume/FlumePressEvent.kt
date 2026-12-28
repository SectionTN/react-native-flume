package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// In and Out tell when a finger goes down on a pressable and when it lets go or leaves it, for a list that listens.
enum class PressKind(val eventName: String, val registration: String) {
  PRESS("topCellPress", "onCellPress"),
  LONG("topCellLongPress", "onCellLongPress"),
  IN("topCellPressIn", "onCellPressIn"),
  OUT("topCellPressOut", "onCellPressOut"),
}

// Carries the row index, its key, the pressable id, "" for the cell itself, where the finger is, and whether its press comes right after
// this one.
class FlumePressEvent(
  surfaceId: Int,
  viewTag: Int,
  private val kind: PressKind,
  private val index: Int,
  private val key: String,
  private val id: String?,
  private val at: PressPoint,
  private val pressNext: Boolean,
) : Event<FlumePressEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = kind.eventName

  // An In and the Out right after it are two events.
  override fun canCoalesce(): Boolean = false

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putInt("index", index)
    putString("key", key)
    putString("id", id ?: "")
    putDouble("pageX", at.pageX.toDouble())
    putDouble("pageY", at.pageY.toDouble())
    putDouble("locationX", at.x.toDouble())
    putDouble("locationY", at.y.toDouble())
    putBoolean("pressNext", pressNext)
  }
}
