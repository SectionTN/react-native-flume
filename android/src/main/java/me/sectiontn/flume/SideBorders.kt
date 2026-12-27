package me.sectiontn.flume

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

// A border that differs by side, over the box it belongs to. The arrays are top, right, bottom and left, and the radii start
// at the top left. Android's own shapes only have a border around the whole box.
class SideBorders(
  private val box: Drawable?,
  private val colors: IntArray,
  widthsPx: FloatArray,
  private val radiiPx: FloatArray,
) : Drawable() {
  // Whole pixels, as a border around the whole box has, and never less than one.
  private val widths = FloatArray(4) { if (widthsPx[it] > 0f) max(1f, round(widthsPx[it])) else 0f }
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val ring = Path()
  private val shares = Array(4) { Path() }
  private val sides = (0..3).filter { widths[it] > 0f }
  private val oneColor = sides.all { colors[it] == colors[sides.first()] }

  override fun onBoundsChange(bounds: Rect) {
    box?.bounds = bounds
    val outer = RectF(bounds)
    val inner = RectF(outer.left + widths[3], outer.top + widths[0], outer.right - widths[1], outer.bottom - widths[2])
    // All corners shrink together until two of them fit on a side, as the box under it draws them.
    val fits = (0..3).minOf {
      val both = radiiPx[it] + radiiPx[(it + 1) % 4]
      if (both > 0f) min(1f, (if (it % 2 == 0) outer.width() else outer.height()) / both) else 1f
    }
    val radii = FloatArray(4) { radiiPx[it] * fits }
    ring.reset()
    ring.fillType = Path.FillType.EVEN_ODD
    ring.addRoundRect(outer, cornersOf(radii), Path.Direction.CW)
    // Inside, a corner is rounder along the thinner of its two sides, as in CSS.
    if (inner.width() > 0f && inner.height() > 0f) ring.addRoundRect(inner, innerCorners(radii), Path.Direction.CW)
    share(outer)
  }

  // Two sides meet along the line from the outer corner through the inner one, which goes on into the curve of a round corner.
  private fun share(box: RectF) {
    val (top, right, bottom, left) = widths.toList()
    // How deep the share of a side goes, as a part of its width: to the share across from it, or to where the lines at its ends
    // meet. A box of nothing but borders is how a triangle is drawn.
    fun deep(width: Float, opposite: Float, across: Float, along: Float, besides: Float) =
      if (width == 0f) 0f else min(across / (width + opposite), if (besides > 0f) along / besides else Float.MAX_VALUE)
    val t = deep(top, bottom, box.height(), box.width(), left + right)
    val r = deep(right, left, box.width(), box.height(), top + bottom)
    val b = deep(bottom, top, box.height(), box.width(), left + right)
    val l = deep(left, right, box.width(), box.height(), top + bottom)
    shares[0].quad(box.left, box.top, box.right, box.top, box.right - right * t, box.top + top * t, box.left + left * t, box.top + top * t)
    shares[1].quad(box.right, box.top, box.right, box.bottom, box.right - right * r, box.bottom - bottom * r, box.right - right * r, box.top + top * r)
    shares[2].quad(box.right, box.bottom, box.left, box.bottom, box.left + left * b, box.bottom - bottom * b, box.right - right * b, box.bottom - bottom * b)
    shares[3].quad(box.left, box.bottom, box.left, box.top, box.left + left * l, box.top + top * l, box.left + left * l, box.bottom - bottom * l)
  }

  private fun innerCorners(radii: FloatArray): FloatArray {
    // Each corner as x and y, less the width of the side it runs into.
    val besides = intArrayOf(3, 0, 1, 0, 1, 2, 3, 2)
    return FloatArray(8) { max(0f, radii[it / 2] - widths[besides[it]]) }
  }

  private fun Path.quad(vararg at: Float) {
    reset()
    moveTo(at[0], at[1])
    for (i in 2 until at.size step 2) lineTo(at[i], at[i + 1])
    close()
  }

  override fun draw(canvas: Canvas) {
    box?.draw(canvas)
    if (sides.isEmpty()) return
    if (oneColor) {
      paint.color = colors[sides.first()]
      canvas.drawPath(ring, paint)
      return
    }
    for (side in sides) {
      canvas.save()
      canvas.clipPath(shares[side])
      paint.color = colors[side]
      canvas.drawPath(ring, paint)
      canvas.restore()
    }
  }

  override fun getOutline(outline: Outline) {
    if (box != null) box.getOutline(outline) else super.getOutline(outline)
  }

  override fun setAlpha(alpha: Int) = Unit

  override fun setColorFilter(filter: ColorFilter?) = Unit

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}
