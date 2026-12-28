package me.sectiontn.flume

import android.R
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.Drawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue

// The android_ripple of a pressable. Without a color it has the theme's, without a radius it reaches the edges.
data class CellRipple(val color: Int?, val borderless: Boolean, val foreground: Boolean, val radiusPx: Int?) {
  // The mask is what a ripple with an edge fills, one without it goes past the box.
  fun drawable(context: Context, mask: Drawable): RippleDrawable {
    val drawable = RippleDrawable(ColorStateList.valueOf(color ?: themeColor(context)), null, if (borderless) null else mask)
    radiusPx?.let { drawable.radius = it }
    return drawable
  }

  private fun themeColor(context: Context): Int {
    val value = TypedValue()
    if (!context.theme.resolveAttribute(R.attr.colorControlHighlight, value, true)) return DEFAULT
    return if (value.resourceId != 0) context.resources.getColor(value.resourceId, context.theme) else value.data
  }

  companion object {
    // Android's own for a light theme.
    private const val DEFAULT = 0x1f000000

    fun of(look: Int, color: Int, radiusDp: Float, density: Float): CellRipple? {
      if (look and 1 == 0) return null
      return CellRipple(
        color = color.takeIf { look and 8 != 0 },
        borderless = look and 2 != 0,
        foreground = look and 4 != 0,
        radiusPx = if (radiusDp < 0) null else (radiusDp * density).toInt(),
      )
    }
  }
}
