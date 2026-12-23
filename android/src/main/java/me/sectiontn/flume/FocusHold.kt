package me.sectiontn.flume

// Where the focused input sits along the scroll axis, in the list's own coordinates.
data class FocusSpan(val id: Int, val startPx: Int, val endPx: Int)

// Keeps the input the user types in visible while the list changes size, as ScrollView does. The card or the end that
// the list keeps in place gives way only as far as the input needs.
class FocusHold(private val input: () -> FocusSpan?) {
  // Whether the input was in view before the pass moved the rows. One the user scrolled away stays away.
  var shown = false
    private set
  private var heldFor: Int? = null

  val held: Boolean get() = heldFor != null

  // The input the list gives way to still has the focus.
  val holds: Boolean get() = held && input()?.id == heldFor

  // That input lost it, or is gone.
  val left: Boolean get() = held && !holds

  fun passBegan(viewportPx: Int) {
    shown = input()?.let { it.endPx > 0 && it.startPx < viewportPx } == true
  }

  // The scroll that shows the whole input between the two edges.
  fun showPx(startPx: Int, endPx: Int): Int = input()?.takeIf { shown }?.let { scrollPx(it.startPx, it.endPx, startPx, endPx) } ?: 0

  // How much of the scroll back to a card or an end leaves the input in view.
  fun allow(neededPx: Int, startPx: Int, endPx: Int, resized: Boolean): Int {
    val span = input()
    val back = span?.takeIf { shown }?.let {
      // Only a new size shows more of an input than before.
      val from = if (resized) it.startPx else maxOf(it.startPx, startPx)
      val to = if (resized) it.endPx else minOf(it.endPx, endPx)
      scrollPx(from - neededPx, to - neededPx, startPx, endPx)
    } ?: 0
    heldFor = if (back != 0) span?.id else null
    return neededPx + back
  }

  fun release() {
    heldFor = null
  }

  // ScrollView's rule: an input longer than the space shows from the edge it is past, and one that fills it stays.
  private fun scrollPx(from: Int, to: Int, startPx: Int, endPx: Int): Int {
    val longer = to - from > endPx - startPx
    return when {
      to > endPx && from > startPx -> if (longer) from - startPx else to - endPx
      from < startPx && to < endPx -> if (longer) to - endPx else from - startPx
      else -> 0
    }
  }
}
