package me.sectiontn.flume

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import kotlin.math.roundToInt

// The bay for slot views no holder shows: zero size, invisible and out of touch targeting, so they stay mounted.
class SlotParking(context: Context) : ViewGroup(context), ReactPointerEventsView {
  override val pointerEvents: PointerEvents = PointerEvents.NONE

  init {
    visibility = INVISIBLE
    isEnabled = false
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = setMeasuredDimension(0, 0)

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit
}

// The host's Fabric children and the holders that show them; JS renders the slots the pool lists.
class FlumeSlots(private val host: FlumeView) {
  companion object {
    const val ESTIMATE_FLOOR_DP = 50f
  }

  val parking = SlotParking(host.context)
  val pool = SlotPool()
  private val children = FabricChildren<View> { (it as? FlumeSlotView)?.slot ?: 0 }
  private val holders = HashMap<Int, FlumeSlotHolder>()
  // The slot each pre-rendered one replaced, which a jump may still wait for until the new view measures.
  private val replaced = HashMap<Int, Int>()
  var cellWidthDp = -1f
  private var sentCellWidthDp = Float.NaN
  var widthDp = -1f
  private var sentWidthDp = Float.NaN
  private var flushPosted = false
  // The main looper, not the host's queue: a mount batch ends while the list is detached too.
  private val mainLoop = Handler(Looper.getMainLooper())
  private val endBatch = Runnable { pool.endBatch() }

  val count: Int get() = children.count

  fun childAt(index: Int): View? = children.get(index)

  fun add(child: View, index: Int) {
    children.add(index, child)
    (child.parent as? ViewGroup)?.removeView(child)
    val view = child as? FlumeSlotView
    if (view == null) {
      parking.addView(child)
      return
    }
    view.onMeasured = { measured ->
      holderShowing(measured)?.let { holder ->
        holder.refresh()
      }
      if (measured.kind == SlotKinds.HEADER) onHeaderMeasured?.invoke(measured)
      // A part shows without a layout pass of the list, which writes the places of the others.
      if (measured.kind >= SlotKinds.PART) host.requestOrigins()
      onRendered?.invoke(measured.slot)
      replaced.remove(measured.slot)?.let { onRendered?.invoke(it) }
    }
    if (view.slot < 0) register(view)
    val holder = holders[view.slot]
    if (holder != null) holder.show(view) else parking.addView(view)
  }

  fun removeAt(index: Int) {
    val child = children.removeAt(index)
    (child as? FlumeSlotView)?.let { view ->
      view.onMeasured = null
      replaced.remove(view.slot)
      holderShowing(view)?.show(null)
    }
    (child.parent as? ViewGroup)?.removeView(child)
  }

  fun bind(holder: FlumeSlotHolder, group: SlotGroup, kind: Int, key: String, index: Int, estimatePx: Int) {
    if (holder.slot != 0 && pool.entry(holder.slot)?.key != key) release(holder)
    val slot = pool.acquire(holder.owner, group, kind, key, index)
    holder.slot = slot
    holder.group = group
    holder.estimatePx = estimatePx
    holders[slot] = holder
    holder.show(children.bySlot(slot) as? FlumeSlotView)
    flush()
  }

  fun bindPart(holder: FlumeSlotHolder, group: SlotGroup, kind: Int, key: String, index: Int, widthDp: Float, heightDp: Float) {
    bind(holder, group, kind, key, index, 0)
    pool.setPlace(holder.slot, widthDp, heightDp)
    flush()
  }

  // Any holder with the kind's slot, one RecyclerView keeps off screen included.
  fun holderOf(kind: Int): FlumeSlotHolder? = holders.values.firstOrNull { pool.entry(it.slot)?.kind == kind }

  // The holder keeps a row's place for another one, which shows the row's view above the list.
  fun stand(holder: FlumeSlotHolder, shower: FlumeSlotHolder) {
    recycle(holder)
    holder.stand = shower
    holder.refresh()
  }

  // The row that shows it no longer has the part.
  fun drop(holder: FlumeSlotHolder) {
    pool.drop(holder.owner, holder.slot)
    recycle(holder)
  }

  fun recycle(holder: FlumeSlotHolder) {
    holder.stand = null
    release(holder)
    holder.show(null)
    flush()
  }

  // Called with a slot once its view has its React content, parked or shown.
  var onRendered: ((Int) -> Unit)? = null

  // The header renders out of view too, where no layout pass measures it.
  var onHeaderMeasured: ((FlumeSlotView) -> Unit)? = null

  // Retains a slot for each row whose key has no rendered slot its holder could take; returns those still rendering.
  fun reserve(owner: Int, requests: List<SlotRequest>): Set<Int> {
    val waiting = HashSet<Int>()
    for (request in requests) {
      if (hasRendered(request)) continue
      val slot = pool.reserve(owner, request.group, request.kind, request.key, request.index)
      if (!isRendered(slot)) waiting.add(slot)
    }
    flush()
    return waiting
  }

  // The owner's retained slots go to the binds of their keys; reclaim returns the ones no bind took to the released.
  fun lend(owner: Int) {
    pool.lend(owner)
    flush()
  }

  fun reclaim() {
    pool.reclaim()
    flush()
  }

  fun dropReserved(owner: Int) {
    pool.lend(owner)
    reclaim()
  }

  private fun hasRendered(request: SlotRequest): Boolean = slotsOf(request).any(::isRendered)

