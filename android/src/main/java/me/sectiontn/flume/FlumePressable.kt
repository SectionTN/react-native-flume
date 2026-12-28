package me.sectiontn.flume

import android.content.Context
import android.graphics.Rect

// A pressable container: the pressed state dims it to pressedOpacity, clicks report its id to the cell.
class FlumePressable(context: Context) : FlumeGroup(context) {
  var pressId = ""
  var pressedOpacity = 0.7f
  var baseOpacity = 1f

  // Told when a finger goes down on it and when it lets go or leaves.
  var onPressed: ((Boolean) -> Unit)? = null

  // How far past its box it takes a touch on each side, in pixels.
  var slop = Rect()

  init {
    isClickable = true
    isLongClickable = true
  }

  override fun setPressed(pressed: Boolean) {
    val changes = pressed != isPressed
    super.setPressed(pressed)
    if (changes) onPressed?.invoke(pressed)
  }

  override fun drawableStateChanged() {
    super.drawableStateChanged()
    alpha = if (isPressed) baseOpacity * pressedOpacity else baseOpacity
  }
}
