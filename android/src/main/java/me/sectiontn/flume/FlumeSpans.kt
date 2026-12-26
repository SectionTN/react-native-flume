package me.sectiontn.flume

import android.graphics.Paint
import android.text.style.LineHeightSpan
import kotlin.math.ceil
import kotlin.math.floor

// <Text>'s line height: the font's own height grows or shrinks by the same amount above and below, and only the first and
// last lines change where the text starts and ends.
class FlumeLineHeightSpan(private val heightPx: Int) : LineHeightSpan {
  override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
    val leading = heightPx - (-fm.ascent + fm.descent)
    fm.ascent -= ceil(leading / 2f).toInt()
    fm.descent += floor(leading / 2f).toInt()
    if (start == 0) fm.top = fm.ascent
    if (end == text.length) fm.bottom = fm.descent
  }
}
