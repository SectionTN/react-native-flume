package me.sectiontn.flume

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.text.StaticLayout
import android.view.View
import kotlin.math.floor
import kotlin.math.max

class FlumeTextView(context: Context) : View(context) {
  // A drawn text says nothing by itself. It reads as the cell's label, or as its words without one, and its state.
  var words: String? = null
    set(value) {
      field = value
      describe()
    }
  private var label: String? = null
  private var access: CellAccess? = null

  fun say(label: String?, access: CellAccess) {
    this.label = label
    this.access = access
    describe()
  }

  private fun describe() {
    val said = label ?: words
    contentDescription = access?.described(said, context) ?: said
  }

  private var layout: StaticLayout? = null
  private var color = Color.BLACK
  private var insetLeft = 0f
  private var insetTop = 0f
  private var insetRight = 0f
  private var side = 0f

  // The insets are the text node's padding plus border, in whole pixels as in <Text>. Yoga's frame is the border box.
  fun set(layout: StaticLayout, side: Float, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float) {
    this.layout = layout
    this.side = side
    this.color = color
    insetLeft = floor(insetLeftPx)
    insetTop = floor(insetTopPx)
    insetRight = floor(insetRightPx)
    invalidate()
  }

  private var place = 0
  private var insetBottom = 0f

  // Where the text sits in a box taller than it: the top, the middle or the bottom.
  fun place(place: Int, insetBottomPx: Float) {
    this.place = place
    insetBottom = floor(insetBottomPx)
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    // Its box cuts a text, as React Native's does, and the box around it does not.
    canvas.clipRect(0, 0, width, height)
    val current = layout ?: return
    current.paint.color = color
    canvas.save()
    // The text is laid out in the width its row offered, and this view is only as wide as the text.
    val unused = width - insetLeft - insetRight - current.width
    val below = max(0f, height - insetTop - insetBottom - current.height)
    canvas.translate(insetLeft + unused * side, insetTop + floor(below * place / 2))
    current.draw(canvas)
    canvas.restore()
  }
}
