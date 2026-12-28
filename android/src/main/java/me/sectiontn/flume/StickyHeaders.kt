package me.sectiontn.flume

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs

// A laid-out row along the scroll axis, in px from the viewport's leading edge after padding, translation included.
data class ChildFrame(val position: Int, val start: Int, val end: Int)

data class Pinned(val index: Int, val translation: Int)

// Which sticky row is pinned and how far the next header pushes it; indices at or past the count are ignored.
// Frames count from the pin line; a header whose row has not reached it shows in place.
object StickyResolver {
  fun resolve(sticky: IntArray, children: List<ChildFrame>, count: Int, inverted: Boolean, pinnedLength: Int): Pinned? {
    val top = children.filter { it.end > 0 }.minByOrNull { it.start } ?: return null
    val valid = sticky.filter { it < count }
    val index = if (inverted) valid.firstOrNull { it >= top.position } else valid.lastOrNull { it <= top.position }
    if (index == null || children.any { it.position == index && it.start > 0 }) return null
    val pusher = if (inverted) valid.lastOrNull { it < index } else valid.firstOrNull { it > index }
    val frame = pusher?.let { p -> children.firstOrNull { it.position == p } }
    val translation = if (frame != null && frame.start < pinnedLength) frame.start - pinnedLength else 0
    return Pinned(index, translation)
  }
}

// A copy pins at the viewport's leading edge, as a ScrollView sticky header does, inside the padding across the scroll axis.
object StickyPlacement {
  // Left, top, right and bottom.
  fun margins(horizontal: Boolean, left: Int, top: Int, right: Int, bottom: Int): IntArray =
    if (horizontal) intArrayOf(0, top, right, bottom) else intArrayOf(left, 0, right, bottom)

  fun fromViewportEdge(frames: List<ChildFrame>, leadingPaddingPx: Int): List<ChildFrame> =
    frames.map { it.copy(start = it.start + leadingPaddingPx, end = it.end + leadingPaddingPx) }
}

// Where a pinned list header is drawn: on its row until the list has passed it, then at the line where headers pin, offsetPx
// from the viewport's leading edge.
object ListHeaderPlacement {
  // Frames count from the viewport's edge. Null while no row is laid out.
  fun startPx(frames: List<ChildFrame>, offsetPx: Int = 0): Int? {
    if (frames.isEmpty()) return null
    return maxOf(offsetPx, frames.firstOrNull { it.position == 0 }?.start ?: offsetPx)
  }

  // Where sticky rows pin under it, 0 while the header still moves with its row.
  fun coverPx(startPx: Int, lengthPx: Int, offsetPx: Int = 0): Int = if (startPx > offsetPx) 0 else offsetPx + lengthPx
}

// The sticky rows that keep a React copy: the pinned one and the laid-out ones, so the next is rendered before it pins.
object StickyCopies {
  fun wanted(stickyPositions: IntArray, laidOut: List<ChildFrame>, pinned: Int, isReact: (position: Int) -> Boolean): IntArray {
    val shown = laidOut.mapTo(HashSet()) { it.position }
    return stickyPositions.filter { (it == pinned || it in shown) && isReact(it) }.distinct().sorted().toIntArray()
  }
}

// A drag along the list that starts on a pinned header belongs to the list. A tap and a drag across it, such as a strip of
// filters in the header, stay with the header.
object PinnedDrag {
  fun takesOver(onPinned: Boolean, along: Float, across: Float, slopPx: Int): Boolean =
    onPinned && abs(along) > slopPx && abs(along) > abs(across)
}

