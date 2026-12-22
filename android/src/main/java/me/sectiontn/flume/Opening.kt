package me.sectiontn.flume

// viewOffsetDp is subtracted from the scroll offset, as FlatList does, so a positive value moves the row down.
// offsetDp, when not negative, opens at that content offset instead of a row.
data class Opening(
  val index: Int,
  val viewPosition: Float,
  val viewOffsetDp: Double,
  val atEnd: Boolean = false,
  val offsetDp: Double = -1.0,
) {
  // The content end for initialScrollAtEnd and for an index past the data, as FlatList scrolls to the end.
  fun target(rows: ListRows): JumpTarget = if (atEnd || index >= rows.dataCount) JumpTarget.End else JumpTarget.Index(index)
}

// Where a list opens: once, on its first fill after mount, once the viewport is laid out. A scroll that starts first drops it.
class OpeningState {
  var index = -1
  var viewPosition = 0f
  var viewOffsetDp = 0.0
  var atEnd = false
  var offsetDp = -1.0
  private var done = false
  private var held: Opening? = null
  private var waiting = false
  // A contentOffset that changed while the opening waited for the viewport, which opens there instead.
  private var heldOffset: Pair<Double, Double>? = null
  private var shownOffset = 0.0 to 0.0

  // The list has opened, or a scroll that started first took the opening's place.
  val settled: Boolean get() = done && !waiting

  fun filled(viewportReady: Boolean): Opening? {
    if (done) return null
    done = true
    val opening = when {
      atEnd -> Opening(index, 1f, 0.0, atEnd = true)
      offsetDp >= 0 -> Opening(-1, 0f, 0.0, offsetDp = offsetDp)
      index >= 0 -> Opening(index, viewPosition, viewOffsetDp)
      else -> null
    }
    if (viewportReady) return opening
    held = opening
    waiting = true
    return null
  }

  fun viewportReady(horizontal: Boolean): Opening? {
    if (!waiting) return null
    waiting = false
    val moved = heldOffset?.let { (x, y) -> Opening(-1, 0f, 0.0, offsetDp = (if (horizontal) x else y).takeIf { it > 0 } ?: 0.0) }
    return (moved ?: held).also {
      held = null
      heldOffset = null
    }
  }

  fun dropped() {
    done = true
    held = null
    waiting = false
    heldOffset = null
  }

  // ScrollView's contentOffset: a change before the opening is part of it, a change after it moves the list.
  fun contentOffset(x: Double, y: Double): Boolean {
    val next = x to y
    val changed = next != shownOffset
    shownOffset = next
    if (changed && waiting) heldOffset = next
    return changed && done && !waiting
  }
}
