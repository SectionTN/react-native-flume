package me.sectiontn.flume

import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import kotlin.math.abs

// The pictures that native views show in a cell, for the React row that takes its place. The image views of a library such as expo-image
// start empty and load again, so they show these until they have their own. Copies, as the library can use its bitmaps for another image.
class Pictures private constructor(private val shown: MutableList<Shown>) {
  private class Shown(val place: Rect, val picture: Drawable, val scale: ImageView.ScaleType, val matrix: Matrix)

  fun giveTo(row: ViewGroup) = eachImage(row) { view ->
    if (view.drawable != null) return@eachImage
    val place = placeOf(view, row)
    val was = shown.firstOrNull { near(it.place, place) } ?: return@eachImage
    shown.remove(was)
    view.setImageDrawable(was.picture)
    view.scaleType = was.scale
    if (was.scale == ImageView.ScaleType.MATRIX) view.imageMatrix = was.matrix
    // expo-image hides an empty one, and lays it out only when it has a picture.
    view.visibility = View.VISIBLE
    if (view.width == 0) view.layout(0, 0, place.width(), place.height())
  }

  companion object {
    fun of(cell: FlumeCellView): Pictures? {
      val shown = ArrayList<Shown>()
      eachImage(cell) { view ->
        val bitmap = (view.drawable as? BitmapDrawable)?.bitmap?.takeIf { !it.isRecycled } ?: return@eachImage
        val copy = bitmap.copy(bitmap.config ?: Bitmap.Config.ARGB_8888, false) ?: return@eachImage
        shown.add(Shown(placeOf(view, cell), BitmapDrawable(view.resources, copy), view.scaleType, Matrix(view.imageMatrix)))
      }
      return if (shown.isEmpty()) null else Pictures(shown)
    }

    private fun eachImage(view: View, run: (ImageView) -> Unit) {
      if (view is ImageView) run(view)
      if (view is ViewGroup) for (i in 0 until view.childCount) eachImage(view.getChildAt(i), run)
    }

    // One without a size yet is as large as the view around it.
    private fun placeOf(view: ImageView, row: ViewGroup): Rect {
      val box = if (view.width == 0) view.parent as? View ?: view else view
      return Rect(0, 0, box.width, box.height).also { row.offsetDescendantRectToMyCoords(box, it) }
    }

    private fun near(a: Rect, b: Rect) =
      abs(a.left - b.left) < 2 && abs(a.top - b.top) < 2 && abs(a.width() - b.width()) < 2 && abs(a.height() - b.height()) < 2
  }
}
