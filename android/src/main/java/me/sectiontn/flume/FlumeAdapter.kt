package me.sectiontn.flume

import android.content.Context
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView

class FlumeAdapter(
  private val context: Context,
  private val measurer: FlumeTextMeasurer,
  private val natives: NativeViews,
  private val recycler: RecyclerView,
  private val slots: FlumeSlots,
  private val model: OffsetModel,
) : RecyclerView.Adapter<FlumeAdapter.Holder>(), FlumeStoreListener, ListNotifier {
  class Holder(val view: View) : RecyclerView.ViewHolder(view) {
    val cell: FlumeCellView? get() = view as? FlumeCellView
    val slot: FlumeSlotHolder? get() = view as? FlumeSlotHolder
  }

  private val density = context.resources.displayMetrics.density
  val geometry = ListGeometry(density)
  private val attached = AttachTracker()
  var onRowChanged: ((id: Long, react: Boolean) -> Unit)? = null

  // Of the cells that are React rows from the next layout on, by the id of the row.
  val pictures = HashMap<Long, Pictures>()
  var onPress: ((position: Int, news: PressNews, holderId: Int) -> Unit)? = null
  var placeOf: ((pressId: String?, pressed: View, holderId: Int) -> PressPoint)? = null
  var onImage: ((key: String, news: ImageNews) -> Unit)? = null
  var onNodeLayout: ((key: String, id: String, frame: FloatArray) -> Unit)? = null
  var onTextLines: ((key: String, id: String, lines: FloatArray) -> Unit)? = null
  var spans = LaneSpans(IntArray(0))
  var onFirstData: (() -> Unit)? = null
  // Every row binds again at the same data, which the list lays out without item animations.
  var onRebindAll: (() -> Unit)? = null
  var onReplaceAll: (() -> Unit)? = null
  var onDataChanged: ((reset: Boolean, trigger: FollowTrigger) -> Unit)? = null
  // Rows came, went or changed places. The function gives a row's new position, null once it is gone.
  var onRowsMoved: ((after: (Int) -> Int?) -> Unit)? = null
  // Only the lengths the app knows changed, which moves the items of a masonry list.
  var onLengthsTaken: (() -> Unit)? = null
  var onStickyIndicesChanged: (() -> Unit)? = null
  // Shows the list's header above the list, whose row then only keeps its place.
  var listHeaderHolder: FlumeSlotHolder? = null
    set(value) {
      if (field === value) return
      field = value
      if (rows.header) notifyItemChanged(0)
    }
  // Data indices of the applied data, from the store with each data change.
  var stickyIndices = IntArray(0)
    private set

  // Its rows with no separator after them.
  var separatorBreaks = IntArray(0)
    private set

  // Its rows that take more than one column, each index followed by its columns.
  var wideRows = IntArray(0)
    private set
  val parts = RowParts(slots, ::allocateHolderId)
  var rowsPressable = false
  var pressesById = false
  var takesLongPress = false
  var anchorConfig = AnchorConfig()
  // The end follow keeps the visual bottom itself, so anchoring's bottom autoscroll stays out of its way.
  var followsEnd = false
  // Whether the end follow takes a data change, which then leaves no scroll to anchoring.
  var followsChange: ((FollowTrigger) -> Boolean)? = null
  var onAutoscroll: ((index: Int, viewPosition: Float, animated: Boolean) -> Unit)? = null
  private val storeId get() = attached.storeId
  var rows = ListRows()
    private set
  private var nextCellId = 1
  private var rightToLeft = false
  private var swapsSides = false

  // A new size or font scale drops every measured text and rebinds the visible rows at the new size.
  fun onViewportChanged(widthPx: Int, heightPx: Int, fontScale: Float): Boolean {
    val changed = geometry.update(widthPx, heightPx, fontScale)
    if (changed) rebindAll()
    return changed
  }

  // Orientation, columns, lanes and padding come from the host. A change of the cell size rebinds every row.
  fun configure(horizontal: Boolean, numColumns: Int, inverted: Boolean, paddingPx: IntArray, lanes: Lanes) {
    if (!geometry.configure(horizontal, numColumns, inverted, paddingPx, lanes)) return
    sendRowShape()
    rebindAll()
  }

  // Worklet rows turn with the list, as React's rows do.
  fun setDirection(rightToLeft: Boolean, swapsSides: Boolean): Boolean {
    if (rightToLeft == this.rightToLeft && swapsSides == this.swapsSides) return false
    this.rightToLeft = rightToLeft
    this.swapsSides = swapsSides
    sendRowShape()
    rebindAll()
    return true
  }

  // The engine composes worklet separators with the shape the rows are laid out with.
  private fun sendRowShape() {
    if (storeId == 0) return
    val lanes = if (geometry.horizontal) 1 else geometry.numColumns
    FlumeJni.setRowShape(storeId, geometry.horizontal, geometry.inverted, lanes, rightToLeft, swapsSides)
  }

  private fun rebindAll() {
    onRebindAll?.invoke()
    model.invalidateLengths()
    measurer.invalidate()
    if (storeId != 0) FlumeJni.invalidateMeasures(storeId)
    // React grid cells take their width from JS, which learns it from the slot snapshot.
    val grid = geometry.ready && !geometry.horizontal && geometry.numColumns > 1
    slots.cellWidthDp = if (grid) geometry.cellWidthDp(1) else -1f
    slots.widthDp = geometry.widthDp
    slots.flush()
    notifyDataSetChanged()
  }

  init {
    setHasStableIds(true)
  }

  // The holders and their trees survive a detach; a re-attach reloads the rows from the engine's current order.
  fun attach(storeId: Int) {
    if (this.storeId != 0 && this.storeId != storeId) detach()
    val previousStore = this.storeId
    val previousCount = rows.dataCount
    val reload = attached.onAttach(storeId)
    val attachedCount = FlumeJni.attach(storeId, this, measurer, density)
    sendRowShape()
    val sticky = FlumeJni.stickyIndices(storeId)
    val breaks = FlumeJni.separatorBreaks(storeId)
    val wide = FlumeJni.wideRows(storeId)
    val marksChanged = !sticky.contentEquals(stickyIndices) || !breaks.contentEquals(separatorBreaks) || !wide.contentEquals(wideRows)
    stickyIndices = sticky
    takeMarks(breaks, wide)
    if (reload || attachedCount != rows.dataCount) {
      val first = setCount(attachedCount)
      if (ModelOps.resetsOnAttach(previousStore, storeId, previousCount, attachedCount)) {
        model.reset(storeId, rows)
        onRowsMoved?.invoke { null }
      } else {
        model.keepRows(storeId)
        model.invalidateLengths(resized = false)
        model.takeKnown()
      }
      model.share(storeId)
      notifyDataSetChanged()
      onDataChanged?.invoke(true, FollowTrigger.Data)
      if (first) onFirstData?.invoke()
    } else {
      model.keepRows(storeId)
      model.share(storeId)
      if (marksChanged) {
        onStickyIndicesChanged?.invoke()
        refreshDecorations()
      }
      if (model.takeKnown()) onLengthsTaken?.invoke()
    }
  }

  private fun takeMarks(breaks: IntArray, wide: IntArray) {
    separatorBreaks = breaks
    model.setBreaks(breaks)
    wideRows = wide
    model.setWideRows(wide)
    model.setKnown(storeId, geometry.density)
  }

  fun detach() {
    if (storeId == 0) return
    FlumeJni.detach(storeId)
    attached.onDetach()
  }

  override fun onListChanged(
    reset: Boolean,
    removed: IntArray,
    inserted: IntArray,
    moved: IntArray,
    changed: IntArray,
    count: Int,
    sticky: IntArray,
    sameRows: Boolean,
  ) {
    stickyIndices = sticky
    val breaks = FlumeJni.separatorBreaks(storeId)
    val wide = FlumeJni.wideRows(storeId)
    // Other sticky rows or breaks alone move no row: only the pinned and full-span rows and the lines change.
    if (!reset && removed.isEmpty() && inserted.isEmpty() && moved.isEmpty() && changed.isEmpty() && count == rows.dataCount) {
      takeMarks(breaks, wide)
      model.keepRows(storeId)
      onStickyIndicesChanged?.invoke()
      refreshDecorations()
      if (model.takeKnown()) onLengthsTaken?.invoke()
      return
    }
    // The empty row comes and goes with the data, which the store's operations do not know about.
    val reload = ModelOps.reloads(reset, rows, rows.copy(dataCount = count))
    val before = if (reload) null else anchorState()
    // After the anchor, which reads the rows on screen.
    takeMarks(breaks, wide)
    val anchorLost = !reload && AnchorPolicy.losesEveryRow(dataIndicesInView(), removed)
    val nearest = if (anchorLost) anchorState(nearStart = true) else null
    val previous = rows
    val first = setCount(count)
    if (reload && previous.dataCount > 0 && count > 0) onReplaceAll?.invoke()
    // Rows for an empty list open it, so they never count as an append.
    val trigger = if (first) FollowTrigger.Data else FollowTriggers.of(reload, removed, inserted, moved, count, geometry.inverted)
    // Only what draws the rows changed, so each one keeps its length and its column until it measures again.
    val same = reload && sameRows && previous == rows
    // A list that keeps its offset shows other rows next, so none of these has to stay.
    if (anchorConfig.disabled) model.see(0, 0, 0)
    if (same) {
      model.keepRows(storeId)
      model.invalidateLengths(resized = false)
    } else if (reload) model.reset(storeId, rows)
    else model.apply(storeId, rows, false, removed, inserted, moved, changed, rows.fullSpanPositions(sticky))
    ListOpsApplier.apply(reload, removed, inserted, moved, changed, this)
    if (reload || removed.isNotEmpty() || inserted.isNotEmpty() || moved.isNotEmpty()) {
      onRowsMoved?.invoke { position ->
        if (same) position else if (reload) null else previous.positionIn(rows, position) { ListOpsApplier.indexAfter(it, removed, inserted, moved) }
      }
    }
    refreshDecorations()
    reindexSlots()
    val kept = nearest?.takeIf { !anchorConfig.disabled }?.let {
      val index = previous.dataIndex(it.firstVisiblePosition)
      if (index < 0) it else it.copy(firstVisiblePosition = AnchorPolicy.placeOf(index, removed, inserted, moved) + rows.headerCount)
    }
    anchor(kept ?: before, inserted, count, anchorLost, scrolls = followsChange?.invoke(trigger) != true)
    onDataChanged?.invoke(reload, trigger)
    if (first) onFirstData?.invoke()
  }

  // The rows in view, before the operations apply; a row on its way out has no position.
  private fun dataIndicesInView(): IntArray = (0 until recycler.childCount)
    .map { recycler.getChildAt(it) }
    .filter {
      if (geometry.horizontal) it.right > recycler.paddingLeft && it.left < recycler.width - recycler.paddingRight
      else it.bottom > recycler.paddingTop && it.top < recycler.height - recycler.paddingBottom
    }
    .map { recycler.getChildAdapterPosition(it) }
    .filter { it != RecyclerView.NO_POSITION }
    .map { rows.dataIndex(it) }
    .toIntArray()

  // Inserts and removes shift rows without a rebind; a React cell's index follows its holder's new position.
  private fun reindexSlots() {
    for (i in 0 until recycler.childCount) {
      val holder = recycler.getChildViewHolder(recycler.getChildAt(i)) as? Holder ?: continue
      holder.slot?.let { slots.reindex(it, rows.dataIndex(holder.bindingAdapterPosition)) }
      holder.cell?.moveParts(rows.dataIndex(holder.bindingAdapterPosition))
    }
  }

  // Inserts touching the content start or end map to the visual edges through the orientation.
  private fun anchor(before: AnchorState?, inserted: IntArray, count: Int, anchorLost: Boolean, scrolls: Boolean) {
    var atStart = false
    var atEnd = false
    for (i in inserted.indices step 2) {
      if (inserted[i] == 0) atStart = true
      if (inserted[i] + inserted[i + 1] == count) atEnd = true
    }
    val inverted = geometry.inverted
    val atVisualBottom = (if (inverted) atStart else atEnd) && !followsEnd
    val decision = AnchorPolicy.decide(anchorConfig, before, if (inverted) atEnd else atStart, atVisualBottom, anchorLost)
    decision.restore?.let { (position, offset) ->
      // A shorter list keeps its last row in view; RecyclerView ignores a position past the count.
      recycler.listManager?.scrollToPositionWithOffset(minOf(position, rows.itemCount - 1), offset)
    }
    decision.scrollTo?.takeIf { scrolls }?.let { edge ->
      val (index, viewPosition) = AnchorTargets.indexFor(edge, rows.itemCount, inverted)
      recycler.post { onAutoscroll?.invoke(index, viewPosition, decision.animated) }
    }
  }

  // The visually topmost row still in view, or the one nearest the content start, with its offset the way the layout manager
  // restores it.
  fun anchorState(nearStart: Boolean = false): AnchorState? {
    val lm = recycler.layoutManager
    if (lm !is ListManager) return null
    val horizontal = geometry.horizontal
    val padStart = if (horizontal) recycler.paddingLeft else recycler.paddingTop
    val padEnd = if (horizontal) recycler.width - recycler.paddingRight else recycler.height - recycler.paddingBottom
    val fromEnd = nearStart && lm.reversed
    var top: View? = null
    var topStart = Int.MAX_VALUE
    for (i in 0 until lm.childCount) {
      val child = lm.getChildAt(i) ?: continue
      val start = if (horizontal) lm.getDecoratedLeft(child) else lm.getDecoratedTop(child)
      val end = if (horizontal) lm.getDecoratedRight(child) else lm.getDecoratedBottom(child)
      val further = if (fromEnd) start >= padEnd || (top != null && start <= topStart) else start >= topStart
      if (end <= padStart || further) continue
      topStart = start
      top = child
    }
    val child = top ?: return null
    val position = lm.getPosition(child)
    if (position == RecyclerView.NO_POSITION) return null
    val offset = if (!lm.reversed) {
      topStart - padStart
    } else if (horizontal) {
      recycler.width - recycler.paddingRight - lm.getDecoratedRight(child)
    } else {
      recycler.height - recycler.paddingBottom - lm.getDecoratedBottom(child)
    }
    val scrollOffset = if (horizontal) recycler.computeHorizontalScrollOffset() else recycler.computeVerticalScrollOffset()
    val range = if (horizontal) recycler.computeHorizontalScrollRange() else recycler.computeVerticalScrollRange()
    val extent = if (horizontal) recycler.computeHorizontalScrollExtent() else recycler.computeVerticalScrollExtent()
    return AnchorState(position, offset, scrollOffset, range - scrollOffset - extent, if (horizontal) geometry.innerWidthPx else geometry.innerHeightPx)
  }

  fun allocateHolderId(): Int = nextCellId++

  // Sticky rows bind at the full width in a grid, so a change of the set rebinds the rows that switched.
  fun onStickyChanged(previous: Set<Int>, next: Set<Int>) {
    if (geometry.numColumns <= 1 || previous == next) return
    for (position in (previous - next) + (next - previous)) if (position < rows.itemCount) notifyItemChanged(position)
    refreshDecorations()
  }

  // Whether the data went from empty to filled. The callers run onFirstData once the model holds the new rows.
  private fun setCount(next: Int): Boolean {
    val first = rows.dataCount == 0 && next > 0
    rows = rows.copy(dataCount = next)
    return first
  }

  override fun reset() = notifyDataSetChanged()

  override fun removed(index: Int, count: Int) = notifyItemRangeRemoved(index + rows.headerCount, count)

  override fun inserted(index: Int, count: Int) = notifyItemRangeInserted(index + rows.headerCount, count)

  override fun moved(from: Int, to: Int) = notifyItemMoved(from + rows.headerCount, to + rows.headerCount)

  override fun changed(index: Int) {
    val position = index + rows.headerCount
    onRowChanged?.invoke(getItemId(position), ViewTypes.isReact(getItemViewType(position)))
    notifyItemChanged(position)
  }

  override fun getItemCount(): Int = rows.itemCount

  override fun getItemViewType(position: Int): Int = when (rows.kind(position)) {
    RowKind.HEADER -> ViewTypes.HEADER
    RowKind.EMPTY -> ViewTypes.EMPTY
    RowKind.FOOTER -> ViewTypes.FOOTER
    RowKind.DATA -> FlumeJni.viewType(storeId, rows.dataIndex(position))
  }

  // Item ids start at 1, so the list components take ids no item can have.
  override fun getItemId(position: Int): Long = when (rows.kind(position)) {
    RowKind.HEADER -> -2L
    RowKind.EMPTY -> -3L
    RowKind.FOOTER -> -4L
    RowKind.DATA -> FlumeJni.itemId(storeId, rows.dataIndex(position))
  }

  // The list components are adapter rows around the data; the empty row stands in for the data while there is none.
  fun setListComponents(header: Boolean, footer: Boolean, empty: Boolean) {
    val before = rows
    val after = before.copy(header = header, footer = footer, emptyComponent = empty)
    if (after == before) return
    rows = after
    if (storeId != 0) model.components(storeId, rows, rows.fullSpanPositions(stickyIndices))
    if (before.header != after.header) if (after.header) notifyItemInserted(0) else notifyItemRemoved(0)
    if (before.hasEmptyRow != after.hasEmptyRow) {
      if (after.hasEmptyRow) notifyItemInserted(after.headerCount) else notifyItemRemoved(after.headerCount)
    }
    if (before.footer != after.footer) if (after.footer) notifyItemInserted(after.itemCount - 1) else notifyItemRemoved(after.itemCount)
    onRowsMoved?.invoke { position -> before.positionIn(after, position) { it } }
    refreshDecorations()
  }

  // RecyclerView keeps a row's offsets until it rebinds, so a row that became or stopped being the last, or moved lanes, keeps a stale line or gap.
  private fun refreshDecorations() {
    if (recycler.itemDecorationCount > 0) recycler.invalidateItemDecorations()
  }

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder {
    if (ViewTypes.isReact(viewType)) {
      val slot = FlumeSlotHolder(context, slots.parking)
      slot.owner = nextCellId++
      orient(slot)
      return Holder(slot)
    }
    val cell = FlumeCellView(context, measurer, natives, parts)
    cell.cellId = nextCellId++
    cell.pressesById = pressesById
    cell.rowsPressable = rowsPressable
    cell.takesLongPress = takesLongPress
    orient(cell)
    val holder = Holder(cell)
    cell.onImage = { key, news -> onImage?.invoke(key, news) }
    cell.onNodeLayout = { key, id, frame -> onNodeLayout?.invoke(key, id, frame) }
    cell.onTextLines = { key, id, lines -> onTextLines?.invoke(key, id, lines) }
    // The position is read at click time, so a recycled holder reports the item it shows now.
    cell.onPress = { news ->
      val position = holder.bindingAdapterPosition
      if (position != RecyclerView.NO_POSITION) onPress?.invoke(position, news, cell.cellId)
    }
    cell.placeOf = { id, pressed -> placeOf?.invoke(id, pressed, cell.cellId) }
    return holder
  }

  // A horizontal cell takes the list height and its own width; a vertical one the column width and its own height.
  private fun orient(view: View) {
    (view as? FlumeCellView)?.horizontal = geometry.horizontal
    (view as? FlumeSlotHolder)?.horizontal = geometry.horizontal
    view.layoutParams = if (geometry.horizontal) {
      RecyclerView.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.MATCH_PARENT)
    } else {
      RecyclerView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }
  }

  // The copy of a sticky React row that pins, a slot apart from the one of its row.
  fun pinnedRequest(position: Int, viewType: Int): SlotRequest =
    slotRequest(position, viewType).copy(group = SlotGroup(viewType, pinned = true), kind = SlotKinds.STICKY)

  fun slotRequest(position: Int, viewType: Int): SlotRequest {
    val group = SlotGroup(viewType)
    return when (rows.kind(position)) {
      RowKind.HEADER -> SlotRequest(group, SlotKinds.HEADER, "header", -1)
      RowKind.EMPTY -> SlotRequest(group, SlotKinds.EMPTY, "empty", -1)
      RowKind.FOOTER -> SlotRequest(group, SlotKinds.FOOTER, "footer", -1)
      RowKind.DATA -> rows.dataIndex(position).let { SlotRequest(group, SlotKinds.ROW, FlumeJni.keyAt(storeId, it), it) }
    }
  }

  override fun onBindViewHolder(holder: Holder, position: Int) {
    if (!geometry.ready) return
    holder.slot?.let { slot ->
      if (slot.horizontal != geometry.horizontal) orient(slot)
      val request = slotRequest(position, holder.itemViewType)
      val shower = listHeaderHolder
      if (shower != null && request.kind == SlotKinds.HEADER) {
        slot.estimatePx = model.itemLengthPx(position)
        slots.stand(slot, shower)
        return
      }
      slot.stand = null
      slots.bind(slot, request.group, request.kind, request.key, request.index, model.itemLengthPx(position))
      if (pictures.isNotEmpty()) slot.view?.let { pictures.remove(getItemId(position))?.giveTo(it) }
      return
    }
    val cell = holder.cell ?: return
    val index = rows.dataIndex(position).takeIf { it >= 0 } ?: return
    if (cell.horizontal != geometry.horizontal) orient(cell)
    cell.pressesById = pressesById
    cell.rowsPressable = rowsPressable
    cell.takesLongPress = takesLongPress
    val start = if (BindStats.enabled) SystemClock.elapsedRealtimeNanos() else 0L
    val batch = FlumeJni.bind(storeId, cell.cellId, index, geometry.cellWidthDp(spans.of(position, geometry.numColumns)), geometry.cellHeightDp()) ?: return
    cell.showRow(storeId, index)
    cell.apply(batch)
    if (cell.hasParts) cell.bindParts(FlumeJni.keyAt(storeId, index), index)
    batch.stats?.let { BindStats.record(SystemClock.elapsedRealtimeNanos() - start, it) }
  }

  override fun onViewRecycled(holder: Holder) {
    holder.slot?.let { slots.recycle(it) }
    holder.cell?.releaseParts()
    holder.cell?.endBoxes()
  }

  // A cached holder comes back at a shifted position without a rebind.
  override fun onViewAttachedToWindow(holder: Holder) {
    holder.slot?.let { slots.reindex(it, rows.dataIndex(holder.bindingAdapterPosition)) }
    holder.cell?.moveParts(rows.dataIndex(holder.bindingAdapterPosition))
  }

  // A focused input keeps a React holder out of the pool otherwise; its slot stays mounted in the bay.
  override fun onFailedToRecycleView(holder: Holder): Boolean {
    if (holder.slot != null || super.onFailedToRecycleView(holder)) return true
    holder.cell?.dropNativeViews()
    return false
  }
}
