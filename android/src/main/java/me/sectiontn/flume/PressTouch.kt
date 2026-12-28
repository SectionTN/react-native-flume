package me.sectiontn.flume

import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import kotlin.math.max

// React Native's props of a pressable, as cpp/core/Press.h has them, with its defaults. The retention is top, right, bottom and left, in
// pixels here, and the delays are delayIn, delayOut, delayLong and least.
class PressRules(val retention: FloatArray, val delays: IntArray) {
  companion object {
    fun usual(density: Float) = PressRules(floatArrayOf(20 * density, 20 * density, 30 * density, 20 * density), intArrayOf(0, 0, -1, 130))
  }
}

// What happened to a pressable. Without a place it had no finger, such as a press of TalkBack.
class PressNews(val id: String?, val kind: PressKind, val view: View, val at: PressPoint? = null, val pressNext: Boolean = false)

// Follows one finger on a view that takes presses. cpp/core/Press.h has the rules.
class PressTouch(private val view: View, private val host: Host) {
  interface Host {
    // Whether it takes a long press and somebody listens to one, which can change under the finger.
    val takesLongNow: Boolean

    // Whether a finger there still presses the view, in its pixels.
    fun holds(x: Float, y: Float): Boolean

    // Where the finger is now, for the news of it.
    fun placeNow(): PressPoint?

    // pressNext is on an Out whose press comes right after it.
    fun told(kind: PressKind, at: PressPoint?, pressNext: Boolean)
  }

  private var state: ByteArray? = null
  private var place: PressPoint? = null
  private var inside = false
  var isDown = false
    private set

  private val wake = Runnable { step(WAKE, SystemClock.uptimeMillis()) }

  fun follow(event: MotionEvent, rules: PressRules) {
    val density = view.resources.displayMetrics.density
    val x = event.x / density
    val y = event.y / density
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        val press = state ?: FlumeJni.newPress().also { state = it }
        // The user can ask Android for a longer one than React Native's.
        val longAfter = max(LONG_PRESS_MS, ViewConfiguration.getLongPressTimeout())
        // One that ends here has its own place.
        drop()
        place = host.placeNow()
        inside = true
        isDown = true
        tell(FlumeJni.pressDown(press, rules.delays, longAfter, x, y, event.eventTime))
      }
      MotionEvent.ACTION_MOVE -> {
        if (!isDown) return
        val now = host.holds(event.x, event.y)
        if (now != inside) place = host.placeNow()
        inside = now
        step(MOVE, event.eventTime, x, y)
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        if (!isDown) return
        isDown = false
        if (inside) place = host.placeNow()
        step(if (event.actionMasked == MotionEvent.ACTION_UP) UP else CANCEL, event.eventTime)
      }
    }
  }

  // The view is gone or another row's, so its press ends now.
  fun drop() {
    if (state == null) return
    isDown = false
    step(DROP, 0)
  }

  private fun step(what: Int, now: Long, x: Float = 0f, y: Float = 0f) {
    tell(FlumeJni.pressStep(state ?: return, what, inside, host.takesLongNow, x, y, now))
  }

  // The steps in the low bits, first one lowest, and above them when the next one comes without the finger.
  private fun tell(told: Long) {
    view.removeCallbacks(wake)
    val next = told shr STEP_BITS * STEPS
    if (next >= 0) view.postDelayed(wake, max(0, next - SystemClock.uptimeMillis()))
    var steps = (told and ((1L shl STEP_BITS * STEPS) - 1)).toInt()
    while (steps != 0) {
      val kind = KINDS[(steps and STEP_MASK) - 1]
      steps = steps shr STEP_BITS
      if (kind == PressKind.LONG && !host.takesLongNow) continue
      host.told(kind, place, kind == PressKind.OUT && steps and STEP_MASK == PRESS_STEP)
    }
  }

  private companion object {
    const val LONG_PRESS_MS = 500

    // As FlumeJni.cpp reads them.
    const val MOVE = 0
    const val UP = 1
    const val CANCEL = 2
    const val WAKE = 3
    const val DROP = 4

    const val STEP_BITS = 3
    const val STEP_MASK = (1 shl STEP_BITS) - 1
    const val STEPS = 4

    // In the order of PressStep.
    val KINDS = arrayOf(PressKind.IN, PressKind.OUT, PressKind.PRESS, PressKind.LONG)
    const val PRESS_STEP = 3
  }
}
