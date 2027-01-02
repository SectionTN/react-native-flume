package me.sectiontn.flume

import android.graphics.PointF
import android.graphics.Rect
import android.util.SparseArray
import android.view.View
import android.view.View.MeasureSpec
import android.view.accessibility.AccessibilityEvent
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.max
import kotlin.math.roundToInt

// An item of a masonry list, in px of the content.
data class Tile(val position: Int, val left: Int, val top: Int, val width: Int, val height: Int) {
  val bottom: Int get() = top + height

  companion object {
    // From five numbers for each: position, x, y, width and height. The sides round on their own, so columns keep their gap.
    fun listOf(values: DoubleArray): List<Tile> = List(values.size / 5) { i ->
      val at = 5 * i
      val left = values[at + 1].roundToInt()
      val right = (values[at + 1] + values[at + 3]).roundToInt()
      Tile(values[at].toInt(), left, values[at + 2].roundToInt(), right - left, values[at + 4].roundToInt())
    }
  }
}

object WallPlace {
  // Where the edge of an item goes that a scroll asked for: its top, or its bottom in a reversed list.
  fun askedEdgePx(offsetPx: Int, reversed: Boolean, heightPx: Int, paddingTopPx: Int, paddingBottomPx: Int): Int =
    if (reversed) heightPx - paddingBottomPx - offsetPx else paddingTopPx + offsetPx

  // A reversed list keeps its place from the bottom, which a list that gets smaller moves. The room for the keyboard leaves it where it is.
  fun keptEdgePx(edgePx: Int, reversed: Boolean, laidEndPx: Int, endPx: Int, roomGrownPx: Int = 0): Int =
    if (reversed) edgePx + endPx - laidEndPx + roomGrownPx else edgePx

  // The items on screen with one of them at that edge, and those up to leadPx before them. The list stops at its ends.
  fun landed(wall: Wall, position: Int, edgePx: Int, reversed: Boolean, heightPx: Int, leadPx: Int = 0): IntRange {
    val tile = wall.tile(position)
    val offsetPx = ((if (reversed) tile.bottom else tile.top) - edgePx).coerceIn(0, max(0, wall.contentPx() - heightPx))
    val shown = if (reversed) wall.tiles(offsetPx, offsetPx + heightPx + leadPx) else wall.tiles(offsetPx - leadPx, offsetPx + heightPx)
    return if (shown.isEmpty()) position..position else shown.first().position..shown.last().position
  }

  // The item the content ends with, which is not the last one when that is in a shorter column.
  fun lastOf(tiles: List<Tile>, reversed: Boolean): Int? = (if (reversed) tiles.minByOrNull { it.top } else tiles.maxByOrNull { it.bottom })?.position
}

// Where the shared model puts the items of a masonry list.
interface Wall {
  // The ones between two offsets of the content, by position.
  fun tiles(fromPx: Int, toPx: Int): List<Tile>

  fun tile(position: Int): Tile

  fun contentPx(): Int

  // The laid-out children got their lengths, which can move the items after them.
  fun measured()

  // Every item before this one gets its length. One above the screen that got it later would move its column alone.
  fun measureBefore(position: Int)

  // They are on screen, so they keep their columns.
  fun shown(first: Int, last: Int)

  // The user sees what is between two offsets, so rows before it that get their length later move nothing in there.
  fun seen(fromPx: Int, toPx: Int)

  // Whether an item stays where it is while others change. One that waits for its length can grow upwards, away from the others.
  fun stays(position: Int): Boolean

  // The items that need their lengths before one shows at the top, so that the columns can end level out of view. The nearest first.
  fun ahead(position: Int, most: Int): IntArray
}

