package me.sectiontn.flume

import kotlin.math.abs

// A laid-out child: its undecorated start and natural length along the axis, the length it was laid out at (its grid row's), and
// its natural length before the rounding to whole px, which is what the model adds up.
data class ChildSample(
  val position: Int,
  val startPx: Int,
  val lengthPx: Int,
  val measured: Boolean,
  val leaving: Boolean,
  val extentPx: Int = lengthPx,
  val exactPx: Float = lengthPx.toFloat(),
)

object LengthFeed {
  // The children the model can take, written into the arrays. Returns how many.
  fun fill(samples: List<ChildSample>, positions: IntArray, lengthsPx: FloatArray, viewsPx: IntArray): Int {
    var count = 0
    for (sample in samples) {
      if (!sample.measured || sample.leaving || sample.position < 0 || count >= positions.size) continue
      positions[count] = sample.position
      lengthsPx[count] = sample.exactPx
      viewsPx[count] = sample.lengthPx
      count++
    }
    return count
  }

  // Another layout can have changed the whole px since the exact length was read.
  fun exactPx(rawDp: Float, density: Float, wholePx: Int): Float =
    (rawDp * density).takeIf { abs(it - wholePx) <= 1f } ?: wholePx.toFloat()

  fun lastPosition(samples: List<ChildSample>): Int = samples.maxOfOrNull { if (it.leaving) -1 else it.position } ?: -1
}

object ModelOps {
  // A reset, or the empty row coming or going, reloads rows the store's operations do not describe.
  fun reloads(reset: Boolean, before: ListRows, after: ListRows): Boolean = reset || before.hasEmptyRow != after.hasEmptyRow

  // A re-attach of the same store at the same count (a tab switch) keeps the lengths, as iOS learned with bug-131.
  fun resetsOnAttach(previousStore: Int, store: Int, previousCount: Int, count: Int): Boolean =
    previousStore != store || previousCount != count
}

data class Mismatch(val position: Int, val modelPx: Double, val actualPx: Int)

// Debug builds compare where RecyclerView placed the rows with where the model puts them, after each layout pass.
object ModelAgreement {
  // Each start relative to the child's before it, so the scroll offset and what whole px add up to cancel out.
  fun firstMismatch(samples: List<ChildSample>, startPx: (Int) -> Double, tolerancePx: Double = 2.0): Mismatch? {
    var before: ChildSample? = null
    for (sample in samples) {
      if (sample.leaving || sample.position < 0) continue
      val last = before
      before = sample
      if (last == null) continue
      val model = startPx(sample.position) - startPx(last.position) + last.startPx
      if (abs(model - sample.startPx) > tolerancePx) return Mismatch(sample.position, model, sample.startPx)
    }
    return null
  }

  // A constant error (padding, slack, a header) escapes the relative check and moves the offset at the top off 0.
  // Null unless position 0 rests at the content start, the visual bottom when inverted.
  fun startDrift(
    first: ChildSample,
    modelStartPx: Double,
    inverted: Boolean,
    paddingStartPx: Int,
    paddingEndPx: Int,
    viewportPx: Int,
    contentLengthPx: Double,
  ): Double? {
    if (first.position != 0 || first.leaving) return null
    if (!inverted) return if (first.startPx < paddingStartPx) null else modelStartPx - first.startPx
    if (first.startPx + first.extentPx > viewportPx - paddingEndPx) return null
    return modelStartPx - (contentLengthPx - viewportPx) - first.startPx
  }
}
