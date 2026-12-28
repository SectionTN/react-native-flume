package me.sectiontn.flume

import android.content.Context
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.TextUtils
import android.util.LruCache
import android.util.TypedValue
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.common.assets.ReactFontManager
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// Builds the StaticLayout that is both measured and drawn, so the two cannot disagree.
@DoNotStrip
class FlumeTextMeasurer(private val context: Context) {
  private val metrics = context.resources.displayMetrics
  private val density = metrics.density
  private val layouts = LruCache<TextSpec, StaticLayout>(512)
  private val paints = HashMap<PaintKey, TextPaint>()

  private data class PaintKey(val fontSizeDp: Float, val fontWeight: Int, val fontFamily: String?, val italic: Boolean, val letterSpacingDp: Float, val decoration: Int, val fontScaling: Int)

  // Width float bits in the high 32 bits, height in the low 32, both dp.
  @DoNotStrip
  fun measure(
    text: String,
    fontSizeDp: Float,
    fontWeight: Int,
    maxWidthDp: Float,
    numberOfLines: Int,
    fontFamily: String,
    italic: Boolean,
    lineHeightDp: Float,
    letterSpacingDp: Float,
    textAlign: Int,
    decoration: Int,
    fontScaling: Int,
    runs: String?,
  ): Long {
    val spec = TextSpec(text, fontSizeDp, fontWeight, fontFamily.ifEmpty { null }, italic, lineHeightDp, letterSpacingDp, textAlign, decoration, maxWidthDp, numberOfLines, fontScaling, runs)
    val layout = layoutFor(spec)
    var widest = 0f
    for (line in 0 until layout.lineCount) widest = max(widest, layout.getLineWidth(line))
    val width = ceil(widest.toDouble()).toFloat() / density
    val height = layout.height / density
    return (width.toRawBits().toLong() shl 32) or (height.toRawBits().toLong() and 0xffffffffL)
  }

  // Sizes in sp move with the font scale, so a viewport change drops every layout and paint.
  fun invalidate() {
    layouts.evictAll()
    paints.clear()
  }

  fun layoutFor(spec: TextSpec): StaticLayout {
    layouts.get(spec)?.let { return it }
    val widthPx = max(0, min(floor(spec.maxWidthDp * density).toInt(), 1 shl 24))
    val source = if (spec.lineHeightDp > 0f || spec.runs != null) spanned(spec) else spec.text
    val builder = StaticLayout.Builder.obtain(source, 0, source.length, paintFor(spec), widthPx)
      .setIncludePad(true)
      .setAlignment(alignmentOf(spec))
      .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY)
    if (Build.VERSION.SDK_INT >= 28) builder.setUseLineSpacingFromFallbacks(true)
    if (spec.justified && Build.VERSION.SDK_INT >= 26) builder.setJustificationMode(Layout.JUSTIFICATION_MODE_INTER_WORD)
    if (spec.numberOfLines > 0) builder.setMaxLines(spec.numberOfLines).setEllipsize(TextUtils.TruncateAt.END)
    val layout = builder.build()
    layouts.put(spec, layout)
    return layout
  }

  private fun spanned(spec: TextSpec): CharSequence {
    val text = SpannableString(spec.text)
    var at = 0
    for (run in TextRun.of(spec)) {
      text.setSpan(TextRunSpan(paintFor(run.spec), run.color, run.background), run.start, run.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setLineHeight(text, spec, at, run.start)
      setLineHeight(text, run.spec, run.start, run.end)
      at = run.end
    }
    setLineHeight(text, spec, at, text.length)
    return text
  }

  // Each part has a span of its own, in order, as every one of them changes all lines of its paragraph.
  private fun setLineHeight(text: SpannableString, spec: TextSpec, start: Int, end: Int) {
    if (spec.lineHeightDp <= 0f || (start == end && text.isNotEmpty())) return
    text.setSpan(FlumeLineHeightSpan(wholePx(spec.lineHeightDp, spec.fontScaling)), start, end, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
  }

  // ALIGN_NORMAL is the side the script starts on, and left and right are sides of the screen.
  private fun alignmentOf(spec: TextSpec): Layout.Alignment {
    if (spec.side == 0.5f) return Layout.Alignment.ALIGN_CENTER
    val startsRight = TextDirectionHeuristics.FIRSTSTRONG_LTR.isRtl(spec.text, 0, spec.text.length)
    return if ((spec.side == 1f) == startsRight) Layout.Alignment.ALIGN_NORMAL else Layout.Alignment.ALIGN_OPPOSITE
  }

  // sp follows the system font scale the way <Text> does. See fontScaleOf in cpp/core/TextMeasurer.h for the numbers.
  private fun scaled(value: Float, fontScaling: Int): Float {
    val plain = value * density
    if (fontScaling == 0) return plain
    val scaled = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, metrics)
    return if (fontScaling == 1) scaled else min(scaled, plain * fontScaling / 1000)
  }

  // <Text> rounds its font size and line height up, so a text wraps at the same words in both.
  private fun wholePx(value: Float, fontScaling: Int): Int = ceil(scaled(value, fontScaling)).toInt()

  private fun paintFor(spec: TextSpec): TextPaint {
    val key = PaintKey(spec.fontSizeDp, spec.fontWeight, spec.fontFamily, spec.italic, spec.letterSpacingDp, spec.decoration, spec.fontScaling)
    return paints.getOrPut(key) {
      TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = wholePx(spec.fontSizeDp, spec.fontScaling).toFloat()
        typeface = typefaceFor(spec.fontFamily, if (spec.fontWeight == 0) 400 else spec.fontWeight, spec.italic)
        // <Text> places letters between pixels once the style picks a font.
        val picked = spec.fontWeight != 0 || spec.italic || !spec.fontFamily.isNullOrEmpty()
        isSubpixelText = picked
        isLinearText = picked
        if (spec.letterSpacingDp != 0f) letterSpacing = scaled(spec.letterSpacingDp, spec.fontScaling) / textSize
        isUnderlineText = spec.decoration and 1 != 0
        isStrikeThruText = spec.decoration and 2 != 0
      }
    }
  }

  // Named families resolve through React Native's font manager, so custom and expo-font fonts match <Text>.
  private fun typefaceFor(family: String?, weight: Int, italic: Boolean): Typeface = when {
    !family.isNullOrEmpty() -> ReactFontManager.getInstance().getTypeface(family, weight, italic, context.assets)
    Build.VERSION.SDK_INT >= 28 -> Typeface.create(Typeface.DEFAULT, weight, italic)
    else -> Typeface.create(Typeface.DEFAULT, (if (weight >= 600) Typeface.BOLD else 0) or (if (italic) Typeface.ITALIC else 0))
  }
}
