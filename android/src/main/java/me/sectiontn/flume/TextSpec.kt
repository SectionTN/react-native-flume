package me.sectiontn.flume

// One text node as the Text op describes it, dp units; the measurer and the view read the same spec.
data class TextSpec(
  val text: String,
  val fontSizeDp: Float,
  val fontWeight: Int,
  val fontFamily: String?,
  val italic: Boolean,
  val lineHeightDp: Float,
  val letterSpacingDp: Float,
  val textAlign: Int,
  val decoration: Int,
  val maxWidthDp: Float,
  val numberOfLines: Int,
  // 0 keeps the sizes, 1 follows the font scale, more is the most in thousandths.
  val fontScaling: Int = 1,
  // The parts that look different, as cpp/core/TextRuns.h writes them.
  val runs: String? = null,
) {
  // Of the text in its box: 0 is left, 0.5 the middle and 1 right.
  val side: Float get() = when (textAlign) {
    2, 5 -> 1f
    3 -> 0.5f
    else -> 0f
  }
  val justified: Boolean get() = textAlign == 4 || textAlign == 5
}

// One image node as the Image op describes it, px units.
data class ImageSpec(
  val uri: String,
  val resizeMode: Int,
  val tintColor: Int?,
  val headers: Map<String, String>,
  val widthPx: Int,
  val heightPx: Int,
  val radiiPx: FloatArray,
  // Of an image somebody listens to.
  val id: String? = null,
)
