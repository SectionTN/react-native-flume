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
  // With the distance from the list's start, which is the bottom of a reversed one.
  private open class Held(val row: View, val offsetPx: Int)

  // The row the user reads, see readingMove in ListLayout.h. The next one, so many rows after it, is held in its place when the
  // change moves the row away from it or leaves too little of the row. A row that covered the view goes to its start then.
  private class Read(row: View, offsetPx: Int, val next: Held?, val apart: Int, val covers: Boolean) : Held(row, offsetPx)

  // A scroll waits for the next pass, which places its row.
  var scrollAsked = false
  // From a pre-layout pass, which lays the rows out at their new lengths.
  private var kept: Held? = null
  // The position of the row the user reads, and what to ask for when it gets too short.
  private var read: Pair<Int, Pair<Int, Int>?>? = null
  // The direction of the last scroll. Rows load late on the way to the start.
  var towardStart = false
  private var laidEndPx = 0
  private val lm get() = list.views

  // The position and the offset to ask for, null where RecyclerView is right.
  fun rowFor(state: RecyclerView.State): Pair<Int, Int>? {
    val before = kept
    kept = null
    read = null
    if (scrollAsked || list.stacksFromEnd || lm.focusedChild != null) return null
    val held = before?.takeIf { !state.isPreLayout && it.row.parent != null && !isRemoved(it.row) } ?: rowToHold() ?: return null
    if (state.isPreLayout) {
      kept = held
      return null
    }
    if (held !is Read) return placeOf(held)
    val next = held.next?.takeIf { it.row.parent != null && !isRemoved(it.row) }
    val position = lm.getPosition(held.row)
    if (next != null && lm.getPosition(next.row) - position != held.apart) return placeOf(next)
    read = position to if (held.covers || next == null) position to -startPaddingPx else placeOf(next)
    return placeOf(held)
  }

  // After the pass: what to ask for in another one, when the row the user reads got too short to be it.
  fun rowInstead(): Pair<Int, Int>? {
    val (position, instead) = read ?: return null
    read = null
    val row = lm.findViewByPosition(position)
    return instead.takeIf { row == null || !fillsHalf(row) }
  }

  fun laidOut() {
    laidEndPx = if (list.horizontal) lm.width - lm.paddingRight else lm.height - lm.paddingBottom
  }

  private fun placeOf(held: Held) = lm.getPosition(held.row) to held.offsetPx

  private fun rowToHold(): Held? {
    val edgePx = if (list.reversed) laidEndPx else if (list.horizontal) lm.paddingLeft else lm.paddingTop
    list.growingAtStart(edgePx)?.let { return Held(it, 0) }
    val near = { row: View -> if (list.reversed) edgePx - list.endOf(row) else list.startOf(row) - edgePx }
    val far = { row: View -> if (list.reversed) edgePx - list.startOf(row) else list.endOf(row) - edgePx }
    // The children are in the order they were laid out, and new data can have given one of them a position out of it.
    if (lm.getChildAt(0)?.let { lm.getPosition(it) == 0 && near(it) >= 0 } == true) return null
    val laid = (0 until lm.childCount).mapNotNull(lm::getChildAt)
    val children = laid.filter { !isRemoved(it) }
    val rows = children.filter { startsRow(lm.getPosition(it)) }
    // Rows show in the padding too, so the view's own edge cuts them.
    val padPx = if (!list.reversed) edgePx else if (list.horizontal) lm.paddingRight else lm.paddingBottom
    val cut = children.firstOrNull { near(it) < -padPx - 1 && far(it) > -padPx && (isChanged(it) || (it as? FlumeSlotHolder)?.resized == true) }
    if (cut != null) {
      val next = rows.firstOrNull { near(it) >= -padPx - 1 }?.let { Held(it, near(it)) }
      if (!list.reversed && fillsHalf(cut) && readsOn(cut)) {
        // Children stand in the order of the rows as they were laid out.
        val apart = if (next == null) 0 else laid.indexOf(next.row) - laid.indexOf(cut)
        return Read(cut, near(cut), next, apart, covers = list.endOf(cut) > sizePx + 1)
      }
      if (next != null) return next
    }
    if (rows.none { far(it) == 0 && (grid || near(it) == 0) }) return null
    return rows.firstOrNull { far(it) > 0 }?.let { Held(it, near(it)) }
  }

  // Of the row at the top of an upright list.
  private fun fillsHalf(row: View) = list.endOf(row) * 2 >= sizePx

  private fun readsOn(row: View): Boolean {
    if (isChanged(row)) return true
    val rests = !towardStart || (row.parent as? RecyclerView)?.scrollState == RecyclerView.SCROLL_STATE_IDLE
    return rests && (row as? FlumeSlotHolder)?.hadLength == true
  }

  private val startPaddingPx get() = if (list.horizontal) lm.paddingLeft else lm.paddingTop

  private val sizePx get() = if (list.horizontal) lm.width else lm.height

  private fun isRemoved(row: View) = (row.layoutParams as RecyclerView.LayoutParams).isItemRemoved

  private fun isChanged(row: View) = (row.layoutParams as RecyclerView.LayoutParams).isItemChanged
}
