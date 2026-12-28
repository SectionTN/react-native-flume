package me.sectiontn.flume

import android.content.Context

// A pressable container: the pressed state dims it to pressedOpacity, presses report its id to the cell.
class FlumePressable(context: Context) : PressGroup(context) {
  var pressId = ""
  var pressedOpacity = 0.7f
  var baseOpacity = 1f

  // Whether the list listens to a long press.
  var listTakesLong: () -> Boolean = { false }

  override val pressedId: String get() = pressId
  override val takesLongNow: Boolean get() = isLongClickable && listTakesLong()

  init {
    isClickable = true
    isLongClickable = true
  }

  override fun drawableStateChanged() {
    super.drawableStateChanged()
    alpha = if (isPressed) baseOpacity * pressedOpacity else baseOpacity
  }
}
