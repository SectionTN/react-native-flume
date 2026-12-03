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
  private var shownOffset = 0.0 to 0.0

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
    return null
  }

  fun viewportReady(): Opening? = held.also { held = null }

  fun dropped() {
    done = true
    held = null
  }

  // ScrollView's contentOffset: a change before the opening is part of it, a change after it moves the list.
  fun contentOffset(x: Double, y: Double): Boolean {
    val next = x to y
    val moves = done && next != shownOffset
    shownOffset = next
    return moves
  }
}
