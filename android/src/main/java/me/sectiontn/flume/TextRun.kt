package me.sectiontn.flume

import android.text.TextPaint
import android.text.style.MetricAffectingSpan

// A part of a text that looks different from the text around it. Its spec is the whole text's with the part's own look.
class TextRun(val start: Int, val end: Int, val color: Int, val background: Int, val spec: TextSpec) {
  companion object {
    fun of(text: TextSpec): List<TextRun> = text.runs.orEmpty().split(RUN_END).filter { it.isNotEmpty() }.map { run ->
      val field = run.split(FIELD_END)
      TextRun(
        start = field[0].toInt(),
        end = field[1].toInt(),
        color = field[7].toLong().toInt(),
        background = field[8].toLong().toInt(),
        spec = text.copy(
          fontSizeDp = field[2].toFloat(),
          fontWeight = field[3].toInt(),
          italic = field[4] == "1",
          letterSpacingDp = field[5].toFloat(),
          decoration = field[6].toInt(),
          lineHeightDp = field[9].toFloat(),
          allowFontScaling = field[10] == "1",
          fontFamily = field[11].ifEmpty { null },
          runs = null,
        ),
      )
    }

    private const val FIELD_END = '\u001f'
    private const val RUN_END = '\u001e'
  }
}

// Draws and measures a part with the paint a whole text of its look has.
class TextRunSpan(private val look: TextPaint, private val color: Int, private val background: Int) : MetricAffectingSpan() {
  override fun updateMeasureState(paint: TextPaint) {
    paint.textSize = look.textSize
    paint.typeface = look.typeface
    paint.letterSpacing = look.letterSpacing
    paint.isSubpixelText = look.isSubpixelText
    paint.isLinearText = look.isLinearText
  }

  override fun updateDrawState(paint: TextPaint) {
    updateMeasureState(paint)
    paint.color = color
    paint.bgColor = background
    paint.isUnderlineText = look.isUnderlineText
    paint.isStrikeThruText = look.isStrikeThruText
  }
}
