package me.sectiontn.flume

import kotlin.math.abs

// A laid-out child: its undecorated start and natural length along the axis, and the length it was laid out at (its grid row's).
data class ChildSample(
  val position: Int,
  val startPx: Int,
  val lengthPx: Int,
  val measured: Boolean,
  val leaving: Boolean,
  val extentPx: Int = lengthPx,
)

object LengthFeed {
  // Position and length pairs of the children the model can take, written into out. Returns the pair count.
  fun pairs(samples: List<ChildSample>, out: IntArray): Int {
    var count = 0
    for (sample in samples) {
      if (!sample.measured || sample.leaving || sample.position < 0 || 2 * count + 1 >= out.size) continue
      out[2 * count] = sample.position
      out[2 * count + 1] = sample.lengthPx
      count++
    }
    return count
  }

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
  // Each start relative to the first child's, so the scroll offset cancels out.
  fun firstMismatch(samples: List<ChildSample>, startPx: (Int) -> Double, tolerancePx: Double = 1.0): Mismatch? {
    val first = samples.firstOrNull { !it.leaving && it.position >= 0 } ?: return null
    val firstModel = startPx(first.position)
    for (sample in samples) {
      if (sample.leaving || sample.position < 0) continue
      val model = startPx(sample.position) - firstModel + first.startPx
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
