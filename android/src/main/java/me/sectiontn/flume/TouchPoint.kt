package me.sectiontn.flume

import android.graphics.Rect
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.facebook.react.uimanager.RootViewUtil

// Where a press is, in dp: on the page as React Native counts it, and in the pressed view.
class PressPoint(val pageX: Float, val pageY: Float, val x: Float, val y: Float)

// The last touch of a list, for the presses it makes.
class TouchPoint(private val list: ViewGroup) {
  private var x = 0f
  private var y = 0f
  private var down = false
  private var endedAt: Long? = null

  fun follow(event: MotionEvent) {
    x = event.x
    y = event.y
    down = event.actionMasked != MotionEvent.ACTION_UP && event.actionMasked != MotionEvent.ACTION_CANCEL
    if (!down) endedAt = SystemClock.uptimeMillis()
  }

  // A press that no finger made, such as TalkBack's, is in the middle of the view.
  fun on(pressed: View): PressPoint {
    val density = list.resources.displayMetrics.density
    val box = Rect(0, 0, pressed.width, pressed.height)
    if (pressed.parent != null) list.offsetDescendantRectToMyCoords(pressed, box)
    val touched = down || endedAt?.let { SystemClock.uptimeMillis() - it < TOUCH_MS } == true
    val atX = if (touched) x else box.exactCenterX()
    val atY = if (touched) y else box.exactCenterY()
    val page = Rect()
    (RootViewUtil.getRootView(list) as? ViewGroup)?.offsetDescendantRectToMyCoords(list, page)
    return PressPoint((page.left + atX) / density, (page.top + atY) / density, (atX - box.left) / density, (atY - box.top) / density)
  }

  private companion object {
    // Android tells a click and the end of the pressed look a little after the finger left.
    const val TOUCH_MS = 300L
  }
}
