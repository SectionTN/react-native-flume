package me.sectiontn.flume

// FlashList's shape, measured at the visual edges: the top threshold in pixels, the bottom one in viewports.
data class AnchorConfig(
  val disabled: Boolean = false,
  val autoscrollToTopThresholdPx: Double? = null,
  val autoscrollToBottomThreshold: Double? = null,
  val animateAutoScrollToBottom: Boolean = true,
  val startRenderingFromBottom: Boolean = false,
)

// Captured before a data change; the offset is in the layout manager's own convention for scrollToPositionWithOffset.
data class AnchorState(
  val firstVisiblePosition: Int,
  val firstVisibleOffsetPx: Int,
  val distanceToVisualTopPx: Int,
  val distanceToVisualBottomPx: Int,
  val viewportPx: Int,
)

enum class VisualEdge { TOP, BOTTOM }

data class AnchorDecision(val restore: Pair<Int, Int>? = null, val scrollTo: VisualEdge? = null, val animated: Boolean = false)

// disabled keeps the first visible index where it was; otherwise an insert at a near edge scrolls to that edge. When no row in view
// survives a change, RecyclerView puts one from next to the screen at its top, or starts over from the first row. FlatList and
// FlashList keep the offset, so the list keeps its place then.
object AnchorPolicy {
  fun decide(
    config: AnchorConfig,
    before: AnchorState?,
    insertedAtVisualTop: Boolean,
    insertedAtVisualBottom: Boolean,
    anchorLost: Boolean = false,
  ): AnchorDecision {
    if (before == null) return AnchorDecision()
    val restore = AnchorDecision(restore = before.firstVisiblePosition to before.firstVisibleOffsetPx)
    if (config.disabled) return restore
    // An autoscroll after a change that lost every row starts from the kept position, not from where RecyclerView lands.
    val kept = if (anchorLost) restore.restore else null
    val bottom = config.autoscrollToBottomThreshold
    if (bottom != null && insertedAtVisualBottom && before.distanceToVisualBottomPx <= bottom * before.viewportPx) {
      return AnchorDecision(restore = kept, scrollTo = VisualEdge.BOTTOM, animated = config.animateAutoScrollToBottom)
    }
    // React Native's ScrollView always animates to the top.
    val top = config.autoscrollToTopThresholdPx
    if (top != null && top >= 0 && insertedAtVisualTop && before.distanceToVisualTopPx <= top) {
      return AnchorDecision(restore = kept, scrollTo = VisualEdge.TOP, animated = true)
    }
    return if (anchorLost) restore else AnchorDecision()
  }

  // The index that takes the place of a removed row: the new row there, or else the next one that stays. The pairs are (index, count),
  // removed in the old indices and inserted in the new ones.
  fun placeOf(index: Int, removed: IntArray, inserted: IntArray, moved: IntArray): Int {
    var start = removedFrom(index, removed) ?: return index
    while (start > 0) start = removedFrom(start - 1, removed) ?: break
    var place = if (start == 0) 0 else ListOpsApplier.indexAfter(start - 1, removed, inserted, intArrayOf())?.plus(1) ?: return index
    place += minOf(index - start, (inserted.indices step 2).firstOrNull { inserted[it] == place }?.let { inserted[it + 1] } ?: 0)
    // A place is between two rows, so a row that leaves it makes room for the next one.
    for (i in moved.indices step 2) {
      if (place > moved[i]) place--
      if (place >= moved[i + 1]) place++
    }
    return place
  }

  private fun removedFrom(index: Int, removed: IntArray): Int? =
    (removed.indices step 2).firstOrNull { index >= removed[it] && index < removed[it] + removed[it + 1] }?.let { removed[it] }

  // List components (-1) never keep the anchor. removed holds (index, count) pairs in the old indices.
  fun losesEveryRow(dataIndicesInView: IntArray, removed: IntArray): Boolean {
    val rows = dataIndicesInView.filter { it >= 0 }
    return rows.isNotEmpty() && rows.all { index ->
      (removed.indices step 2).any { i -> index >= removed[i] && index < removed[i] + removed[i + 1] }
    }
  }
}

// The index and viewPosition that put a visual edge in view: the content start is the visual bottom when inverted.
object AnchorTargets {
  fun indexFor(edge: VisualEdge, count: Int, inverted: Boolean): Pair<Int, Float> =
    if ((edge == VisualEdge.TOP) != inverted) 0 to 0f else count - 1 to 1f
}