  private fun slotsOf(request: SlotRequest): List<Int> = pool.slotsFor(request.kind, request.key).filter { slot ->
    pool.groupOf(slot).let { it == null || it == request.group }
  }

  // The length of a row React rendered, on screen or not.
  fun renderedLengthPx(request: SlotRequest, horizontal: Boolean): Int? = slotsOf(request).firstNotNullOfOrNull { slot ->
    (children.bySlot(slot) as? FlumeSlotView)?.takeIf { it.measured }?.lengthPx(horizontal)
  }

  fun renderedExactPx(request: SlotRequest, horizontal: Boolean): Float? = slotsOf(request).firstNotNullOfOrNull { slot ->
    (children.bySlot(slot) as? FlumeSlotView)?.takeIf { it.measured }?.exactLengthPx(horizontal)
  }

  private fun isRendered(slot: Int): Boolean = (children.bySlot(slot) as? FlumeSlotView)?.measured == true

  // A slot its owner keeps with no holder bound to it, such as a sticky row's copy waiting to pin.
  fun retain(owner: Int, group: SlotGroup, kind: Int, key: String, index: Int): Int {
    val slot = pool.acquire(owner, group, kind, key, index)
    flush()
    return slot
  }

  fun drop(owner: Int, slot: Int) {
    holders[slot]?.let { show(it, 0) }
    pool.release(owner, slot)
    flush()
  }

  // Points a holder at a slot its owner retained, or at none, without releasing the slot it showed before.
  fun show(holder: FlumeSlotHolder, slot: Int) {
    if (holder.slot == slot) return
    if (holder.slot != 0 && holders[holder.slot] === holder) holders.remove(holder.slot)
    holder.slot = slot
    if (slot != 0) holders[slot] = holder
    holder.show(if (slot == 0) null else children.bySlot(slot) as? FlumeSlotView)
  }

  // The empty row fills the viewport the header and footer leave; JS gives its slot that minimum length.
  fun setMinMain(holder: FlumeSlotHolder, dp: Float) {
    if (holder.slot == 0) return
    pool.setMinMain(holder.slot, dp)
    flush()
  }

  fun reindex(holder: FlumeSlotHolder, index: Int) {
    if (holder.slot == 0 || index < 0) return
    pool.setIndex(holder.slot, index)
    flush()
  }

  // One snapshot per main-loop turn; Fabric coalesces queued events per type, so each carries the whole table.
  fun flush() {
    if (flushPosted) return
    flushPosted = true
    host.post {
      flushPosted = false
      if (!pool.dirty && cellWidthDp == sentCellWidthDp && widthDp == sentWidthDp) return@post
      sentCellWidthDp = cellWidthDp
      sentWidthDp = widthDp
      host.dispatch(FlumeSlotsEvent(UIManagerHelper.getSurfaceId(host), host.id, pool.snapshot(), pool.jsSeen, cellWidthDp, widthDp))
    }
  }

  private var lending = false

  // The slots the holders let go of inside wait past the cap for the next binds of their keys, until a reclaim.
  fun lendWhile(run: () -> Unit) {
    lending = true
    try {
      run()
    } finally {
      lending = false
    }
  }

  private fun release(holder: FlumeSlotHolder) {
    val slot = holder.slot
    if (slot == 0) return
    if (lending) pool.lend(holder.owner) else pool.release(holder.owner, slot)
    if (holders[slot] === holder) holders.remove(slot)
    holder.slot = 0
  }

  // A pre-rendered view takes the place of a slot its key still waits on, so the holder shows it without a blank frame.
  private fun register(view: FlumeSlotView) {
    pool.register(view.slot, view.kind, view.itemKey)
    mainLoop.removeCallbacks(endBatch)
    mainLoop.post(endBatch)
    host.refreshData()
    flush()
    val holder = holders.values.firstOrNull { holder ->
      val waiting = pool.entry(holder.slot)
      holder.slot > 0 && !holder.ready && waiting != null && waiting.kind == view.kind && waiting.key == view.itemKey
    } ?: return
    if (!pool.replace(holder.owner, holder.slot, view.slot)) return
    holders.remove(holder.slot)
    replaced[view.slot] = holder.slot
    holder.slot = view.slot
    holders[view.slot] = holder
  }

  private fun holderShowing(view: FlumeSlotView): FlumeSlotHolder? = holders[view.slot]?.takeIf { it.view === view }
}

class FlumeSlotsEvent(
  surfaceId: Int,
  viewTag: Int,
  private val entries: List<SlotEntry>,
  private val jsSeen: Int,
  private val cellWidthDp: Float,
  private val widthDp: Float,
) : Event<FlumeSlotsEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putArray(
      "slots",
      Arguments.createArray().apply {
        for (entry in entries) {
          pushMap(
            Arguments.createMap().apply {
              putInt("slot", entry.slot)
              putInt("kind", entry.kind)
              putString("key", entry.key)
              putInt("index", entry.index)
              putBoolean("bound", entry.bound)
              putDouble("minMain", entry.minMainDp.toDouble())
              putDouble("placeWidth", entry.placeWidthDp.toDouble())
              putDouble("placeHeight", entry.placeHeightDp.toDouble())
            },
          )
        }
      },
    )
    putInt("jsSeen", jsSeen)
    putDouble("cellWidth", cellWidthDp.toDouble())
    putDouble("width", widthDp.toDouble())
  }

  companion object {
    const val NAME = "topSlotsChanged"
  }
}
