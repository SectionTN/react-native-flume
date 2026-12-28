package me.sectiontn.flume

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Rect
import android.view.MotionEvent
import android.view.View

// A box that takes presses: a pressable in a row, or the row itself. A key and TalkBack press it as they do any view of Android.
abstract class PressGroup(context: Context) : FlumeGroup(context), PressTouch.Host {
  var onPress: ((PressNews) -> Unit)? = null

  // Where the last touch is in one of its views, for the news of a press.
  var placeOf: ((id: String?, view: View) -> PressPoint?)? = null

  // The id its presses have, null for a row without one.
  protected abstract val pressedId: String?

  // How far past its box it takes a touch on each side, in pixels.
  var slop = Rect()
  var rules = PressRules.usual(resources.displayMetrics.density)

  private val touch = PressTouch(this, this)
  private var at: PressPoint? = null
  private var pressNext = false

  // From its In to its Out.
  private var active = false

  init {
    setOnClickListener { tell(PressKind.PRESS) }
    setOnLongClickListener {
      if (takesLongNow) tell(PressKind.LONG)
      takesLongNow
    }
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (touchDelegate?.onTouchEvent(event) == true) return true
    if (!isEnabled || !(isClickable || isLongClickable || touch.isDown)) return super.onTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_DOWN || event.actionMasked == MotionEvent.ACTION_MOVE) drawableHotspotChanged(event.x, event.y)
    touch.follow(event, rules)
    return true
  }

  override fun holds(x: Float, y: Float): Boolean {
    val (top, right, bottom, left) = rules.retention
    return x > -slop.left - left && x < width + slop.right + right && y > -slop.top - top && y < height + slop.bottom + bottom
  }

  override fun placeNow(): PressPoint? = placeOf?.invoke(pressedId, this)

  override fun told(kind: PressKind, at: PressPoint?, pressNext: Boolean) {
    this.at = at
    this.pressNext = pressNext
    active = if (kind == PressKind.IN) true else active && kind != PressKind.OUT
    when (kind) {
      PressKind.IN -> isPressed = true
      PressKind.OUT -> isPressed = false
      PressKind.PRESS -> performClick()
      PressKind.LONG -> performLongClick()
    }
    this.at = null
    this.pressNext = false
  }

  // Android ends the look of what is inside a box with the one of the box, also under another finger.
  override fun setPressed(pressed: Boolean) {
    if (!pressed && active) return
    val changes = pressed != isPressed
    super.setPressed(pressed)
    if (changes) tell(if (pressed) PressKind.IN else PressKind.OUT)
  }

  private fun tell(kind: PressKind) {
    onPress?.invoke(PressNews(pressedId, kind, this, at, pressNext))
  }

  // Before it shows something else, or nothing.
  fun endPress() = touch.drop()

  override fun onDetachedFromWindow() {
    endPress()
    super.onDetachedFromWindow()
  }
}
