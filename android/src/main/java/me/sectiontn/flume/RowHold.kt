package me.sectiontn.flume

import android.view.View
import androidx.recyclerview.widget.RecyclerView

internal fun ListManager.startOf(row: View): Int = if (horizontal) views.getDecoratedLeft(row) else views.getDecoratedTop(row)

internal fun ListManager.endOf(row: View): Int = if (horizontal) views.getDecoratedRight(row) else views.getDecoratedBottom(row)

// An empty row the content starts with, such as a header before it has something to show. Kept at the list's start as it grows, it shows.
internal fun ListManager.growingAtStart(edgePx: Int): View? {
  var position = 0
  while (true) {
    val row = views.findViewByPosition(position++) ?: return null
    if (startOf(row) != edgePx || endOf(row) != edgePx) return null
    if (row.isLayoutRequested) return row
  }
}

// The row a layout pass keeps where it is, for the passes where RecyclerView would keep another one. A grid takes a row that only
// touches the top and moves it into view. One column takes an empty row there, which pushes the rows in view as it grows.
internal class RowHold(private val list: ListManager, private val grid: Boolean, private val startsRow: (Int) -> Boolean) {
  // A scroll waits for the next pass, which places its row.
  var scrollAsked = false
  // From a pre-layout pass, which lays the rows out at their new lengths.
  private var kept: Pair<View, Int>? = null
  private var laidEndPx = 0
  private val lm get() = list.views

  // The position and the offset to ask for, null where RecyclerView is right.
  fun rowFor(state: RecyclerView.State): Pair<Int, Int>? {
    val before = kept
    kept = null
    if (scrollAsked || list.stacksFromEnd || lm.focusedChild != null) return null
    if (list.horizontal && lm.layoutDirection == View.LAYOUT_DIRECTION_RTL) return null
    val held = before?.takeIf { !state.isPreLayout && it.first.parent != null && !isRemoved(it.first) } ?: rowToHold() ?: return null
    if (!state.isPreLayout) return lm.getPosition(held.first) to held.second
    kept = held
    return null
  }

  fun laidOut() {
    laidEndPx = if (list.horizontal) lm.width - lm.paddingRight else lm.height - lm.paddingBottom
  }

  // With the distance from the list's start, which is the bottom of a reversed one.
  private fun rowToHold(): Pair<View, Int>? {
    val edgePx = if (list.reversed) laidEndPx else if (list.horizontal) lm.paddingLeft else lm.paddingTop
    list.growingAtStart(edgePx)?.let { return it to 0 }
    val near = { row: View -> if (list.reversed) edgePx - list.endOf(row) else list.startOf(row) - edgePx }
    val far = { row: View -> if (list.reversed) edgePx - list.startOf(row) else list.endOf(row) - edgePx }
    // The children are in the order they were laid out, and new data can have given one of them a position out of it.
    if (lm.getChildAt(0)?.let { lm.getPosition(it) == 0 && near(it) >= 0 } == true) return null
    val rows = (0 until lm.childCount).mapNotNull(lm::getChildAt).filter { !isRemoved(it) && startsRow(lm.getPosition(it)) }
    if (rows.none { far(it) == 0 && (grid || near(it) == 0) }) return null
    return rows.firstOrNull { far(it) > 0 }?.let { it to near(it) }
  }

  private fun isRemoved(row: View) = (row.layoutParams as RecyclerView.LayoutParams).isItemRemoved
}
