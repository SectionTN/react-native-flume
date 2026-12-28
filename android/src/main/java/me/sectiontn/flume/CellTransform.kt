package me.sectiontn.flume

import android.graphics.Matrix
import android.graphics.RectF
import android.os.Build
import android.view.View
import com.facebook.react.uimanager.MatrixMathHelper

// Gives a view the 4x4 matrix of its transform, around its center and in dp, through the properties React Native sets for
// one. A flat matrix that skews has no such properties and goes in as it is, from Android 10 as in React Native.
class CellTransform(private val density: Float) {
  private val parts = MatrixMathHelper.MatrixDecompositionContext()
  private val skewed = HashMap<View, FloatArray>()

  fun apply(view: View, matrix: FloatArray) {
    if (skewed.remove(view) != null) setFlat(view, null)
    if (isSkewed(matrix) && Build.VERSION.SDK_INT >= 29) {
      // The move stays a property, so touches follow the box. Only its slant is not in where Android looks for them.
      set(view, matrix[12] * density, matrix[13] * density, 0f, 0f, 0f, 1f, 1f, 0f)
      skewed[view] = matrix
      place(view)
      return
    }
    parts.reset()
    MatrixMathHelper.decomposeMatrix(DoubleArray(16) { matrix[it].toDouble() }, parts)
    set(
      view,
      finite(parts.translation[0]) * density,
      finite(parts.translation[1]) * density,
      finite(parts.rotationDegrees[2]),
      finite(parts.rotationDegrees[0]),
      finite(parts.rotationDegrees[1]),
      finite(parts.scale[0]),
      finite(parts.scale[1]),
      finite(parts.perspective[2]),
    )
  }

  // A flat matrix is around the middle of where the view has moved to, so it follows the view's size.
  fun place(view: View) {
    val m = skewed[view] ?: return
    val x = view.width / 2f + view.translationX
    val y = view.height / 2f + view.translationY
    val flat = Matrix()
    flat.setValues(floatArrayOf(m[0], m[4], 0f, m[1], m[5], 0f, 0f, 0f, 1f))
    flat.preTranslate(-x, -y)
    flat.postTranslate(x, y)
    setFlat(view, flat)
  }

  fun forget(view: View) {
    skewed.remove(view)
  }

  fun forgetAll() = skewed.clear()

  private fun setFlat(view: View, matrix: Matrix?) {
    if (Build.VERSION.SDK_INT >= 29) view.setAnimationMatrix(matrix)
  }

  private fun set(view: View, x: Float, y: Float, rotation: Float, rotationX: Float, rotationY: Float, scaleX: Float, scaleY: Float, perspective: Float) {
    view.translationX = x
    view.translationY = y
    view.rotation = rotation
    view.rotationX = rotationX
    view.rotationY = rotationY
    view.scaleX = scaleX
    view.scaleY = scaleY
    // As BaseViewManager.setTransformProperty: the distance grows with the square of the density.
    val inverted = if (perspective == 0f) DEFAULT_PERSPECTIVE else perspective
    view.cameraDistance = density * density * (-1 / inverted) * CAMERA_NORMAL
  }

  private fun finite(value: Double): Float = value.toFloat().takeIf { it.isFinite() } ?: 0f

  companion object {
    private const val DEFAULT_PERSPECTIVE = 0.00078125f
    private val CAMERA_NORMAL = Math.sqrt(5.0).toFloat()

    // Whether the matrix stays in the plane of the screen and its two axes do not stay square to each other.
    fun isSkewed(m: FloatArray): Boolean {
      val flat = m[2] == 0f && m[3] == 0f && m[6] == 0f && m[7] == 0f && m[8] == 0f && m[9] == 0f && m[11] == 0f && m[15] == 1f
      return flat && kotlin.math.abs(m[0] * m[4] + m[1] * m[5]) > 1e-4f
    }

    // Moves a point of the parent into the view's own space. False for a view drawn at no size, which no point is in.
    fun into(view: View, point: FloatArray): Boolean {
      point[0] -= view.left.toFloat()
      point[1] -= view.top.toFloat()
      return back(view.matrix, point)
    }

    // Moves a point of a view this one is in into its own space, as Android hands a touch down.
    fun into(view: View, ancestor: View, point: FloatArray): Boolean {
      val parent = view.parent as? View ?: return false
      return (parent === ancestor || into(parent, ancestor, point)) && into(view, point)
    }

    private fun back(matrix: Matrix, point: FloatArray): Boolean {
      if (matrix.isIdentity) return true
      val inverse = Matrix()
      if (!matrix.invert(inverse)) return false
      inverse.mapPoints(point)
      return true
    }

    // Moves a point of a view this one is in to where it is on what is drawn. Android looks for touches without the slant, which into
    // above does too.
    fun intoDrawn(view: View, ancestor: View, point: FloatArray): Boolean {
      val parent = view.parent as? View ?: return false
      if (parent !== ancestor && !intoDrawn(parent, ancestor, point)) return false
      point[0] -= view.left.toFloat()
      point[1] -= view.top.toFloat()
      // Android draws a view through its flat matrix first and its properties after.
      val flat = if (Build.VERSION.SDK_INT >= 29) view.animationMatrix else null
      return (flat == null || back(flat, point)) && back(view.matrix, point)
    }

    // From a view's own space to that of a view it is in.
    fun toAncestor(view: View, ancestor: View, place: RectF) {
      var at = view
      while (at !== ancestor) {
        if (!at.matrix.isIdentity) at.matrix.mapRect(place)
        place.offset(at.left.toFloat(), at.top.toFloat())
        at = at.parent as? View ?: return
      }
    }
  }
}
