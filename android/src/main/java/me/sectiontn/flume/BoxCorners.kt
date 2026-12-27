package me.sectiontn.flume

import kotlin.math.max
import kotlin.math.min

// The corners of a box, whose radii start at the top left and whose border widths are top, right, bottom and left.
object BoxCorners {
  // All corners shrink together until two of them fit on a side, as Android's own shapes draw them.
  fun fitting(radii: FloatArray, width: Float, height: Float): FloatArray {
    val fits = (0..3).minOf {
      val both = radii[it] + radii[(it + 1) % 4]
      if (both > 0f) min(1f, (if (it % 2 == 0) width else height) / both) else 1f
    }
    return FloatArray(4) { radii[it] * fits }
  }

  // The inner edge of the border, each corner as x and y, less the width of the side it runs into. A corner is rounder along
  // the thinner of its two sides, as in CSS.
  fun inside(radii: FloatArray, widths: FloatArray): FloatArray {
    val besides = intArrayOf(3, 0, 1, 0, 1, 2, 3, 2)
    return FloatArray(8) { max(0f, radii[it / 2] - widths[besides[it]]) }
  }
}
