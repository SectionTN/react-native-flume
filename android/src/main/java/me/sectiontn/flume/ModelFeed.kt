package me.sectiontn.flume

// A laid-out child as the offset model sees it: its own start and natural length along the axis, never its decorated ones.
data class ChildSample(val position: Int, val startPx: Int, val lengthPx: Int, val measured: Boolean, val leaving: Boolean)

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
}

object ModelOps {
  // A reset, or the empty row coming or going, reloads rows the store's operations do not describe.
  fun reloads(reset: Boolean, before: ListRows, after: ListRows): Boolean = reset || before.hasEmptyRow != after.hasEmptyRow

  // A re-attach of the same store at the same count (a tab switch) keeps the lengths, as iOS learned with bug-131.
  fun resetsOnAttach(previousStore: Int, store: Int, previousCount: Int, count: Int): Boolean =
    previousStore != store || previousCount != count
}
