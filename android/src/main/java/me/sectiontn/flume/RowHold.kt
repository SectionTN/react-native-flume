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
  // Its choice counts for the pass after it. That one finds the rows where the first put them, with none of the changed rows' lengths.
  private var chosen = false
  // A row whose top stays where it is on the screen, for lists that RecyclerView lays out from their end.
  private class Top(row: View, topPx: Int) : Held(row, topPx)

  // The same for its bottom.
  private class Bottom(row: View, bottomPx: Int) : Held(row, bottomPx)

  private var top: Pair<Int, Int>? = null
  private var bottom: Pair<Int, Int>? = null
  // The position of the row the user reads, and what to ask for when it gets too short.
  private var read: Pair<Int, Pair<Int, Int>?>? = null
  // The direction of the last scroll. Rows load late on the way to the start.
  var towardStart = false
  private var laidEndPx = 0
  private var laidRoomPx = 0
  private val lm get() = list.views

  // The position and the offset to ask for, null where RecyclerView is right.
  fun rowFor(state: RecyclerView.State): Pair<Int, Int>? {
    val before = kept
    val decided = chosen && !state.isPreLayout
    kept = null
    chosen = state.isPreLayout
    read = null
    top = null
    bottom = null
    val roomMoved = list.keyboardRoomPx != laidRoomPx && lm.childCount > 0
    if (roomMoved) list.short?.stays()
    if (scrollAsked) return null
    val held = before?.takeIf { !state.isPreLayout && it.row.parent != null && !isRemoved(it.row) } ?: when {
      roomMoved -> rowOnScreen()
      lm.focusedChild != null -> null
      list.stacksFromEnd -> rowCutByEnd().takeIf { !decided } ?: rowAtEnd()
      else -> rowToHold(cuts = !decided) ?: if (list.reversed) rowAtEnd() else null
    } ?: return null
    if (state.isPreLayout) {
      kept = held
      return null
    }
    if (held is Top) {
      top = lm.getPosition(held.row) to held.offsetPx
      // A reversed list places a row by its bottom, which its new length tells after the pass.
      return if (list.reversed) null else lm.getPosition(held.row) to held.offsetPx - startPaddingPx
    }
    if (held is Bottom) {
      bottom = lm.getPosition(held.row) to held.offsetPx
      return lm.getPosition(held.row) to held.offsetPx - (list.endOf(held.row) - list.startOf(held.row)) - startPaddingPx
    }
    if (held !is Read) return placeOf(held)
    val next = held.next?.takeIf { it.row.parent != null && !isRemoved(it.row) }
    val position = lm.getPosition(held.row)
    if (next != null && lm.getPosition(next.row) - position != held.apart) return placeOf(next)
    read = position to if (held.covers || next == null) position to -startPaddingPx else placeOf(next)
    return placeOf(held)
  }

  // After the pass: what to ask for in another one, when the row the user reads got too short to be it, or has to keep its top.
  fun rowInstead(): Pair<Int, Int>? {
    top?.let { (position, topPx) ->
      top = null
      val row = lm.findViewByPosition(position) ?: return null
      val lengthPx = list.endOf(row) - list.startOf(row)
      // One that got too short to reach the view from there shows from its top.
      val startPx = if (topPx + lengthPx <= 0) 0 else topPx
      if (list.startOf(row) == startPx) return null
      return position to if (list.reversed) endEdgePx - startPx - lengthPx else startPx - startPaddingPx
    }
    bottom?.let { (position, bottomPx) ->
      bottom = null
      val row = lm.findViewByPosition(position) ?: return null
      if (list.endOf(row) == bottomPx) return null
      return position to bottomPx - (list.endOf(row) - list.startOf(row)) - startPaddingPx
    }
    val (position, instead) = read ?: return null
    read = null
    val row = lm.findViewByPosition(position)
    return instead.takeIf { row == null || !fillsHalf(row) }
  }

  fun laidOut() {
    laidEndPx = endEdgePx
    laidRoomPx = list.keyboardRoomPx
  }

  private val endEdgePx get() = if (list.horizontal) lm.width - lm.paddingRight else lm.height - lm.paddingBottom

  private fun placeOf(held: Held) = lm.getPosition(held.row) to held.offsetPx

  // The room for the keyboard moves the list's end, not the rows.
  private fun rowOnScreen(): Held? {
    val rows = (0 until lm.childCount).mapNotNull(lm::getChildAt).filter { !isRemoved(it) && startsRow(lm.getPosition(it)) }
    val row = rows.filter { list.endOf(it) > 0 && list.startOf(it) < sizePx }.ifEmpty { rows }.minByOrNull(lm::getPosition) ?: return null
    return Held(row, if (list.reversed) endEdgePx - list.endOf(row) else list.startOf(row) - startPaddingPx)
  }

  private fun rowToHold(cuts: Boolean): Held? {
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
    val cut = children.takeIf { cuts }?.firstOrNull { near(it) < -padPx - 1 && far(it) > -padPx && (isChanged(it) || (it as? FlumeSlotHolder)?.resized == true) }
    if (cut != null) {
      val next = rows.firstOrNull { near(it) >= -padPx - 1 }?.let { Held(it, near(it)) }
      if (!list.reversed && fillsHalf(cut) && readsOn(cut)) {
        // Children stand in the order of the rows as they were laid out.
        val apart = if (next == null) 0 else laid.indexOf(next.row) - laid.indexOf(cut)
        return Read(cut, near(cut), next, apart, covers = list.endOf(cut) > sizePx + 1)
      }
      if (next != null) return next
      if (list.reversed) return Top(cut, list.startOf(cut) + endMovedPx)
    }
    if (rows.none { far(it) == 0 && (grid || near(it) == 0) }) return null
    return rows.firstOrNull { far(it) > 0 }?.let { Held(it, near(it)) }
  }

  // Of a list that stacks from its end, where RecyclerView keeps the last row's bottom. What is above the row that the end of the
  // view cuts stays with the top of that row.
  private fun rowCutByEnd(): Held? {
    val endPx = laidEndPx + if (list.horizontal) lm.paddingRight else lm.paddingBottom
    val cut = (0 until lm.childCount).mapNotNull(lm::getChildAt).lastOrNull {
      !isRemoved(it) && list.startOf(it) < endPx && list.endOf(it) > endPx + 1 && (isChanged(it) || (it as? FlumeSlotHolder)?.resized == true)
    }
    return cut?.let { Top(it, list.startOf(it) + endMovedPx) }
  }

  // The last row above the end of a view that got smaller while a row changes its length. RecyclerView holds one that is still in
  // view, so the rows below it would grow past the end.
  private fun rowAtEnd(): Held? {
    if (laidEndPx <= 0 || endMovedPx >= 0) return null
    val rows = (0 until lm.childCount).mapNotNull(lm::getChildAt).filter { !isRemoved(it) }
    if (rows.none { isChanged(it) || (it as? FlumeSlotHolder)?.resized == true }) return null
    val row = rows.filter { list.endOf(it) <= laidEndPx + 1 && startsRow(lm.getPosition(it)) }.maxByOrNull(list::endOf) ?: return null
    return if (list.reversed) Held(row, laidEndPx - list.endOf(row)) else Bottom(row, list.endOf(row) + endMovedPx)
  }

  // How far the list's end moved since the rows were laid out, as when the keyboard opens. The rows go with it.
  private val endMovedPx get() = endEdgePx - laidEndPx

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

  // A reload marks every row, as the new width after a turn does, and none of them has new data.
  private fun isChanged(row: View) = (row.layoutParams as RecyclerView.LayoutParams).let { it.isItemChanged && !it.isViewInvalid }
}
