package me.sectiontn.flume

import androidx.recyclerview.widget.RecyclerView

// What the list asks of its layout manager, whatever way that one places the rows.
interface ListManager {
  val views: RecyclerView.LayoutManager
  val horizontal: Boolean
  val reversed: Boolean
  val stacksFromEnd: Boolean

  var drawDistancePx: Int

  // The share of the bottom padding that is room for the keyboard. The rows behind it stay laid out.
  var keyboardRoomPx: Int

  // Null for a list that places its rows itself.
  val short: ShortContent? get() = null
  var justify: ContentJustify
  var onLaidOut: (() -> Unit)?
  var onScrolledBy: (() -> Unit)?
  var offsets: OffsetSource?
  var endPin: EndPin?
  var cardPin: CardPin?
  var focusPin: FocusPin?

  fun findFirstVisibleItemPosition(): Int

  fun findLastVisibleItemPosition(): Int

  // The offset counts from the padded start edge, or from the end edge of a reversed list.
  fun scrollToPositionWithOffset(position: Int, offset: Int)
}

// The same for a scroll, which moves content shorter than the list too.
fun ListManager.scrollRowTo(position: Int, offset: Int) {
  short?.ask(position, offset)
  scrollToPositionWithOffset(position, offset)
}

val RecyclerView.listManager: ListManager? get() = layoutManager as? ListManager
