package me.sectiontn.flume

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.text.StaticLayout
import android.view.View

class FlumeTextView(context: Context) : View(context) {
  private var layout: StaticLayout? = null
  private var color = Color.BLACK
  private var insetLeft = 0f
  private var insetTop = 0f
  private var insetRight = 0f
  private var side = 0f

  // The insets are the text node's padding plus border; Yoga's frame is the border box.
  fun set(layout: StaticLayout, side: Float, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float) {
    this.layout = layout
    this.side = side
    this.color = color
    insetLeft = insetLeftPx
    insetTop = insetTopPx
    insetRight = insetRightPx
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val current = layout ?: return
    current.paint.color = color
    canvas.save()
    // The text is laid out in the width its row offered, and this view is only as wide as the text.
    val unused = width - insetLeft - insetRight - current.width
    canvas.translate(insetLeft + unused * side, insetTop)
    current.draw(canvas)
    canvas.restore()
  }
}
