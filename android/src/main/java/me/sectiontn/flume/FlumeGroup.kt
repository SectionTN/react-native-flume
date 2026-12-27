package me.sectiontn.flume

import android.content.Context
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.RectF
import android.view.ViewGroup

// A container whose children are placed by the cell view from Yoga frames. What they draw past it shows, unless it clips.
open class FlumeGroup(context: Context) : ViewGroup(context) {
  private var radii = FloatArray(4)
  private var borders = FloatArray(4)
  private val inside = Path()
  private val drawn = RectF()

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
