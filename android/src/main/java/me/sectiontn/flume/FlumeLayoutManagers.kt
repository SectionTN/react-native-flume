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

private fun LinearLayoutManager.viewportPx(): Int =
  if (orientation == RecyclerView.VERTICAL) height - paddingTop - paddingBottom else width - paddingLeft - paddingRight

private fun OffsetSource?.live(): OffsetSource? = this?.takeIf { it.active }

private fun LinearLayoutManager.fillExtraSpace(drawDistancePx: Int, extraLayoutSpace: IntArray) {
  val extra = ExtraLayoutSpace.of(drawDistancePx, viewportPx())
  extraLayoutSpace[0] = extra
  extraLayoutSpace[1] = extra
}

class FlumeLinearLayoutManager(context: Context, orientation: Int, reverse: Boolean) :
  LinearLayoutManager(context, orientation, reverse) {
  var drawDistancePx = -1
  var onLaidOut: (() -> Unit)? = null
  var onScrolledBy: (() -> Unit)? = null
  var offsets: OffsetSource? = null
  var justify = ContentJustify.Start
  var endPin: EndPin? = null
  var cardPin: CardPin? = null
  var focusPin: FocusPin? = null

  override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
    if (!state.isPreLayout) focusPin?.passBegan()
    super.onLayoutChildren(recycler, state)
    if (justify != ContentJustify.Start) placeShortContent(this, state, justify)
    endPin?.let { pinEnd(it, recycler, state) }
    cardPin?.let { pinCard(it, recycler, state) }
    focusPin?.let { pinFocus(it, recycler, state) }
  }

  override fun calculateExtraLayoutSpace(state: RecyclerView.State, extraLayoutSpace: IntArray) =
    fillExtraSpace(drawDistancePx, extraLayoutSpace)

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
  GridLayoutManager(context, spanCount, orientation, reverse) {
  var drawDistancePx = -1
  var onLaidOut: (() -> Unit)? = null
  var onScrolledBy: (() -> Unit)? = null
  var offsets: OffsetSource? = null
  var justify = ContentJustify.Start
  var endPin: EndPin? = null
  var cardPin: CardPin? = null
  var focusPin: FocusPin? = null

  override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
    if (!state.isPreLayout) focusPin?.passBegan()
    super.onLayoutChildren(recycler, state)
    if (justify != ContentJustify.Start) placeShortContent(this, state, justify)
    endPin?.let { pinEnd(it, recycler, state) }
    cardPin?.let { pinCard(it, recycler, state) }
    focusPin?.let { pinFocus(it, recycler, state) }
  }
  val fullSpanLookup = FlumeSpanSizeLookup { this.spanCount }

  init {
    spanSizeLookup = fullSpanLookup
    // A stretched cell keeps its row's height as its measure, so a row that lost its tallest cell must measure again.
    isMeasurementCacheEnabled = false
  }

  override fun calculateExtraLayoutSpace(state: RecyclerView.State, extraLayoutSpace: IntArray) =
    fillExtraSpace(drawDistancePx, extraLayoutSpace)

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

// How far the layout pass under way scrolls to keep the visual end in view, 0 for a list that does not follow its end.
fun interface EndPin {
  fun neededPx(overflowPx: Int): Int
}

