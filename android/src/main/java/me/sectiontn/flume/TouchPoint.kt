package me.sectiontn.flume

import android.graphics.Rect
import android.graphics.RectF
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.facebook.react.uimanager.RootViewUtil

// Where a press is, in dp: on the page and in the view it counts from, both as React Native says them.
class PressPoint(val pageX: Float, val pageY: Float, val x: Float, val y: Float)

// The last touch of a list, for the presses it makes.
class TouchPoint(private val list: ViewGroup) {
  private var x = 0f
  private var y = 0f
  private var down = false
  private var endedAt: Long? = null

  fun follow(event: MotionEvent) {
    val canceled = event.actionMasked == MotionEvent.ACTION_CANCEL
    // Android makes a cancel by itself, at 0 and 0.
    if (!canceled) {
      x = event.x
      y = event.y
    }
    down = !canceled && event.actionMasked != MotionEvent.ACTION_UP
    if (!down) endedAt = SystemClock.uptimeMillis()
  }

  // innermost takes a point of the pressed view into the one it counts from, null for the pressed view itself. A press that no finger
  // made, such as TalkBack's, is in the middle of the pressed view.
  fun on(pressed: View, innermost: (x: Float, y: Float) -> FloatArray?): PressPoint {
    val density = list.resources.displayMetrics.density
    val onList = floatArrayOf(x, y)
    val inside = floatArrayOf(x, y)
    val recent = down || endedAt?.let { SystemClock.uptimeMillis() - it < TOUCH_MS } == true
    val touched = recent && CellTransform.intoDrawn(pressed, list, inside)
    if (!touched) {
      inside[0] = pressed.width / 2f
      inside[1] = pressed.height / 2f
      val box = RectF(0f, 0f, pressed.width.toFloat(), pressed.height.toFloat())
      CellTransform.toAncestor(pressed, list, box)
      onList[0] = box.centerX()
      onList[1] = box.centerY()
    }
    val page = Rect()
    (RootViewUtil.getRootView(list) as? ViewGroup)?.offsetDescendantRectToMyCoords(list, page)
    val own = floatArrayOf(inside[0] / density, inside[1] / density)
    val at = if (touched) innermost(own[0], own[1]) ?: own else own
    return PressPoint((page.left + onList[0]) / density, (page.top + onList[1]) / density, at[0], at[1])
  }

  private companion object {
    // Android tells a click and the end of the pressed look a little after the finger left.
    const val TOUCH_MS = 300L
  }
}