// Owns the pinned copy of the current sticky row: a holder of its own, bound through the engine like any row.
class StickyHeaderHost(
  private val view: FlumeView,
  val pinnedView: FlumeCellView,
  private val holderId: Int,
  val reactPinned: FlumeSlotHolder,
  val listHeader: FlumeSlotHolder,
) {
  var indices = IntArray(0)
  var pinnedIndex = -1
    private set
  private var pinnedLength = 0

  // The sticky row whose place is at the top, -1 for none, also while its React copy is still on its way.
  var resolvedPosition = -1
    private set

  // What the pinned list header covers of the list's start, 0 while it moves with its row.
  var listHeaderPx = 0
    private set

  // The length of the pinned sticky row, 0 without one.
  val pinnedRowPx: Int get() = if (pinnedIndex >= 0) pinnedLength else 0

  // stickyHeaderConfig's offset: how far from the list's start headers pin.
  var offsetPx = 0
    set(value) {
      if (field == value) return
      field = value
      refresh(force = true)
    }

  // Where the next row under the list's header pins.
  private val rowLinePx: Int get() = if (listHeaderPx > 0) listHeaderPx else offsetPx

  // How much of the list's start the pinned headers cover.
  val coveredPx: Int get() = if (listHeaderPx > 0 || pinnedRowPx > 0) rowLinePx + pinnedRowPx else 0

  // stickyHeaderHiddenOnScroll: the line where headers pin moves up by what a scroll down hides of them.
  var hidesOnScroll = false
    set(value) {
      if (field == value) return
      field = value
      hiding.show()
      refresh(force = true)
    }
  private val hiding = HiddenHeader()

  // While an input in a pinned header has the focus, they stay.
  fun hasFocusInPinned(): Boolean = listHeader.hasFocus() || reactPinned.hasFocus() || pinnedView.hasFocus()

  fun scrolled(deltaPx: Int, fromStartPx: Int, byUser: Boolean) {
    if (!hidesOnScroll) return
    if (byUser) hiding.scrolled(deltaPx, fromStartPx, coveredPx) else hiding.moved(deltaPx, fromStartPx, coveredPx)
  }

  fun showHidden() = hiding.show()

  // A pinned React header whose content is still on its way.
  val rendering: Boolean get() = listOf(listHeader, reactPinned).any { it.slot != 0 && !it.ready }

  // The header has one view, in this host from the start, so an input inside keeps its focus while the list scrolls.
  var pinsListHeader = false
    set(value) {
      if (field == value) return
      field = value
      if (value) {
        view.showListHeaderIn(listHeader)
      } else {
        listHeaderPx = 0
        view.slots.recycle(listHeader)
        view.showListHeaderIn(null)
      }
    }

  // Of the row in pinnedView.
  private var pinnedKey = ""
  private var wanted = IntArray(0)
  private val copies = HashMap<Int, Int>()
  private var refreshing = false

  init {
    pinnedView.visibility = View.GONE
    pinnedView.onPress = { news ->
      val index = view.rows.dataIndex(pinnedIndex)
      if (index >= 0) view.emitPress(index, pinnedKey, news, holderId)
    }
    pinnedView.placeOf = { id, pressed -> view.placeOfTouch(id, pressed, holderId) }
    // A copy can render at rest, after the last layout pass wrote the origins.
    reactPinned.onReady = {
      refresh()
      view.pinnedHeaderRendered()
      view.requestOrigins()
    }
  }

  // Whether a touch in the host's coordinates lands on a pinned copy where it is drawn.
  fun contains(x: Float, y: Float): Boolean = drawnAt(pinnedView, x, y) || reactAt(x, y) != null

  // The list's header is drawn over a sticky row that a next one pushes under it.
  private fun reactAt(x: Float, y: Float): FlumeSlotHolder? = listOf(listHeader, reactPinned).firstOrNull { drawnAt(it, x, y) }

  fun textInputAt(x: Float, y: Float): Boolean {
    val at = reactAt(x, y) ?: pinnedView.takeIf { it.hasParts && drawnAt(it, x, y) } ?: return false
    return TextInputHit.at(at, x - at.left - at.translationX, y - at.top - at.translationY)
  }

  // A React copy handles its own taps; a worklet copy does where it is pressable.
  fun pressableAt(x: Float, y: Float): Boolean {
    if (reactAt(x, y) != null) return true
    val left = x - pinnedView.left - pinnedView.translationX
    val top = y - pinnedView.top - pinnedView.translationY
    return pinnedView.isClickable || pinnedView.hasPressableAt(left.toInt(), top.toInt())
  }

  // The React copy reports ready while this pins it, so a nested call is dropped.
  fun refresh(force: Boolean = false) {
    if (refreshing) return
    refreshing = true
    try {
      update(force)
    } finally {
      refreshing = false
    }
  }

  private fun update(force: Boolean) {
    val recycler = view.recycler
    val lm = recycler.layoutManager
    if (lm !is ListManager) return
    val count = recycler.adapter?.itemCount ?: 0
    val horizontal = lm.horizontal
    val edgePx = if (horizontal) recycler.paddingLeft else recycler.paddingTop
    if (pinsListHeader) placeListHeader(StickyPlacement.fromViewportEdge(view.childFrames(), edgePx), horizontal)
    if (indices.isEmpty() || count == 0 || view.storeId == 0) {
      syncCopies(IntArray(0), force)
      resolvedPosition = -1
      hide()
      return
    }
    val linePx = rowLinePx - hiding.hiddenPx
    val frames = StickyPlacement.fromViewportEdge(view.childFrames(), edgePx - linePx)
    var result = StickyResolver.resolve(indices, frames, count, lm.reversed, pinnedLength)
    resolvedPosition = result?.index ?: -1
    syncCopies(StickyCopies.wanted(indices, frames, result?.index ?: -1, view::isReactRow), force)
    if (result == null) {
      hide()
      return
    }
    if (view.isReactRow(result.index)) {
      pinnedView.endPresses()
      pinnedView.visibility = View.GONE
      pinnedView.releaseParts()
      if (!pinReact(result.index, horizontal)) return
      result = StickyResolver.resolve(indices, frames, count, lm.reversed, pinnedLength) ?: return hide()
      translate(reactPinned, horizontal, linePx + result.translation)
      return
    }
    view.slots.show(reactPinned, 0)
    if (force || result.index != pinnedIndex) {
      if (!bind(result.index, horizontal)) return hide()
      result = StickyResolver.resolve(indices, frames, count, lm.reversed, pinnedLength) ?: return hide()
    }
    place(pinnedView, horizontal)
    pinnedView.visibility = View.VISIBLE
    translate(pinnedView, horizontal, linePx + result.translation)
  }

  private fun placeListHeader(frames: List<ChildFrame>, horizontal: Boolean) {
    val start = ListHeaderPlacement.startPx(frames, offsetPx) ?: return
    listHeader.horizontal = horizontal
    place(listHeader, horizontal, lanes = false)
    if (listHeader.isLayoutRequested) layoutCopy(listHeader, horizontal, lanes = false)
    val header = listHeader.view?.takeIf { listHeader.ready }
    listHeaderPx = if (header == null) 0 else ListHeaderPlacement.coverPx(start, header.lengthPx(horizontal), offsetPx)
    translate(listHeader, horizontal, if (listHeaderPx > 0) offsetPx - hiding.hiddenPx else start)
  }

  // Each wanted sticky row keeps a STICKY slot for its key; the holder below shows the pinned one.
  private fun syncCopies(next: IntArray, force: Boolean) {
    if (!force && next.contentEquals(wanted)) return
    wanted = next
    val owner = reactPinned.owner
    val kept = HashMap<Int, Int>()
    for (position in next) {
      val index = view.rows.dataIndex(position).takeIf { it >= 0 } ?: continue
      val group = SlotGroup(view.viewTypeAt(position), pinned = true)
      kept[position] = view.slots.retain(owner, group, SlotKinds.STICKY, FlumeJni.keyAt(view.storeId, index), index)
    }
    for (slot in copies.values) if (slot !in kept.values) view.slots.drop(owner, slot)
    copies.clear()
    copies.putAll(kept)
  }

  // Until the copy has measured nothing is pinned, and the row in the list stays where it is.
  private fun pinReact(position: Int, horizontal: Boolean): Boolean {
    val slot = copies[position] ?: return false.also { hide() }
    reactPinned.horizontal = horizontal
    place(reactPinned, horizontal)
    view.slots.show(reactPinned, slot)
    val copy = reactPinned.view?.takeIf { reactPinned.ready }
    if (copy == null) {
      pinnedIndex = -1
      pinnedLength = 0
      return false
    }
    pinnedIndex = position
    pinnedLength = copy.lengthPx(horizontal)
    if (reactPinned.isLayoutRequested) layoutCopy(reactPinned, horizontal)
    return true
  }

  // index is an adapter position of a worklet row.
  private fun bind(index: Int, horizontal: Boolean): Boolean {
    pinnedView.horizontal = horizontal
    val geometry = view.geometry
    val dataIndex = view.rows.dataIndex(index).takeIf { it >= 0 } ?: return false
    val batch = FlumeJni.bind(view.storeId, holderId, dataIndex, geometry.cellWidthDp(geometry.numColumns), geometry.cellHeightDp()) ?: return false
    val key = FlumeJni.keyAt(view.storeId, dataIndex)
    if (key != pinnedKey) pinnedView.endPresses()
    pinnedKey = key
    pinnedView.apply(batch)
    if (pinnedView.hasParts) pinnedView.bindParts(key, dataIndex)
    pinnedIndex = index
    pinnedLength = if (horizontal) pinnedView.rootWidthPx else pinnedView.rootHeightPx
    layoutCopy(pinnedView, horizontal)
    return true
  }

  // A header often pins inside the host's own layout pass, which drops the layout request it makes, so the copy is measured here.
  private fun layoutCopy(copy: View, horizontal: Boolean, lanes: Boolean = true) {
    val recycler = view.recycler
    val geometry = view.geometry
    copy.forceLayout()
    val laneWidthPx = geometry.innerWidthPx - if (lanes) geometry.lanes.insetStartPx + geometry.lanes.insetEndPx else 0
    val widthSpec = if (horizontal) View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED) else View.MeasureSpec.makeMeasureSpec(laneWidthPx, View.MeasureSpec.EXACTLY)
    val heightSpec = if (horizontal) View.MeasureSpec.makeMeasureSpec(geometry.innerHeightPx, View.MeasureSpec.EXACTLY) else View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
    copy.measure(widthSpec, heightSpec)
    val (start, top, end) = margins(horizontal, lanes)
    val left = if (recycler.mirrored) view.width - end - copy.measuredWidth else start
    copy.layout(left, top, left + copy.measuredWidth, top + copy.measuredHeight)
  }

  // A sticky row is a data row, so it keeps a grid's lane insets. The list's header does not.
  private fun margins(horizontal: Boolean, lanes: Boolean): IntArray {
    val recycler = view.recycler
    val insets = view.geometry.lanes
    val start = if (lanes) insets.insetStartPx else 0
    val end = if (lanes) insets.insetEndPx else 0
    val margins = StickyPlacement.margins(
      horizontal, recycler.paddingLeft + start, recycler.paddingTop, recycler.paddingRight + end, recycler.paddingBottom,
    )
    // The copies are next to the list, which is drawn mirrored, and not in it.
    return if (recycler.mirrored) intArrayOf(margins[2], margins[1], margins[0], margins[3]) else margins
  }

  // A copy sits at the viewport's leading edge, inside the content padding across the scroll axis, full width or full height.
  private fun place(copy: View, horizontal: Boolean, lanes: Boolean = true) {
    val params = FrameLayout.LayoutParams(
      if (horizontal) ViewGroup.LayoutParams.WRAP_CONTENT else ViewGroup.LayoutParams.MATCH_PARENT,
      if (horizontal) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.TOP or Gravity.START,
    )
    val (left, top, right, bottom) = margins(horizontal, lanes)
    params.setMargins(left, top, right, bottom)
    val current = copy.layoutParams as? FrameLayout.LayoutParams
    if (current == null || current.width != params.width || current.height != params.height ||
      current.leftMargin != params.leftMargin || current.topMargin != params.topMargin ||
      current.rightMargin != params.rightMargin || current.bottomMargin != params.bottomMargin
    ) {
      copy.layoutParams = params
    }
  }

  private fun translate(copy: View, horizontal: Boolean, translation: Int) {
    copy.translationX = if (!horizontal) 0f else if (view.recycler.mirrored) -translation.toFloat() else translation.toFloat()
    copy.translationY = if (horizontal) 0f else translation.toFloat()
  }

  private fun drawnAt(copy: View, x: Float, y: Float): Boolean {
    if (copy.visibility != View.VISIBLE) return false
    val left = copy.left + copy.translationX
    val top = copy.top + copy.translationY
    return x >= left && x < left + copy.width && y >= top && y < top + copy.height
  }

  private fun hide() {
    pinnedView.endPresses()
    pinnedView.visibility = View.GONE
    pinnedView.releaseParts()
    view.slots.show(reactPinned, 0)
    pinnedIndex = -1
    pinnedLength = 0
  }
}
