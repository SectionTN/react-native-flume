package me.sectiontn.flume

import android.content.Context
import android.view.View
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView

// -1 is one viewport; the space is laid out on both sides so cells are bound ahead in either direction.
object ExtraLayoutSpace {
  fun of(drawDistancePx: Int, viewportPx: Int): Int = if (drawDistancePx < 0) viewportPx else drawDistancePx
}

private fun ListManager.viewportPx(): Int =
  if (horizontal) views.width - views.paddingLeft - views.paddingRight else views.height - views.paddingTop - views.paddingBottom

private fun OffsetSource?.live(): OffsetSource? = this?.takeIf { it.active }

private fun ListManager.fillExtraSpace(extraLayoutSpace: IntArray) {
  val extra = ExtraLayoutSpace.of(drawDistancePx, viewportPx())
  extraLayoutSpace[0] = extra
  extraLayoutSpace[1] = extra
}

class FlumeLinearLayoutManager(context: Context, orientation: Int, reverse: Boolean) :
  LinearLayoutManager(context, orientation, reverse), ListManager {
  override val views: RecyclerView.LayoutManager get() = this
  override val horizontal get() = orientation == RecyclerView.HORIZONTAL
  override val reversed get() = reverseLayout
  override val stacksFromEnd get() = stackFromEnd
  override var drawDistancePx = -1
  override var onLaidOut: (() -> Unit)? = null
  override var onScrolledBy: (() -> Unit)? = null
  override var offsets: OffsetSource? = null
  override var justify = ContentJustify.Start
  override var endPin: EndPin? = null
  override var cardPin: CardPin? = null
  override var focusPin: FocusPin? = null

  override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
    if (!state.isPreLayout) focusPin?.passBegan()
    super.onLayoutChildren(recycler, state)
    settle(recycler, state)
  }

  override fun calculateExtraLayoutSpace(state: RecyclerView.State, extraLayoutSpace: IntArray) =
    fillExtraSpace(extraLayoutSpace)

  override fun onLayoutCompleted(state: RecyclerView.State?) {
    super.onLayoutCompleted(state)
    onLaidOut?.invoke()
  }

  // True says the focus was handled, so the list stays where it is.
  override fun onRequestChildFocus(parent: RecyclerView, state: RecyclerView.State, child: View, focused: View?): Boolean =
    (parent as? FlumeRecyclerView)?.scrollsChildToFocus == false || super.onRequestChildFocus(parent, state, child, focused)

  // Each scroll step lays out the rows it brings in, whose lengths the offset model then takes.
  override fun scrollVerticallyBy(dy: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int =
    super.scrollVerticallyBy(dy, recycler, state).also { onScrolledBy?.invoke() }

  override fun scrollHorizontallyBy(dx: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int =
    super.scrollHorizontallyBy(dx, recycler, state).also { onScrolledBy?.invoke() }

  // The model's exact offsets, which scroll events, edges, pull to refresh and the scroll bars read.
  override fun computeVerticalScrollOffset(state: RecyclerView.State): Int = offsets.live()?.offsetPx() ?: super.computeVerticalScrollOffset(state)

  override fun computeVerticalScrollRange(state: RecyclerView.State): Int = offsets.live()?.rangePx() ?: super.computeVerticalScrollRange(state)

  override fun computeVerticalScrollExtent(state: RecyclerView.State): Int = offsets.live()?.extentPx() ?: super.computeVerticalScrollExtent(state)

  override fun computeHorizontalScrollOffset(state: RecyclerView.State): Int = offsets.live()?.offsetPx() ?: super.computeHorizontalScrollOffset(state)

  override fun computeHorizontalScrollRange(state: RecyclerView.State): Int = offsets.live()?.rangePx() ?: super.computeHorizontalScrollRange(state)

  override fun computeHorizontalScrollExtent(state: RecyclerView.State): Int = offsets.live()?.extentPx() ?: super.computeHorizontalScrollExtent(state)
}

class FlumeGridLayoutManager(context: Context, spanCount: Int, orientation: Int, reverse: Boolean) :
  GridLayoutManager(context, spanCount, orientation, reverse), ListManager {
  override val views: RecyclerView.LayoutManager get() = this
  override val horizontal get() = orientation == RecyclerView.HORIZONTAL
  override val reversed get() = reverseLayout
  override val stacksFromEnd get() = stackFromEnd
  override var drawDistancePx = -1
  override var onLaidOut: (() -> Unit)? = null
  override var onScrolledBy: (() -> Unit)? = null
  override var offsets: OffsetSource? = null
  override var justify = ContentJustify.Start
  override var endPin: EndPin? = null
  override var cardPin: CardPin? = null
  override var focusPin: FocusPin? = null

  override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
    if (!state.isPreLayout) focusPin?.passBegan()
    holdFirstInView(state)
    super.onLayoutChildren(recycler, state)
    settle(recycler, state)
    laidBottomPx = if (horizontal) width - paddingRight else height - paddingBottom
  }

  // A scroll waits for the next pass, which places its row.
  private var scrollAsked = false

  override fun scrollToPosition(position: Int) {
    scrollAsked = true
    super.scrollToPosition(position)
  }

  override fun scrollToPositionWithOffset(position: Int, offset: Int) {
    scrollAsked = true
    super.scrollToPositionWithOffset(position, offset)
  }

  // The row to hold and its start, kept from a pre-layout pass, which lays the rows out at their new lengths.
  private var heldRow: Pair<View, Int>? = null
  private var laidBottomPx = 0

  // GridLayoutManager takes a row that only touches the top for the first one in view and moves it there, a whole row away.
  private fun holdFirstInView(state: RecyclerView.State) {
    val kept = heldRow
    heldRow = null
    if (scrollAsked || focusedChild != null) return
    if (horizontal && layoutDirection == View.LAYOUT_DIRECTION_RTL) return
    val held = kept?.takeIf { !state.isPreLayout && it.first.parent != null && !isRemoved(it.first) } ?: rowToHold() ?: return
    if (state.isPreLayout) heldRow = held else super.scrollToPositionWithOffset(getPosition(held.first), if (reverseLayout) 0 else held.second - topPx)
  }

  private fun rowToHold(): Pair<View, Int>? {
    if (reverseLayout) return growingAtStart(laidBottomPx)?.let { it to laidBottomPx }
    val rowStarts = (0 until childCount).mapNotNull(::getChildAt).filter {
      !isRemoved(it) && laneLookup.getSpanIndex(getPosition(it), spanCount) == 0
    }
    if (rowStarts.none { endOf(it) == topPx && startOf(it) < topPx }) return null
    return rowStarts.firstOrNull { endOf(it) > topPx }?.let { it to startOf(it) }
  }

  private val topPx get() = if (horizontal) paddingLeft else paddingTop

  private fun startOf(child: View) = if (horizontal) getDecoratedLeft(child) else getDecoratedTop(child)

  private fun endOf(child: View) = if (horizontal) getDecoratedRight(child) else getDecoratedBottom(child)

  private fun isRemoved(child: View) = (child.layoutParams as RecyclerView.LayoutParams).isItemRemoved

  val laneLookup = FlumeSpanSizeLookup { this.spanCount }

  init {
    spanSizeLookup = laneLookup
    // A stretched cell keeps its row's height as its measure, so a row that lost its tallest cell must measure again.
    isMeasurementCacheEnabled = false
  }

  override fun calculateExtraLayoutSpace(state: RecyclerView.State, extraLayoutSpace: IntArray) =
    fillExtraSpace(extraLayoutSpace)

  override fun onLayoutCompleted(state: RecyclerView.State?) {
    super.onLayoutCompleted(state)
    scrollAsked = false
    onLaidOut?.invoke()
  }

  // True says the focus was handled, so the list stays where it is.
  override fun onRequestChildFocus(parent: RecyclerView, state: RecyclerView.State, child: View, focused: View?): Boolean =
    (parent as? FlumeRecyclerView)?.scrollsChildToFocus == false || super.onRequestChildFocus(parent, state, child, focused)

  // Each scroll step lays out the rows it brings in, whose lengths the offset model then takes.
  override fun scrollVerticallyBy(dy: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int =
    super.scrollVerticallyBy(dy, recycler, state).also { onScrolledBy?.invoke() }

  override fun scrollHorizontallyBy(dx: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int =
    super.scrollHorizontallyBy(dx, recycler, state).also { onScrolledBy?.invoke() }

  // The model's exact offsets, which scroll events, edges, pull to refresh and the scroll bars read.
  override fun computeVerticalScrollOffset(state: RecyclerView.State): Int = offsets.live()?.offsetPx() ?: super.computeVerticalScrollOffset(state)

  override fun computeVerticalScrollRange(state: RecyclerView.State): Int = offsets.live()?.rangePx() ?: super.computeVerticalScrollRange(state)

  override fun computeVerticalScrollExtent(state: RecyclerView.State): Int = offsets.live()?.extentPx() ?: super.computeVerticalScrollExtent(state)

  override fun computeHorizontalScrollOffset(state: RecyclerView.State): Int = offsets.live()?.offsetPx() ?: super.computeHorizontalScrollOffset(state)

  override fun computeHorizontalScrollRange(state: RecyclerView.State): Int = offsets.live()?.rangePx() ?: super.computeHorizontalScrollRange(state)

  override fun computeHorizontalScrollExtent(state: RecyclerView.State): Int = offsets.live()?.extentPx() ?: super.computeHorizontalScrollExtent(state)
}

// An empty row the content starts with, such as a header before it has something to show. Kept at the list's start as it grows, it shows.
internal fun ListManager.growingAtStart(edgePx: Int): View? {
  val lm = views
  var position = 0
  while (true) {
    val row = lm.findViewByPosition(position++) ?: return null
    val start = if (horizontal) lm.getDecoratedLeft(row) else lm.getDecoratedTop(row)
    val end = if (horizontal) lm.getDecoratedRight(row) else lm.getDecoratedBottom(row)
    if (start != edgePx || end != edgePx) return null
    if (row.isLayoutRequested) return row
  }
}

// What each layout pass ends with, once the rows are in place.
internal fun ListManager.settle(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
  placeShortContent(state)
  endPin?.let { pinEnd(it, recycler, state) }
  cardPin?.let { pinCard(it, recycler, state) }
  focusPin?.let { pinFocus(it, recycler, state) }
}

// How far the layout pass under way scrolls to keep the visual end in view, 0 for a list that does not follow its end.
fun interface EndPin {
  fun neededPx(overflowPx: Int): Int
}

// Rows that grew push the visual end out of view, so the pass that grew them scrolls by as much before it ends.
private fun ListManager.pinEnd(pin: EndPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
  if (state.isPreLayout) return
  val overflow = endOverflowPx(state.itemCount) ?: return
  scrollAlong(pin.neededPx(overflow), recycler, state)
}

// How far a list with snap props is from the card it rests on, 0 when it is there or has none.
fun interface CardPin {
  fun neededPx(): Int
}

private const val MAX_CARD_MOVES = 3

// The pass that moved the card brings it back before it ends. The rows that come in measure too, and can move it again.
private fun ListManager.pinCard(pin: CardPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
  if (state.isPreLayout) return
  repeat(MAX_CARD_MOVES) {
    if (scrollAlong(pin.neededPx(), recycler, state) == 0) return
  }
}

// The input the user types in, which stays in view when the list changes size.
interface FocusPin {
  fun passBegan()

  fun neededPx(): Int
}

private fun ListManager.pinFocus(pin: FocusPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
  if (!state.isPreLayout) scrollAlong(pin.neededPx(), recycler, state)
}

private fun ListManager.scrollAlong(px: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int = when {
  px == 0 -> 0
  horizontal -> views.scrollHorizontallyBy(px, recycler, state)
  else -> views.scrollVerticallyBy(px, recycler, state)
}

// How far the visual end sits past the viewport, null while the row there is not laid out. RTL horizontal lists are not followed.
internal fun ListManager.endOverflowPx(count: Int): Int? {
  val lm = views
  if (count == 0 || lm.childCount == 0) return null
  if (horizontal && lm.layoutDirection == View.LAYOUT_DIRECTION_RTL) return null
  if (lm.findViewByPosition(if (reversed) 0 else count - 1) == null) return null
  var end = Int.MIN_VALUE
  for (i in 0 until lm.childCount) {
    val child = lm.getChildAt(i) ?: continue
    end = maxOf(end, if (horizontal) lm.getDecoratedRight(child) else lm.getDecoratedBottom(child))
  }
  return EndDistance.overflowPx(end, if (horizontal) lm.width - lm.paddingRight else lm.height - lm.paddingBottom)
}

// The spans each position of a grid takes: all of them for the full ones, such as sticky headers, and its own for the wide
// ones, given in order as a position and its spans one after the other. Without wide ones, rows and columns follow in O(log n).
class LaneSpans(full: IntArray, wide: IntArray = IntArray(0)) {
  private val sorted = full.filter { it >= 0 }.distinct().sorted().toIntArray()
  private val widePositions = IntArray(wide.size / 2) { wide[it * 2] }
  private val wideSpans = IntArray(wide.size / 2) { wide[it * 2 + 1] }
  private var rowsSpanCount = 0
  private var rows = IntArray(0)

  fun isFull(position: Int): Boolean = sorted.binarySearch(position) >= 0

  fun of(position: Int, spanCount: Int): Int {
    if (isFull(position)) return spanCount
    val found = widePositions.binarySearch(position)
    return if (found < 0) 1 else wideSpans[found].coerceIn(1, spanCount)
  }

  // Columns restart after each full-span row, as GridLayoutManager places them.
  fun spanIndex(position: Int, spanCount: Int): Int {
    if (widePositions.isNotEmpty()) return placed(position, spanCount).let { placedLanes[it] }
    val found = sorted.binarySearch(position)
    return if (found >= 0) 0 else (position - runStart(-found - 2)) % spanCount
  }

  fun groupIndex(position: Int, spanCount: Int): Int {
    if (widePositions.isNotEmpty()) return placed(position, spanCount).let { placedRows[it] }
    val rows = rowsFor(spanCount)
    val found = sorted.binarySearch(position)
    if (found >= 0) return rows[found]
    val previous = -found - 2
    return (if (previous >= 0) rows[previous] + 1 else 0) + (position - runStart(previous)) / spanCount
  }

  private var placedLanes = IntArray(0)
  private var placedRows = IntArray(0)
  private var placedCount = 0
  private var placedSpanCount = 0
  private var usedLanes = 0
  private var nextFull = 0
  private var nextWide = 0

  // With wide positions the ones before it decide, so each one is placed once, in order, up to the one asked for.
  private fun placed(position: Int, spanCount: Int): Int {
    if (placedSpanCount != spanCount) {
      placedSpanCount = spanCount
      placedCount = 0
      usedLanes = 0
      nextFull = 0
      nextWide = 0
    }
    if (position >= placedLanes.size) {
      val size = maxOf(position + 1, placedLanes.size * 2, 64)
      placedLanes = placedLanes.copyOf(size)
      placedRows = placedRows.copyOf(size)
    }
    while (placedCount <= position) {
      var span = 1
      if (nextWide < widePositions.size && widePositions[nextWide] == placedCount) span = wideSpans[nextWide++].coerceIn(1, spanCount)
      if (nextFull < sorted.size && sorted[nextFull] == placedCount) {
        span = spanCount
        nextFull++
      }
      val fits = usedLanes + span <= spanCount
      placedLanes[placedCount] = if (fits) usedLanes else 0
      placedRows[placedCount] = if (placedCount == 0) 0 else placedRows[placedCount - 1] + if (fits) 0 else 1
      usedLanes = placedLanes[placedCount] + span
      placedCount++
    }
    return position
  }

  private fun runStart(previousFullSpan: Int) = if (previousFullSpan >= 0) sorted[previousFullSpan] + 1 else 0

  // The row of each full-span position: the previous one's row, then the rows its run of single spans fills.
  private fun rowsFor(spanCount: Int): IntArray {
    if (spanCount == rowsSpanCount) return rows
    val next = IntArray(sorted.size)
    for (i in sorted.indices) {
      val run = sorted[i] - runStart(i - 1)
      next[i] = (if (i > 0) next[i - 1] + 1 else 0) + (run + spanCount - 1) / spanCount
    }
    rows = next
    rowsSpanCount = spanCount
    return next
  }
}

class FlumeSpanSizeLookup(private val spanCount: () -> Int) : GridLayoutManager.SpanSizeLookup() {
  var spans = LaneSpans(IntArray(0))

  override fun getSpanSize(position: Int): Int = spans.of(position, spanCount())

  // RecyclerView's own versions walk every earlier position, uncached by default.
  override fun getSpanIndex(position: Int, spanCount: Int): Int = spans.spanIndex(position, spanCount)

  override fun getSpanGroupIndex(adapterPosition: Int, spanCount: Int): Int = spans.groupIndex(adapterPosition, spanCount)
}

// inverted only reverses: stacking from the end on a reversed layout would start the list at its oldest end.
object LayoutFlags {
  fun stackFromEnd(inverted: Boolean, startRenderingFromBottom: Boolean): Boolean = !inverted && startRenderingFromBottom
}

// What the layout manager is built from. Replacing it drops every row and starts over at the first, and Fabric can deliver
// a prop again with the value it has, so only a new shape rebuilds it; stackFromEnd applies to a single column.
data class LayoutShape(
  val horizontal: Boolean,
  val numColumns: Int,
  val inverted: Boolean,
  val stackFromEnd: Boolean,
  val masonry: Boolean = false,
) {
  companion object {
    fun of(horizontal: Boolean, numColumns: Int, inverted: Boolean, startRenderingFromBottom: Boolean, masonry: Boolean = false) =
      LayoutShape(
        horizontal, numColumns, inverted, numColumns == 1 && LayoutFlags.stackFromEnd(inverted, startRenderingFromBottom),
        masonry && numColumns > 1 && !horizontal,
      )

    // A column or axis change keeps the first visible item; a new direction or stacking opens at its edge instead.
    fun keepsPosition(previous: LayoutShape?, next: LayoutShape): Boolean =
      previous != null && previous.inverted == next.inverted && previous.stackFromEnd == next.stackFromEnd
  }
}

// FlatList's flexGrow content with justifyContent: short upright content moves to its place after every layout.
private fun ListManager.placeShortContent(state: RecyclerView.State) {
  val lm = views
  if (justify == ContentJustify.Start || state.isPreLayout || lm.childCount == 0 || reversed) return
  var first = Int.MAX_VALUE
  var last = Int.MIN_VALUE
  var hasFirst = false
  var hasLast = false
  for (i in 0 until lm.childCount) {
    val child = lm.getChildAt(i) ?: continue
    first = minOf(first, if (horizontal) lm.getDecoratedLeft(child) else lm.getDecoratedTop(child))
    last = maxOf(last, if (horizontal) lm.getDecoratedRight(child) else lm.getDecoratedBottom(child))
    val position = lm.getPosition(child)
    if (position == 0) hasFirst = true
    if (position == state.itemCount - 1) hasLast = true
  }
  if (!hasFirst || !hasLast) return
  val start = if (horizontal) lm.paddingLeft else lm.paddingTop
  val end = if (horizontal) lm.width - lm.paddingRight else lm.height - lm.paddingBottom
  val shift = ContentPlacement.shift(justify, first, last, start, end)
  if (shift == 0) return
  if (horizontal) lm.offsetChildrenHorizontal(shift) else lm.offsetChildrenVertical(shift)
}

// contentContainerStyle justifyContent with flexGrow, as the share of the free space that goes before short content.
enum class ContentJustify(val lead: Float) {
  Start(0f),
  Center(0.5f),
  End(1f);

  companion object {
    fun of(value: String?): ContentJustify = when (value) {
      "center" -> Center
      "end" -> End
      else -> Start
    }
  }
}

object ContentPlacement {
  // The move that puts short content at its place in the viewport, 0 once it is there or when it fills the viewport.
  fun shift(justify: ContentJustify, firstStart: Int, lastEnd: Int, viewportStart: Int, viewportEnd: Int): Int {
    val content = lastEnd - firstStart
    val viewport = viewportEnd - viewportStart
    if (content >= viewport) return 0
    return viewportStart + ((viewport - content) * justify.lead).toInt() - firstStart
  }

  // A growing footer takes what the rows above it leave of the viewport.
  fun footerMinPx(contentStart: Int, footerStart: Int, viewportPx: Int): Int = growSharePx(viewportPx, footerStart - contentStart, 1)

  // The empty row and a growing footer split what the other rows leave evenly, as two flex: 1 rows.
  fun growSharePx(viewportPx: Int, fixedPx: Int, growers: Int): Int = maxOf(0, viewportPx - fixedPx) / maxOf(1, growers)

  // An empty list's growing rows share what its header, a footer that keeps its height and the gaps between its rows leave.
  fun emptyListGrowSharePx(viewportPx: Int, headerPx: Int, footerPx: Int, footerGrows: Boolean, rowCount: Int, mainGapPx: Int): Int {
    val fixedPx = headerPx + (if (footerGrows) 0 else footerPx) + mainGapPx * maxOf(0, rowCount - 1)
    return growSharePx(viewportPx, fixedPx, if (footerGrows) 2 else 1)
  }
}
