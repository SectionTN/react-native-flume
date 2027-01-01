package me.sectiontn.flume

import androidx.recyclerview.widget.RecyclerView

// Places content shorter than the list. RecyclerView cannot scroll it, so it also follows the keyboard here.
class ShortContent(private val list: ListManager) {
  // How far it is up from where it rests without the keyboard, null for content that scrolls by itself.
  private var liftPx: Int? = null
  private var asked: Pair<Int, Int>? = null

  // Where a scroll wants a row, as scrollToPositionWithOffset counts it.
  fun ask(position: Int, offsetPx: Int) {
    asked = position to offsetPx
  }

  // The room changed under rows that are laid out, which stay where they are.
  fun stays() {
    liftPx = liftPx ?: 0
  }

  fun place(state: RecyclerView.State) {
    if (state.isPreLayout) return
    val goal = asked
    asked = null
    val atEnd = list.reversed || list.stacksFromEnd
    val justify = if (atEnd) ContentJustify.End else list.justify
    val roomPx = list.keyboardRoomPx
    // RecyclerView keeps the content at the end edge by itself.
    if (justify == ContentJustify.Start || (atEnd && roomPx == 0)) return scrollsItself()
    val endPx = endEdgePx + roomPx
    val (first, last) = span(state.itemCount)?.takeIf { (first, last) -> last - first < endPx - startEdgePx } ?: return scrollsItself()
    val restPx = ContentPlacement.shift(justify, first, last, startEdgePx, endPx)
    val lift = ContentPlacement.liftPx(goal?.let { askedShiftPx(it) }?.let { restPx - it }, liftPx, roomPx)
    liftPx = lift
    move(restPx - lift)
  }

  // How much of a scroll step the content moves, null when RecyclerView scrolls it.
  fun scrollBy(px: Int): Int? {
    val lift = liftPx?.takeIf { list.keyboardRoomPx > 0 } ?: return null
    val next = (lift + px).coerceIn(0, list.keyboardRoomPx)
    liftPx = next
    move(lift - next)
    return next - lift
  }

  private fun scrollsItself() {
    liftPx = null
  }

  private fun askedShiftPx(goal: Pair<Int, Int>): Int? {
    val row = list.views.findViewByPosition(goal.first) ?: return null
    return if (list.reversed) endEdgePx - goal.second - list.endOf(row) else startEdgePx + goal.second - list.startOf(row)
  }

  // From the first row's start to the last one's end, null while some of them are not laid out.
  private fun span(count: Int): Pair<Int, Int>? {
    val lm = list.views
    val rows = (0 until lm.childCount).mapNotNull(lm::getChildAt)
    val positions = rows.map(lm::getPosition)
    if (0 !in positions || count - 1 !in positions) return null
    return rows.minOf(list::startOf) to rows.maxOf(list::endOf)
  }

  private fun move(px: Int) {
    if (px == 0) return
    if (list.horizontal) list.views.offsetChildrenHorizontal(px) else list.views.offsetChildrenVertical(px)
  }

  private val startEdgePx get() = if (list.horizontal) list.views.paddingLeft else list.views.paddingTop

  private val endEdgePx get() = if (list.horizontal) list.views.width - list.views.paddingRight else list.views.height - list.views.paddingBottom
}