// Lays out a vertical list whose items go under the shortest column. The model says where each one is, and gets its length
// as soon as it is bound.
class FlumeMasonryLayoutManager(override val reversed: Boolean, private val wall: Wall) :
  RecyclerView.LayoutManager(), ListManager, RecyclerView.SmoothScroller.ScrollVectorProvider {
  override val views: RecyclerView.LayoutManager get() = this
  override val horizontal get() = false
  override val stacksFromEnd get() = false
  override var drawDistancePx = -1
  override var keyboardRoomPx = 0
  override var onLaidOut: (() -> Unit)? = null
  override var onScrolledBy: (() -> Unit)? = null
  override var offsets: OffsetSource? = null
  override var justify = ContentJustify.Start
  override var endPin: EndPin? = null
  override var cardPin: CardPin? = null
  override var focusPin: FocusPin? = null

  // An item and where its top goes on screen, or its bottom in a reversed list.
  private class Hold(val position: Int, val edgePx: Int)

  // The position and the offset a scroll asked for, whose place on screen the next layout pass knows.
  private var asked: Pair<Int, Int>? = null
  private var offsetPx = 0
  private var laidEndPx = 0
  private var laidRoomPx = 0
  private val insets = Rect()

  private val maxOffsetPx get() = max(0, wall.contentPx() - height)

  override fun generateDefaultLayoutParams() =
    RecyclerView.LayoutParams(RecyclerView.LayoutParams.MATCH_PARENT, RecyclerView.LayoutParams.WRAP_CONTENT)

  override fun isAutoMeasureEnabled() = true

  override fun canScrollVertically() = true

  override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
    if (state.itemCount == 0) {
      removeAndRecycleAllViews(recycler)
      offsetPx = 0
      return
    }
    focusPin?.passBegan()
    val endPx = height - paddingBottom
    val hold = asked?.let { (position, offset) ->
      Hold(position.coerceIn(0, state.itemCount - 1), WallPlace.askedEdgePx(offset, reversed, height, paddingTop, paddingBottom))
    } ?: held(state.itemCount)?.let { Hold(it.position, WallPlace.keptEdgePx(it.edgePx, reversed, laidEndPx, endPx, keyboardRoomPx - laidRoomPx)) }
    laidEndPx = endPx
    laidRoomPx = keyboardRoomPx
    hold?.let { wall.measureBefore(it.position) }
    detachAndScrapAttachedViews(recycler)
    // With no item to hold, the list is at its first one, which is at the bottom of a reversed list.
    fill(recycler) { (if (hold != null) offsetOf(hold) else if (reversed) maxOffsetPx else 0).coerceIn(0, maxOffsetPx) }
    settle(recycler, state)
  }

  override fun onLayoutCompleted(state: RecyclerView.State?) {
    super.onLayoutCompleted(state)
    asked = null
    onLaidOut?.invoke()
  }

  override fun scrollVerticallyBy(dy: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int {
    val hold = held(state.itemCount)
    if (dy == 0 || hold == null) return 0
    var moved = 0
    fill(recycler) {
      val offset = (offsetOf(hold) + dy).coerceIn(0, maxOffsetPx)
      moved = offset - offsetOf(hold)
      offset
    }
    onScrolledBy?.invoke()
    // Lengths that came in can leave less to scroll than there was, which is no scroll the other way.
    return if (dy > 0) moved.coerceIn(0, dy) else moved.coerceIn(dy, 0)
  }

  override fun scrollToPositionWithOffset(position: Int, offset: Int) {
    asked = position to offset
    requestLayout()
  }

  override fun scrollToPosition(position: Int) = scrollToPositionWithOffset(position, 0)

  private fun offsetOf(hold: Hold): Int {
    val tile = wall.tile(hold.position)
    return (if (reversed) tile.bottom else tile.top) - hold.edgePx
  }

  // The first item in view stays where it is while others change. One that the new data drops hands over to the next, and one
  // out of view stands in when none is left.
  private fun held(count: Int): Hold? {
    val there = (0 until childCount).mapNotNull(::getChildAt).filter {
      !(it.layoutParams as RecyclerView.LayoutParams).isItemRemoved && getPosition(it) in 0 until count
    }
    val first = growingAtStart(if (reversed) laidEndPx else paddingTop)?.takeIf(there::contains)
      ?: there.filter(::isInView).let { inView -> inView.filter { wall.stays(getPosition(it)) }.ifEmpty { inView } }.ifEmpty { there }.minByOrNull(::getPosition)
    return first?.let { Hold(getPosition(it), if (reversed) getDecoratedBottom(it) else getDecoratedTop(it)) }
  }

  private fun isInView(child: View) = getDecoratedBottom(child) > paddingTop && getDecoratedTop(child) < height - paddingBottom

  // Binds what shows around an offset, until all of it has its length. The offset is asked for again after each round, since
  // the lengths that came in can move the item it holds.
  private fun fill(recycler: RecyclerView.Recycler, above: Int = 0, below: Int = 0, offsetNow: () -> Int) {
    val extra = ExtraLayoutSpace.of(drawDistancePx, height - paddingTop - paddingBottom + keyboardRoomPx)
    val tilesAt = { offset: Int -> ahead(wall.tiles(offset - extra - above, offset + height + extra + below), offset) }
    val bound = SparseArray<View>(childCount + 8)
    for (i in 0 until childCount) getChildAt(i)?.let { bound.put(getPosition(it), it) }
    var offset = offsetNow()
    var tiles = tilesAt(offset)
    for (round in 0 until MAX_ROUNDS) {
      var added = false
      for (tile in tiles) {
        if (bound.indexOfKey(tile.position) >= 0) continue
        bound.put(tile.position, add(recycler, tile, bound))
        added = true
      }
      if (!added) break
      wall.measured()
      offset = offsetNow()
      tiles = tilesAt(offset)
    }
    offsetPx = offset
    val around = tiles.filter { it.top < offset + height + extra + below && it.bottom > offset - extra - above }
    if (around.isNotEmpty()) wall.shown(around.first().position, around.last().position)
    wall.seen(offset, offset + height)
    for (tile in tiles) {
      place(bound.get(tile.position) ?: continue, tile, offset)
      bound.remove(tile.position)
    }
    for (i in 0 until bound.size()) removeAndRecycleView(bound.valueAt(i), recycler)
  }

  // With the items that the wall wants to measure before the list gets there.
  private fun ahead(tiles: List<Tile>, offset: Int): List<Tile> {
    val first = tiles.firstOrNull { it.top < offset + height && it.bottom > offset }?.position ?: return tiles
    val there = tiles.mapTo(HashSet()) { it.position }
    val more = wall.ahead(first, there.size + AHEAD_ITEMS).filterNot(there::contains).take(AHEAD_ITEMS)
    return if (more.isEmpty()) tiles else (more.map(wall::tile) + tiles).sortedBy { it.position }
  }

  // The children are in the order of their positions, which screen readers and the focus follow.
  private fun add(recycler: RecyclerView.Recycler, tile: Tile, bound: SparseArray<View>): View {
    val view = recycler.getViewForPosition(tile.position)
    val at = bound.indexOfKey(tile.position).inv()
    addView(view, if (at < bound.size()) indexOf(bound.valueAt(at)) else -1)
    measure(view, tile.width)
    return view
  }

  private fun indexOf(view: View): Int = (0 until childCount).first { getChildAt(it) === view }

  private fun measure(view: View, widthPx: Int) {
    // A view that was in a grid still has the gaps of its old place.
    calculateItemDecorationsForChild(view, insets)
    val heightSpec = getChildMeasureSpec(height, heightMode, 0, view.layoutParams.height, true)
    view.measure(MeasureSpec.makeMeasureSpec(widthPx - insets.left - insets.right, MeasureSpec.EXACTLY), heightSpec)
  }

  private fun place(view: View, tile: Tile, offset: Int) {
    measure(view, tile.width)
    val top = tile.top - offset
    val still = !view.isLayoutRequested && view.left == tile.left && view.width == tile.width && view.height == tile.height
    if (still) view.offsetTopAndBottom(top - view.top) else layoutDecorated(view, tile.left, top, tile.left + tile.width, top + tile.height)
  }

  override fun findFirstVisibleItemPosition(): Int = visible().minOrNull() ?: RecyclerView.NO_POSITION

  override fun findLastVisibleItemPosition(): Int = visible().maxOrNull() ?: RecyclerView.NO_POSITION

  private fun visible(): List<Int> = (0 until childCount).mapNotNull { i -> getChildAt(i)?.takeIf(::isInView)?.let(::getPosition) }

  // Screen readers say which rows are in view after a scroll.
  override fun onInitializeAccessibilityEvent(event: AccessibilityEvent) {
    super.onInitializeAccessibilityEvent(event)
    if (childCount == 0) return
    event.fromIndex = findFirstVisibleItemPosition()
    event.toIndex = findLastVisibleItemPosition()
  }

  // The focus found no row to go to, so a third of a screen more is laid out, as LinearLayoutManager does.
  override fun onFocusSearchFailed(focused: View, direction: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): View? {
    val down = when (direction) {
      View.FOCUS_DOWN -> true
      View.FOCUS_UP -> false
      View.FOCUS_FORWARD -> !reversed
      View.FOCUS_BACKWARD -> reversed
      else -> return null
    }
    val from = findContainingItemView(focused) ?: return null
    val hold = held(state.itemCount) ?: return null
    val more = height / 3
    fill(recycler, if (down) 0 else more, if (down) more else 0) { offsetOf(hold).coerceIn(0, maxOffsetPx) }
    return (0 until childCount).mapNotNull(::getChildAt)
      .filter { it !== from && it.hasFocusable() && if (down) it.top > from.top else it.bottom < from.bottom }
      .minByOrNull { if (down) it.top - from.top else from.bottom - it.bottom }
  }

  override fun computeScrollVectorForPosition(targetPosition: Int): PointF? {
    if (childCount == 0 || targetPosition !in 0 until itemCount) return null
    return PointF(0f, if (wall.tile(targetPosition).top < offsetPx + paddingTop) -1f else 1f)
  }

  override fun collectAdjacentPrefetchPositions(dx: Int, dy: Int, state: RecyclerView.State, registry: LayoutPrefetchRegistry) {
    if (childCount == 0 || dy == 0) return
    val extra = ExtraLayoutSpace.of(drawDistancePx, height - paddingTop - paddingBottom + keyboardRoomPx)
    val edge = if (dy > 0) offsetPx + height + extra else offsetPx - extra
    for (tile in wall.tiles(minOf(edge, edge + dy), maxOf(edge, edge + dy))) {
      val distance = if (dy > 0) tile.top - edge else edge - tile.bottom
      // The ones that reach over the edge are laid out.
      if (distance >= 0) registry.addPosition(tile.position, distance)
    }
  }

  // True says the focus was handled, so the list stays where it is.
  override fun onRequestChildFocus(parent: RecyclerView, state: RecyclerView.State, child: View, focused: View?): Boolean =
    (parent as? FlumeRecyclerView)?.scrollsChildToFocus == false || super.onRequestChildFocus(parent, state, child, focused)

  override fun computeVerticalScrollOffset(state: RecyclerView.State): Int = offsets?.takeIf { it.active }?.offsetPx() ?: offsetPx

  override fun computeVerticalScrollRange(state: RecyclerView.State): Int = offsets?.takeIf { it.active }?.rangePx() ?: wall.contentPx()

  override fun computeVerticalScrollExtent(state: RecyclerView.State): Int = offsets?.takeIf { it.active }?.extentPx() ?: height

  private companion object {
    // Each round measures what the one before brought in, and the lengths settle after two or three.
    const val MAX_ROUNDS = 12

    // A few at a time, so that they do not hold up the rows on the screen.
    const val AHEAD_ITEMS = 12
  }
}