// Rows that grew push the visual end out of view, so the pass that grew them scrolls by as much before it ends.
private fun LinearLayoutManager.pinEnd(pin: EndPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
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
private fun LinearLayoutManager.pinCard(pin: CardPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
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

private fun LinearLayoutManager.pinFocus(pin: FocusPin, recycler: RecyclerView.Recycler, state: RecyclerView.State) {
  if (!state.isPreLayout) scrollAlong(pin.neededPx(), recycler, state)
}

private fun LinearLayoutManager.scrollAlong(px: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int = when {
  px == 0 -> 0
  orientation == RecyclerView.HORIZONTAL -> scrollHorizontallyBy(px, recycler, state)
  else -> scrollVerticallyBy(px, recycler, state)
}

// How far the visual end sits past the viewport, null while the row there is not laid out. RTL horizontal lists are not followed.
internal fun LinearLayoutManager.endOverflowPx(count: Int): Int? {
  if (count == 0 || childCount == 0) return null
  val horizontal = orientation == RecyclerView.HORIZONTAL
  if (horizontal && layoutDirection == View.LAYOUT_DIRECTION_RTL) return null
  if (findViewByPosition(if (reverseLayout) 0 else count - 1) == null) return null
  var end = Int.MIN_VALUE
  for (i in 0 until childCount) {
    val child = getChildAt(i) ?: continue
    end = maxOf(end, if (horizontal) getDecoratedRight(child) else getDecoratedBottom(child))
  }
  return EndDistance.overflowPx(end, if (horizontal) width - paddingRight else height - paddingBottom)
}

// The positions that take every span of a grid row, the sticky headers; rows and columns follow from them in O(log n).
class FullSpans(positions: IntArray) {
  private val sorted = positions.filter { it >= 0 }.distinct().sorted().toIntArray()
  private var rowsSpanCount = 0
  private var rows = IntArray(0)

  fun contains(position: Int): Boolean = sorted.binarySearch(position) >= 0

  // Columns restart after each full-span row, as GridLayoutManager places them.
  fun spanIndex(position: Int, spanCount: Int): Int {
    val found = sorted.binarySearch(position)
    return if (found >= 0) 0 else (position - runStart(-found - 2)) % spanCount
  }

  fun groupIndex(position: Int, spanCount: Int): Int {
    val rows = rowsFor(spanCount)
    val found = sorted.binarySearch(position)
    if (found >= 0) return rows[found]
    val previous = -found - 2
    return (if (previous >= 0) rows[previous] + 1 else 0) + (position - runStart(previous)) / spanCount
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

// Sticky header rows take every span; everything else takes one.
class FlumeSpanSizeLookup(private val spanCount: () -> Int) : GridLayoutManager.SpanSizeLookup() {
  var fullSpans = FullSpans(IntArray(0))

  override fun getSpanSize(position: Int): Int = if (fullSpans.contains(position)) spanCount() else 1

  // RecyclerView's own versions walk every earlier position, uncached by default.
  override fun getSpanIndex(position: Int, spanCount: Int): Int = fullSpans.spanIndex(position, spanCount)

  override fun getSpanGroupIndex(adapterPosition: Int, spanCount: Int): Int = fullSpans.groupIndex(adapterPosition, spanCount)
}

// inverted only reverses: stacking from the end on a reversed layout would start the list at its oldest end.
object LayoutFlags {
  fun stackFromEnd(inverted: Boolean, startRenderingFromBottom: Boolean): Boolean = !inverted && startRenderingFromBottom
}

// What the layout manager is built from. Replacing it drops every row and starts over at the first, and Fabric can deliver
// a prop again with the value it has, so only a new shape rebuilds it; stackFromEnd applies to a single column.
data class LayoutShape(val horizontal: Boolean, val numColumns: Int, val inverted: Boolean, val stackFromEnd: Boolean) {
  companion object {
    fun of(horizontal: Boolean, numColumns: Int, inverted: Boolean, startRenderingFromBottom: Boolean) =
      LayoutShape(horizontal, numColumns, inverted, numColumns == 1 && LayoutFlags.stackFromEnd(inverted, startRenderingFromBottom))

    // A column or axis change keeps the first visible item; a new direction or stacking opens at its edge instead.
    fun keepsPosition(previous: LayoutShape?, next: LayoutShape): Boolean =
      previous != null && previous.inverted == next.inverted && previous.stackFromEnd == next.stackFromEnd
  }
}

// FlatList's flexGrow content with justifyContent: short upright content moves to its place after every layout.
internal fun placeShortContent(lm: LinearLayoutManager, state: RecyclerView.State, justify: ContentJustify) {
  if (state.isPreLayout || lm.childCount == 0 || lm.reverseLayout) return
  val horizontal = lm.orientation == RecyclerView.HORIZONTAL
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
