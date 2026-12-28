package me.sectiontn.flume

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.MotionEvent
import android.view.ViewGroup

// A container whose children are placed by the cell view from Yoga frames. What they draw past it shows, unless it clips.
open class FlumeGroup(context: Context) : ViewGroup(context) {
  private var radii = FloatArray(4)
  private var borders = FloatArray(4)
  private val inside = Path()
  private val drawn = RectF()
  private var ripple: CellRipple? = null
  private var wave: RippleDrawable? = null

  // Whether the box cuts what is inside it at the inner edge of its border.
  var clips = false
    set(value) {
      field = value
      invalidate()
    }

  init {
    clipChildren = false
  }

  // The corners and the border of the box, in pixels, as its style draws them.
  fun edge(radiiPx: FloatArray, bordersPx: FloatArray) {
    radii = radiiPx
    borders = bordersPx
    drawn.setEmpty()
    if (clips) invalidate()
    if (ripple?.borderless == false) makeWave()
  }

  fun ripple(value: CellRipple?) {
    if (value == ripple) return
    ripple = value
    makeWave()
    setWillNotDraw(value == null)
  }

  // It fills the corners of the box, which React Native's leaves square.
  private fun makeWave() {
    wave?.callback = null
    val mask = GradientDrawable().apply {
      cornerRadii = cornersOf(radii)
      setColor(Color.WHITE)
    }
    wave = ripple?.drawable(context, mask)?.also {
      it.callback = this
      it.state = drawableState
    }
    invalidate()
  }

  override fun verifyDrawable(who: Drawable) = who === wave || super.verifyDrawable(who)

  override fun drawableStateChanged() {
    super.drawableStateChanged()
    wave?.let { if (it.setState(drawableState)) invalidateDrawable(it) }
  }

  override fun drawableHotspotChanged(x: Float, y: Float) {
    super.drawableHotspotChanged(x, y)
    wave?.setHotspot(x, y)
  }

  override fun jumpDrawablesToCurrentState() {
    super.jumpDrawablesToCurrentState()
    wave?.jumpToCurrentState()
  }

  private fun drawWave(canvas: Canvas) {
    val box = box()
    wave?.setBounds(box.left.toInt(), box.top.toInt(), box.right.toInt(), box.bottom.toInt())
    wave?.draw(canvas)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (ripple?.foreground == false) drawWave(canvas)
  }

  override fun onDrawForeground(canvas: Canvas) {
    super.onDrawForeground(canvas)
    if (ripple?.foreground == true) drawWave(canvas)
  }

  // In a list Android waits 100 ms before it shows a press, to see if the finger scrolls. React Native tells it at once.
  // A touch that goes on to a touch delegate is on another view.
  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    val takes = super.onTouchEvent(event)
    if (takes && touchDelegate == null && isClickable && isEnabled && event.actionMasked == MotionEvent.ACTION_DOWN) {
      drawableHotspotChanged(event.x, event.y)
      isPressed = true
    }
    return takes
  }

  // The box itself, which for a cell can be smaller than the view.
  protected open fun box(): RectF = RectF(0f, 0f, width.toFloat(), height.toFloat())

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  // A faded box drawn in a layer of its own size would cut what is past it. React Native's View says the same.
  override fun hasOverlappingRendering() = false

  override fun dispatchDraw(canvas: Canvas) {
    if (!clips) return super.dispatchDraw(canvas)
    val box = box()
    if (box != drawn) {
      drawn.set(box)
      inside.reset()
      val inner = RectF(box.left + borders[3], box.top + borders[0], box.right - borders[1], box.bottom - borders[2])
      if (!inner.isEmpty) inside.addRoundRect(inner, BoxCorners.inside(BoxCorners.fitting(radii, box.width(), box.height()), borders), Path.Direction.CW)
    }
    val saved = canvas.save()
    canvas.clipPath(inside)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(saved)
  }
}
