package me.sectiontn.flume

import android.content.Context
import android.content.pm.ApplicationInfo
import android.graphics.Canvas
import android.graphics.Rect
import android.view.MotionEvent
import android.view.View
import android.view.VelocityTracker
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import android.view.animation.AnimationUtils
import android.widget.Scroller
import android.content.res.Configuration
import android.util.Log
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearSmoothScroller
import androidx.recyclerview.widget.RecyclerView
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.UIManager
import com.facebook.react.bridge.UIManagerListener
import com.facebook.react.common.annotations.UnstableReactNativeAPI
import com.facebook.react.modules.i18nmanager.I18nUtil
import com.facebook.react.uimanager.BackgroundStyleApplicator
import com.facebook.react.uimanager.StateWrapper
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.events.Event
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.facebook.react.uimanager.common.UIManagerType
import kotlin.math.abs
import kotlin.math.roundToInt

class FlumeView(context: Context) : FrameLayout(context) {
  private companion object {
    // React Native's ScrollView animates every distance in 250 ms.
    const val SMOOTH_SCROLL_MIN_MS = 250
    const val SMOOTH_SCROLL_BUDGET_MS = 400
    // Rows measuring in later frames can push the target again; past this many corrections it stays where it is.
    const val MAX_REALIGNS = 6
  }

  private val measurer = FlumeTextMeasurer(context)
  private val density = context.resources.displayMetrics.density
  val recycler = FlumeRecyclerView(context).apply { isNestedScrollingEnabled = false }
  private val refreshLayout = SwipeRefreshLayout(context).apply { isEnabled = false }
  private var didLayout = false
  private var refreshProgressViewOffsetDp = 0.0
  val slots = FlumeSlots(this)
  // Mirrors what RecyclerView lays out, in px, so offsets come from row lengths instead of its average.
  private val model = NativeOffsetModel()
  private val natives = NativeViews()
  private val adapter = FlumeAdapter(context, measurer, natives, recycler, slots, model)
  private var estimatedPx = -1f
  private var lengthPositions = IntArray(32)
  private var lengthsPx = FloatArray(32)
  private var viewsPx = IntArray(32)
  private val offsetReader = OffsetReader(
    model,
    object : OffsetFrame {
      override val attached get() = storeId != 0
      override val viewportPx get() = if (geometry.horizontal) recycler.width else recycler.height
      override val paddingStartPx get() = if (geometry.horizontal) recycler.paddingLeft else recycler.paddingTop
      override val paddingEndPx get() = if (geometry.horizontal) recycler.paddingRight else recycler.paddingBottom
      override val keyboardRoomPx get() = recycler.keyboardRoomPx

      override val reversed get() = inverted
      override val lastPosition get() = if (shape?.masonry == true) -1 else rows.itemCount - 1

      override fun samples() = childSamples()
    },
  )
  private var manager: ListManager = FlumeLinearLayoutManager(context, RecyclerView.VERTICAL, false)
  // Null until the first build replaces the unhooked layout manager above.
  private var shape: LayoutShape? = null
  private val paddingPx = IntArray(4)
  private val paddingPercent = FloatArray(4)
  private var separator: SeparatorDecoration? = null
  private val gapsPx = IntArray(5)
  private val exactGapsPx = FloatArray(5)
  private var gaps: GapDecoration? = null
  private val sticky = StickyHeaderHost(
    this,
    FlumeCellView(context, measurer, natives, adapter.parts, pinned = true),
    adapter.allocateHolderId(),
    FlumeSlotHolder(context, slots.parking).apply { owner = adapter.allocateHolderId() },
    FlumeSlotHolder(context, slots.parking).apply { owner = adapter.allocateHolderId() },
  )
  private var stickySet: Set<Int> = emptySet()
  private val measureHolderId = adapter.allocateHolderId()
  private var throttle = ScrollThrottle(16)
  private val velocity = ScrollVelocity()
  private val momentum = MomentumHold()
  private val offsetWatch = OffsetWatch()
  private var finger: VelocityTracker? = null
  private var scrollState = RecyclerView.SCROLL_STATE_IDLE
  private var pendingAlign: PendingAlign? = null
  private val origins = ShadowOrigins()
  private val writeOrigins = Runnable { if (pressCanStart) writeOrigins() }
  // A touch stops a fling and cancels the JS touch, but a list the user cannot scroll keeps gliding under a press.
  private val pressCanStart: Boolean
    get() = scrollState == RecyclerView.SCROLL_STATE_IDLE || !recycler.scrollEnabled

  // A jump onto React rows waits for the rows it shows; its retained slots are lent to their binds when it runs.
  // An opening is not a command: it sends no end, sets no landing and leaves the viewability interaction unset.
  private data class Jump(
    val target: JumpTarget,
    val animated: Boolean,
    val viewPosition: Float,
    val viewOffsetDp: Double,
    val owner: Int,
    val command: Boolean = true,
    // The end follow's own scroll, no command either, whose glide turns with the end as a command's does.
    val follow: Boolean = false,
    // Takes over the glide under way, whose target moved, and ends when that one would have.
    val takesOver: Boolean = false,
    // Lands under the header that pins above the target.
    val belowHeader: Boolean = false,
    // An index lands under the pinned list header. A snap does not, since its point is an offset.
    val belowListHeader: Boolean = true,
  )

  private val jumps = JumpGate<Jump>()
  private val jumpDue = Runnable { jumps.due(SystemClock.uptimeMillis())?.let { runJump(it) } }
  private val commands = ScrollCommands()
  // The jump of the command in flight once it has run, which new data sends again at its target.
  private var landing: Jump? = null
  // The row and view offset the landing's scroller aims at.
  private var aimedAt = JumpLanding(0, 0, 0)
  // The smooth scroller of the command in flight, which an offset command aims again while it seeks and steers on its last segment.
  private var glide: FlumeSmoothScroller? = null
  // A contentOffset change, applied once the rest of its prop batch is in.
  private var movedOffset: Pair<Double, Double>? = null
  // Times the glide's last segment turned onto its offset, capped as realigns are.
  private var tailSteers = 0
  private val glideClock = GlideClock(SMOOTH_SCROLL_MIN_MS)
  var snapProps = SnapProps()
    set(value) {
      if (field == value) return
      field = value
      // The card the list rests on takes its new place, and a snap on its way looks for its point again.
      snapRests = 0
      recycler.requestLayout()
    }
  // Predicts where momentum would end, as RecyclerView's own flinger decides it.
  private val flinger = Scroller(context)
  private val snapGlide = SnapGlide()
  // Where the last release went, until the list rests there or new rows move it to another position.
  private var snapping: SnapTarget? = null
  // A finger moved the list, so it comes to rest on a snap point unless another scroll takes it.
  private var snapOwed = false
  private var snapSteers = 0
  private var snapAimed = false
  // The row the snap left from and where the model had it, as rows measured on the way move an offset with it.
  private var snapFrom = -1
  private var snapFromPx = 0.0
  private var snapRests = 0
  // An instant scroll lands with the next layout pass.
  private var landOnLayout = false
  // Bumped by every scroll the view starts, so a stopped smooth scroller of an earlier one lands nothing.
  private var scrollToken = 0
  private var reclaimOnLayout = false
  private var reclaimOnIdle = false
  var emitScrollEvents = false
  private val viewability = ViewabilityTrackers()
  private val edges = EdgeTracker()
  var endReachedThresholdViewports = 2.0
  var startReachedThresholdViewports = 2.0
  var onScrollState: ((Int) -> Unit)? = null
  var scrollEventThrottleMs = 16L
    set(value) {
      field = value
      throttle = ScrollThrottle(value)
    }
  val geometry get() = adapter.geometry
  private var separatorSizeDp = 0.0
  private var separatorColor = 0
  private var separatorInsetStartDp = 0.0
  private var separatorInsetEndDp = 0.0

  // A re-attach applies pending data without reporting it, so the same id arriving again is ignored.
  var storeId = 0
    set(value) {
      if (value == field) return
      field = value
      if (isAttachedToWindow && value != 0) attachStore()
    }

  // Change animations stay off so a rebind never flickers; false removes the animator entirely.
  private val animator = FlumeItemAnimator().apply { supportsChangeAnimations = false }
  var itemAnimations = true
    set(value) {
      if (value == field) return
      field = value
      recycler.itemAnimator = if (value) animator else null
    }

  var horizontal = false
    set(value) {
      field = value
      recycler.mirrored = turned && value
      rebuildLayoutManager()
    }

  var numColumns = 1
    set(value) {
      field = value
      rebuildLayoutManager()
    }

  var masonry = false
    set(value) {
      if (field == value) return
      field = value
      rebuildLayoutManager()
    }

  var masonryInTurn = false
    set(value) {
      if (field == value) return
      field = value
      pushModelConfig()
      recycler.requestLayout()
    }

  // By the size the next layout has. The RecyclerView still has the one before while the list opens or turns.
  private val wall = object : Wall {
    override fun tiles(fromPx: Int, toPx: Int) = model.tiles(fromPx, toPx, geometry.widthPx, geometry.heightPx)

    override fun tile(position: Int) = model.tile(position, geometry.widthPx, geometry.heightPx)

    override fun contentPx() = model.contentLengthPx(geometry.heightPx).roundToInt()

    override fun measured() {
      pushLengths()
    }

    override fun measureBefore(position: Int) = measureRowsBefore(position)

    override fun shown(first: Int, last: Int) = model.show(first, last)

    override fun seen(fromPx: Int, toPx: Int) = model.see(fromPx, toPx, geometry.heightPx)

    override fun stays(position: Int): Boolean = model.stays(position)

    override fun ahead(position: Int, most: Int): IntArray = model.ahead(position, most)
  }

  private fun measureRowsBefore(position: Int) {
    val positions = model.unmeasuredBefore(position).filterNot(::isReactRow)
    if (positions.isEmpty()) return
    val lengths = FloatArray(positions.size) { exactRowLengthPx(positions[it]) }
    model.push(positions.toIntArray(), lengths, IntArray(lengths.size) { lengths[it].roundToInt() }, lengths.size, -1)
  }

  // Which item holds an offset depends on the lengths before it, so a masonry list measures them and looks again.
  private fun landingAt(target: JumpTarget.Offset): OffsetLanding {
    var at = model.landing(landingOffsetPx(target), axisLengthPx())
    var before = -1
    while (shape?.masonry == true && at.position > before) {
      before = at.position
      measureRowsBefore(before)
      at = model.landing(landingOffsetPx(target), axisLengthPx())
    }
    return at
  }

  // The item the content ends with: the tallest one of a grid's last row, and in a masonry list the one that reaches furthest.
  private fun endPosition(): Int {
    val last = rows.itemCount - 1
    if (shape?.masonry == true) {
      measureRowsBefore(rows.itemCount)
      val edge = if (inverted) recycler.paddingTop else wall.contentPx() - recycler.paddingBottom
      return WallPlace.lastOf(wall.tiles(edge - 1, edge + 1), inverted) ?: last
    }
    var first = last
    while (!startsGridRow(first)) first--
    return (last downTo first).maxByOrNull(model::itemLengthPx) ?: last
  }

  var inverted = false
    set(value) {
      field = value
      rebuildLayoutManager()
      applyListHeaderPin()
    }

  // -1 is one viewport on each side.
  var drawDistanceDp = -1.0
    set(value) {
      if (field == value) return
      field = value
      applyDrawDistance()
      recycler.requestLayout()
    }

  // The length JS asks the parent for, -1 for none.
  var fitLengthDp = -1.0
    set(value) {
      if (field != value) sentFitLengthDp = -1.0
      field = value
    }

  // The data rows that length is for: a report waits until the list shows the same ones.
  var fitCount = -1
    set(value) {
      if (field == value) return
      field = value
      recycler.requestLayout()
    }
  private var sentFitLengthDp = -1.0

  var emitStickyChange = false
    set(value) {
      if (field == value) return
      field = value
      sentSticky = -1
      sentStickyKey = ""
      recycler.requestLayout()
    }
  private var sentSticky = -1
  private var sentStickyKey = ""

  var emitFirstVisible = false
    set(value) {
      if (field == value) return
      field = value
      sentFirst = -1
      sentFirstKey = ""
      recycler.requestLayout()
    }
  private var sentFirst = -1
  private var sentFirstKey = ""

  var loadCount = -1
    set(value) {
      if (field == value) return
      field = value
      if (!loaded) recycler.requestLayout()
    }
  private var loaded = false

  var keyboardDismissOnDrag = false

  // The list keeps it for life.
  var pressesById = false
    set(value) {
      field = value
      adapter.pressesById = value
      sticky.pinnedView.pressesById = value
    }

  // JS listens to a finger going down on a pressable and letting go.
  var tellsPressed = false

  var takesLongPress = false
    set(value) {
      field = value
      adapter.takesLongPress = value
      sticky.pinnedView.takesLongPress = value
      for (i in 0 until recycler.childCount) (recycler.getChildAt(i) as? FlumeCellView)?.takesLongPress = value
    }

  var rowsPressable = false
    set(value) {
      field = value
      adapter.rowsPressable = value
      sticky.pinnedView.rowsPressable = value
      for (i in 0 until recycler.childCount) (recycler.getChildAt(i) as? FlumeCellView)?.rowsPressable = value
    }

  var anchorConfig = AnchorConfig()
    set(value) {
      field = value
      adapter.anchorConfig = value
      rebuildLayoutManager()
    }

  // The end follow lives in the core, on the same model as the offsets.
  var followConfig = FollowConfig()
    set(value) {
      field = value
      adapter.followsEnd = value.enabled
      model.configureFollow(value)
    }

  private val follow = EndFollowDriver(model)
  // An instant scroll's position, which the next layout pass applies.
  private var positionPending = false
  // A scroll that takes over from one still running stops it, and the follow counts both as one.
  private var replacingScroll = false
  // The smooth scroller of any scroll the list starts, commands or not.
  private var scroller: FlumeSmoothScroller? = null
  // What the last layout pass left, which tells the next one what changed.
  private val componentsPx = HashMap<RowKind, Int>()
  private var laidOutAxisPx = 0
  private var endGapPx: Int? = null

  private val focusHold = FocusHold(::focusSpan)

  private val endPin = EndPin { overflow ->
    // An opening or a jump that rests at the end stays there while its React rows render.
    if (pendingAlign?.toEnd == true && !inverted && scrollState == RecyclerView.SCROLL_STATE_IDLE) return@EndPin overflow
    if (!model.following()) return@EndPin 0
    if (overflow == 0) focusHold.release()
    val pass = EndPass(
      overflowPx = overflow,
      // An end that gave way to an input comes back with a new size.
      gapPx = endGapPx.takeUnless { focusHold.held && resized() },
      resting = scrollState == RecyclerView.SCROLL_STATE_IDLE && scroller?.isRunning != true && jumps.pending == null,
      viewportChanged = resized(),
      componentsChanged = componentsChanged(),
      footerFills = footerFills(),
    )
    if (!pass.keepsEnd(model::follows)) return@EndPin 0
    animator.holdsMoves = true
    focusHold.allow(overflow, rowsStartPx(), rowsEndPx(), resized())
  }

  private val restingCard = RestingCard(model)

  private val cardPin = CardPin {
    if (!restsForSnapping()) return@CardPin 0
    // A tap on something else is no reason to move, so the list goes back with its next size.
    if (focusHold.left && !resized()) return@CardPin 0
    catchUpLengths()
    val needed = restingCard.neededPx(snapProps.config(density, rows), contentOffsetPx(), axisLengthPx(), inverted)
    focusHold.allow(needed, rowsStartPx(), rowsEndPx(), resized())
      .also { if (it != 0) animator.holdsMoves = true }
  }

  private val focusPin = object : FocusPin {
    override fun passBegan() = focusHold.passBegan(laidOutAxisPx)

    // A jump under way goes where it was asked to.
    override fun neededPx(): Int = if (!recycler.scrollsChildToFocus || !resized() || jumpsNow()) 0 else focusHold.showPx(rowsStartPx(), rowsEndPx())

    private fun jumpsNow() = jumps.pending != null || landing != null || pendingAlign != null || positionPending ||
      (!opening.settled && rows.dataCount > 0)
  }

  var decelerationRate = 0.998
    set(value) {
      field = value
      recycler.flingFactor = FlingFactor.of(value)
    }

  var refreshEnabled = false
    set(value) {
      field = value
      refreshLayout.isEnabled = value
    }

  // The circle needs a measured layout, as React Native waits for one too.
  var refreshing = false
    set(value) {
      field = value
      if (!didLayout) return
      if (value) applyRefreshOffset()
      refreshLayout.isRefreshing = value
    }

  // A pull starts the circle without a prop change; the wrapper sends the controlled value back.
  fun setNativeRefreshing(value: Boolean) {
    refreshLayout.isRefreshing = value
  }

  val opening = OpeningState()

  // React content that resized a row in this frame's mount lays the rows out before the frame draws, not a frame later.
  private var layoutPending = false
  private val layoutBeforeDraw = ViewTreeObserver.OnPreDrawListener {
    if (layoutPending) {
      removeCallbacks(measureAndLayout)
      measureAndLayout.run()
    }
    true
  }

  private val measureAndLayout: Runnable = Runnable {
    layoutPending = false
    measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    layout(left, top, right, bottom)
  }

  init {
    // The super constructor's requestLayout has set it by now, and Kotlin writes no default over that.
    layoutPending = false
    slots.onRendered = { slot -> jumps.rendered(slot)?.let { settleJump(it) } }
    slots.onHeaderMeasured = { view ->
      if (sticky.pinsListHeader) {
        listHeaderRow()?.requestLayout()
        sticky.refresh()
        applyRefreshOffset()
        pinnedHeaderRendered()
        requestOrigins()
      }
      if (listHeader && storeId != 0 && (snapProps.active || sticky.pinsListHeader)) {
        val h = geometry.horizontal
        model.push(intArrayOf(0), floatArrayOf(view.exactLengthPx(h)), intArrayOf(view.lengthPx(h)), 1, LengthFeed.lastPosition(childSamples()))
        if (restsForSnapping()) recycler.requestLayout()
      }
    }
    adapter.onRebindAll = { animator.still = true }
    adapter.onReplaceAll = { animator.reloads() }
    adapter.onRowChanged = { id, react ->
      animator.changed.add(id)
      if (react) (recycler.findViewHolderForItemId(id)?.itemView as? FlumeCellView)?.let(Pictures::of)?.let { adapter.pictures[id] = it }
    }
    recycler.layoutManager = manager.views
    recycler.setRecycledViewPool(CellPool())
    recycler.adapter = adapter
    recycler.itemAnimator = animator
    recycler.clipToPadding = false
    // A row composed with its separator draws its shadow from a child view, which a clipping cell would cut.
    recycler.clipChildren = false
    adapter.onPress = { position, news, holderId ->
      val index = rows.dataIndex(position)
      if (index >= 0) emitPress(index, FlumeJni.keyAt(storeId, index), news, holderId)
    }
    adapter.placeOf = ::placeOfTouch
    adapter.onImage = { key, news -> dispatch(FlumeImageEvent(UIManagerHelper.getSurfaceId(this), id, key, news)) }
    adapter.onNodeLayout = { key, node, frame -> dispatch(FlumeLayoutEvent(UIManagerHelper.getSurfaceId(this), id, key, node, frame)) }
    adapter.onTextLines = { key, node, lines -> dispatch(FlumeTextLinesEvent(UIManagerHelper.getSurfaceId(this), id, key, node, lines)) }
    adapter.onFirstData = { opening.filled(geometry.ready)?.let { open(it) } }
    adapter.onAutoscroll = { position, viewPosition, animated ->
      endScrollCommand()
      requestJump(JumpTarget.Position(position), animated, viewPosition, 0.0)
    }
    refreshLayout.addView(recycler, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    refreshLayout.setOnRefreshListener { dispatch(FlumeRefreshEvent(UIManagerHelper.getSurfaceId(this), id)) }
    addView(slots.parking, LayoutParams(0, 0))
    addView(refreshLayout, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(sticky.pinnedView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    addView(sticky.reactPinned, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    addView(sticky.listHeader, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
    recycler.coveredRow = { sticky.pinnedIndex }
    adapter.followsChange = { model.follows(it) }
    adapter.onDataChanged = { reset, trigger ->
      viewability.invalidate()
      forgetSnapRow()
      // A command still on its way lands on its target in the new rows, not where anchoring keeps the old ones.
      val again = landing?.takeIf {
        commands.pending != 0 && jumps.pending == null &&
          ScrollTargets.resendsOnData(reset, it.target, aimedAt, landingOf(it))
      }
      if (again != null) {
        momentum.hold(scrollState == RecyclerView.SCROLL_STATE_SETTLING)
        scrollToken++
        pendingAlign = null
        // Begun again before stopScroll, whose idle state would end a command its scroller had landed.
        commands.begin(commands.pending)
      }
      if (reset) {
        pendingAlign = null
        sticky.showHidden()
        replacing { recycler.stopScroll() }
      }
      applySpans()
      if (again != null) {
        requestJump(again.target, again.animated, again.viewPosition, again.viewOffsetDp, takesOver = true, belowHeader = again.belowHeader)
      } else {
        retargetJump()
        if (model.follows(trigger)) followToEnd(trigger == FollowTrigger.Append && followConfig.animateAppend)
      }
      if (model.following()) animator.holdsMoves = true
    }
    adapter.onStickyIndicesChanged = { applySpans() }
    adapter.onLengthsTaken = { recycler.requestLayout() }
    adapter.onRowsMoved = { after ->
      restingCard.forget()
      pendingAlign = pendingAlign?.let { AlignCorrection.follow(it, after) }
    }
    recycler.onSnap = { velocityX, velocityY -> snapFling(if (geometry.horizontal) velocityX else velocityY) }
    recycler.onLeavingWindow = {
      landSnap()
      landScrollInFlight()
    }
    recycler.addOnScrollListener(object : RecyclerView.OnScrollListener() {
      override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) = holdingSamples {
        origins.scrolled(if (recycler.mirrored) -dx else dx, dy)
        if (dx != 0 || dy != 0) {
          noteEndGap()
          if (scrollState == RecyclerView.SCROLL_STATE_IDLE) {
            follow.movedAtRest(scrollMetrics(), axisLengthPx())
            leaveCard()
            takeCard()
          } else {
            follow.scrolled(if (geometry.horizontal) dx else dy, scrollState == RecyclerView.SCROLL_STATE_DRAGGING) {
              if (followConfig.enabled) offsetReader.modelPerScreenPx() else 1.0
            }
          }
        }
        if (pressCanStart) requestOrigins()
        if (hidesPinnedOnScroll) {
          val fromStart = if (geometry.horizontal) recycler.computeHorizontalScrollOffset() else recycler.computeVerticalScrollOffset()
          sticky.scrolled(if (geometry.horizontal) dx else dy, fromStart, userScrolls)
        }
        sticky.refresh()
        evaluateSticky()
        if (emitScrollEvents) {
          // ScrollView samples its velocity on every change, before the throttle.
          val now = SystemClock.uptimeMillis()
          val metrics = scrollMetrics()
          val offsetPx = ScrollMetrics.fromContentStart(metrics.offsetPx, metrics.rangePx, metrics.extentPx, inverted)
          velocity.scrolled(reportedOffsetPx(metrics), now)
          offsetWatch.scrolled(offsetPx)
          if (throttle.shouldEmit(now)) emitScroll(ScrollKind.SCROLL, metrics = metrics)
        }
        evaluateViewability()
        evaluateEdges()
      }

      // Drag and momentum events are per gesture and always sent; a suppressed scroll event is flushed on idle.
      override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
        if (newState == RecyclerView.SCROLL_STATE_IDLE && snapProps.active) catchUpLengths()
        // A snap that starts as the list comes to rest goes on with the same momentum.
        if (newState == RecyclerView.SCROLL_STATE_IDLE && snapsOn()) return
        if (newState == scrollState) return
        for (kind in momentum.transition(scrollState, newState)) {
          emitScroll(kind, afterDrag = scrollState == RecyclerView.SCROLL_STATE_DRAGGING)
        }
        val dragged = scrollState == RecyclerView.SCROLL_STATE_DRAGGING
        scrollState = newState
        if (newState != RecyclerView.SCROLL_STATE_IDLE) leaveCard()
        when (newState) {
          RecyclerView.SCROLL_STATE_DRAGGING -> follow.dragBegan()
          // Neither a fling nor a scroll of the list's own is the system's, such as a screen reader's page scroll.
          RecyclerView.SCROLL_STATE_SETTLING ->
            if (dragged) follow.lifted(scrollMetrics()) else if (scroller?.isRunning != true) follow.scrollStarted(toEnd = false, underFinger = false)
          else -> follow.dragSettled(scrollMetrics(), axisLengthPx())
        }
        if (newState == RecyclerView.SCROLL_STATE_IDLE) userScrolls = false
        if (newState == RecyclerView.SCROLL_STATE_DRAGGING) {
          userScrolls = !sticky.hasFocusInPinned()
          pendingAlign = null
          opening.dropped()
          forgetSnap()
          model.scrollBegan()
          snapOwed = true
          snapRests = 0
          jumps.cancel()?.let { dropJump(it) }
          endScrollCommand()
          viewability.interact()
          evaluateViewability()
          if (keyboardDismissOnDrag) recycler.dismissKeyboard()
        }
        if (newState == RecyclerView.SCROLL_STATE_IDLE && throttle.flush() && emitScrollEvents) emitScroll(ScrollKind.SCROLL)
        if (newState == RecyclerView.SCROLL_STATE_IDLE) {
          realign()
          // A list whose layout passes all ran item animations gets checked at rest instead.
          checkModel(childSamples())
          // Inline, so the state is queued before a touch the next looper turn delivers.
          writeOrigins()
          settleCommand()
          if (snapProps.active) model.scrollEnded()
        }
        if (newState == RecyclerView.SCROLL_STATE_IDLE && reclaimOnIdle) {
          reclaimOnIdle = false
          slots.reclaim()
        }
        onScrollState?.invoke(newState)
      }
    })
    hookLayoutManager()
  }

  // Layout completion drives the pinned header and, later, the scroll targets; a grid also needs the span lookup.
  private fun hookLayoutManager() {
    manager.onLaidOut = { onLaidOut() }
    manager.onScrolledBy = {
      showWindow(pushLengths())
      retargetGlide()
      aimSnap()
      evaluateContentSize()
    }
    manager.offsets = offsetReader
    manager.endPin = endPin
    manager.cardPin = cardPin
    manager.focusPin = focusPin
    applyFullSpan()
  }

  val rows: ListRows get() = adapter.rows

  var listHeader = false
    set(value) {
      field = value
      applyListComponents()
    }
  var listFooter = false
    set(value) {
      field = value
      applyListComponents()
    }
  var listEmpty = false
    set(value) {
      field = value
      applyListComponents()
    }

  // Keeps the header at the list's start once the rows scroll past it.
  var pinsListHeader = false
    set(value) {
      if (field == value) return
      field = value
      applyListHeaderPin()
    }

  fun setPinOffset(dp: Double) {
    sticky.offsetPx = (dp * density).roundToInt()
    applyRefreshOffset()
  }

  var hidesPinnedOnScroll = false
    set(value) {
      field = value
      sticky.hidesOnScroll = value
    }
  // From a drag to the end of its fling. A scroll of the app's own is none.
  private var userScrolls = false

  private fun applyListHeaderPin() {
    val pins = pinsListHeader && listHeader && !inverted
    if (sticky.pinsListHeader == pins) return
    sticky.pinsListHeader = pins
    sticky.refresh(force = true)
    applyRefreshOffset()
  }

  // Null gives the header's view back to its row.
  fun showListHeaderIn(holder: FlumeSlotHolder?) {
    // A row that is not on screen can still hold the header's view.
    slots.holderOf(SlotKinds.HEADER)?.let(slots::recycle)
    listHeaderRow()?.let { row -> if (holder == null) slots.recycle(row) else slots.stand(row, holder) }
    if (holder != null) {
      val request = adapter.slotRequest(0, viewTypeAt(0))
      slots.bind(holder, request.group, request.kind, request.key, request.index, 0)
    }
    adapter.listHeaderHolder = holder
  }

  private fun listHeaderRow(): FlumeSlotHolder? = (recycler.findViewHolderForAdapterPosition(0) as? FlumeAdapter.Holder)?.slot?.takeIf { rows.header }

  private fun applyListComponents() {
    forgetSnapRow()
    restingCard.forget()
    if (!listHeader) applyListHeaderPin()
    // RecyclerView would put a new header above the rows it keeps in place, and the pinned one over the first of them.
    val opensHeader = pinsListHeader && listHeader && !rows.header && !inverted && scrollMetrics().offsetPx <= 0
    adapter.setListComponents(listHeader, listFooter, listEmpty)
    applyListHeaderPin()
    if (opensHeader) manager.scrollToPositionWithOffset(0, 0)
    applySpans()
    // The component at the visual bottom, a footer or an inverted list's header, keeps the end while the list follows.
    if (model.follows(FollowTrigger.ComponentLayout)) followToEnd(false)
  }

  // The header, footer and empty row that are laid out, by kind.
  private inline fun eachComponent(visit: (RowKind, View) -> Unit) {
    val count = rows.itemCount
    for (position in intArrayOf(0, rows.headerCount, count - 1).distinct()) {
      if (position !in 0 until count || rows.dataIndex(position) >= 0) continue
      manager.views.findViewByPosition(position)?.let { visit(rows.kind(position), it) }
    }
  }

  // One that only came into or left the laid-out rows did not change.
  private fun componentsChanged(): Boolean {
    var changed = false
    eachComponent { kind, view -> componentsPx[kind]?.let { if (it != axisPx(view)) changed = true } }
    return changed
  }

  private fun axisPx(view: View): Int = if (geometry.horizontal) view.width else view.height

  private fun footerFills(): Boolean {
    if (!footerGrows()) return false
    val footer = recycler.findViewHolderForAdapterPosition(rows.itemCount - 1) as? FlumeAdapter.Holder
    return footer?.slot?.let { slots.pool.entry(it.slot)?.minMainDp ?: 0f } != 0f
  }

  // RecyclerView reports a smooth scroll as settling from its first frame only, so one just started counts too.
  private val gliding get() = scroller?.isRunning == true || scrollState == RecyclerView.SCROLL_STATE_SETTLING

  // Lands on the visual bottom through the gate, where a jump to it already waiting lands on the new end itself.
  private fun followToEnd(animated: Boolean) {
    if (focusHold.holds) return
    if (!geometry.ready || rows.itemCount == 0 || commands.pending != 0) return
    if (jumps.pending?.let { reachesVisualBottom(it.target) } == true) return
    animator.holdsMoves = true
    // The content start is the visual bottom of an inverted list.
    val target = if (inverted) JumpTarget.Position(0) else JumpTarget.End
    // A list that follows moves only on its way to the end, so a change under that glide keeps it gliding.
    if (gliding && !animated && turnsWithEnd()) return
    requestJump(target, animated || gliding, if (inverted) 0f else 1f, 0.0, command = false, follow = true, takesOver = gliding && !animated)
  }

  // The last segment of a scroll to the end turns with it after the layout pass, unless React rows have to render first.
  private fun turnsWithEnd(): Boolean {
    val jump = landing?.takeIf { reachesVisualBottom(it.target) } ?: return false
    if (scroller?.isRunning == true || glide?.tail == null) return false
    val at = landingOf(jump) ?: return false
    return jumpRows(at, true, jump.viewPosition).run { window + between }.none(::isReactRow)
  }

  // Called once a scroll the app or the system started is issued, or waits for its rows.
  private fun startFollowScroll(target: JumpTarget?) {
    follow.scrollStarted(target != null && reachesVisualBottom(target), scrollState == RecyclerView.SCROLL_STATE_DRAGGING)
    // A scroll that landed at once has no layout pass after it to settle it.
    settleCommand()
  }

  private fun reachesVisualBottom(target: JumpTarget): Boolean = when (target) {
    JumpTarget.End -> !inverted
    is JumpTarget.Offset -> inverted && target.contentOffsetPx <= 0
    is JumpTarget.Position -> inverted && target.position == 0
    is JumpTarget.Index -> false
  }

  // A layout pass at rest tells the end follow how far the visual bottom is, once the list has opened.
  private fun restFollow() {
    if (scrollState != RecyclerView.SCROLL_STATE_IDLE || !opening.settled || rows.dataCount == 0) return
    // Rows still at their estimate can make a long list look short enough to rest at its end.
    if (jumps.pending != null || pendingAlign != null || !reactRowsReady()) return
    follow.rested(scrollMetrics(), axisLengthPx())
  }

  private fun noteEndGap() {
    if (followConfig.enabled) endGapPx = manager.endOverflowPx(rows.itemCount)
  }

  private inline fun replacing(stop: () -> Unit) {
    replacingScroll = true
    stop()
    replacingScroll = false
  }

  // Sticky rows and the list components take the full span; their positions move with the data and the components.
  private fun applySpans() {
    val positions = adapter.stickyIndices.filter { it in 0 until rows.dataCount }.map(rows::position).sorted().toIntArray()
    val previous = stickySet
    stickySet = positions.toHashSet()
    adapter.spans = LaneSpans(rows.fullSpanPositions(adapter.stickyIndices), rows.widePositions(adapter.wideRows))
    applyFullSpan()
    sticky.indices = positions
    adapter.onStickyChanged(previous, stickySet)
    sticky.refresh(force = true)
    pushModelConfig()
  }

  // What JS is told is in view, by the views, as viewability counts them.
  private fun showWindow(samples: List<ChildSample>) {
    val viewportPx = axisLengthPx()
    val read = offsetReader.read(samples)
    val offsetPx = offsetReader.reportedPx(read)
    var first = -1
    var last = -1
    for (sample in samples) {
      if (sample.leaving || sample.startPx >= viewportPx || sample.startPx + sample.extentPx <= 0) continue
      val row = rows.dataIndex(sample.position)
      if (row < 0) continue
      if (first < 0 || row < first) first = row
      if (row > last) last = row
    }
    val crossPx = if (geometry.horizontal) recycler.height else recycler.width
    val index = model.showWindow(ShownWindow(read?.exactPx ?: offsetPx.toDouble(), offsetPx, read?.leftPx ?: -1, viewportPx, crossPx, density, first, last))
    if (!emitFirstVisible || storeId == 0 || index < 0) return
    val key = FlumeJni.keyAt(storeId, index)
    // New rows above give the same row another index.
    if (index == sentFirst && key == sentFirstKey) return
    sentFirst = index
    sentFirstKey = key
    dispatch(FlumeRowEvent(UIManagerHelper.getSurfaceId(this), id, FlumeRowEvent.FIRST_VISIBLE, index, key))
  }

  private fun onLaidOut() {
    val samples = pushLengths()
    checkModel(samples)
    showWindow(samples)
    retargetGlide()
    steerSnap()
    // A reload stopped the snap where it was.
    if (snapOwed && scrollState == RecyclerView.SCROLL_STATE_IDLE) post { if (scrollState == RecyclerView.SCROLL_STATE_IDLE && !snapsOn()) takeCard() }
    animator.laidOut()
    adapter.pictures.clear()
    scrollOfFrame = null
    positionPending = false
    laidOutAxisPx = axisLengthPx()
    componentsPx.keys.retainAll { it != RowKind.DATA && rows.has(it) }
    eachComponent { kind, view -> componentsPx[kind] = axisPx(view) }
    noteEndGap()
    if (reclaimOnLayout) {
      reclaimOnLayout = false
      slots.reclaim()
    }
    if (pendingAlign != null) {
      removeCallbacks(realignAfterLayout)
      post(realignAfterLayout)
    }
    if (landOnLayout) {
      landOnLayout = false
      commands.land()
    }
    settleCommand()
    restFollow()
    takeCard()
    sticky.refresh()
    updateEmptyLength()
    updateFooterLength()
    if (emitScrollEvents) {
      val metrics = scrollMetrics()
      if (offsetWatch.laidOut(ScrollMetrics.fromContentStart(metrics.offsetPx, metrics.rangePx, metrics.extentPx, inverted))) {
        emitScroll(ScrollKind.SCROLL, metrics = metrics)
      }
    }
    evaluateViewability()
    evaluateEdges()
    evaluateFit()
    evaluateContentSize()
    evaluateSticky()
    evaluateLoad()
    requestOrigins()
  }

  // Every state commit brings a new wrapper, and only the first one needs a pass.
  fun setStateWrapper(wrapper: StateWrapper?) {
    val first = origins.viewState == null
    origins.viewState = wrapper
    if (first && wrapper != null) requestOrigins()
  }

  fun requestOrigins() {
    removeCallbacks(writeOrigins)
    post(writeOrigins)
  }

  // Positions use the laid-out top, not the translation an item animation starts from.
  private fun writeOrigins() {
    if (slots.count == 0) return
    origins.writeView()
    val left = refreshLayout.left + recycler.left
    val top = refreshLayout.top + recycler.top
    for (i in 0 until recycler.childCount) {
      val holder = recycler.getChildAt(i) as? FlumeSlotHolder ?: continue
      // A disappearing holder can still point at a view another holder took.
      val view = holder.view?.takeIf { it.measured && it.parent === holder } ?: continue
      origins.writeSlot(view, left + if (recycler.mirrored) recycler.width - holder.right else holder.left, top + holder.top)
    }
    for (i in 0 until recycler.childCount) {
      val cell = recycler.getChildAt(i) as? FlumeCellView ?: continue
      if (cell.hasParts) writePartOrigins(cell, left + if (recycler.mirrored) recycler.width - cell.right else cell.left, top + cell.top)
    }
    if (sticky.pinnedView.hasParts && sticky.pinnedView.visibility == VISIBLE) sticky.pinnedView.let {
      writePartOrigins(it, it.left + it.translationX.roundToInt(), it.top + it.translationY.roundToInt())
    }
    for (pinned in arrayOf(sticky.reactPinned, sticky.listHeader)) {
      val view = pinned.view?.takeIf { it.measured && pinned.visibility == VISIBLE } ?: continue
      origins.writeSlot(view, pinned.left + pinned.translationX.roundToInt(), pinned.top + pinned.translationY.roundToInt())
    }
  }

  private fun writePartOrigins(cell: FlumeCellView, leftPx: Int, topPx: Int) = cell.eachPart { box ->
    val view = box.holder.view?.takeIf { it.measured } ?: return@eachPart
    val place = cell.placeIn(box)
    origins.writeSlot(view, leftPx + place.x, topPx + place.y)
  }

  // The model takes its geometry before the store's rows, so their estimates are in px.
  private fun attachStore() {
    pushModelConfig()
    adapter.attach(storeId)
  }

  // Every length RecyclerView lays out with, in px, so the model's rows land where RecyclerView puts them.
  private fun pushModelConfig() {
    val padding = paddingWithRoomPx()
    val h = horizontal
    model.configure(
      OffsetModelConfig(
        horizontal = h,
        inverted = inverted,
        lanes = if (h) 1 else numColumns,
        paddingStartPx = if (h) padding[0] else padding[1],
        paddingEndPx = if (h) padding[2] else padding[3],
        keyboardRoomPx = keyboardRoomPx,
        paddingCrossStartPx = if (h) padding[1] else if (turned) padding[2] else padding[0],
        paddingCrossEndPx = if (h) padding[3] else if (turned) padding[0] else padding[2],
        estimatedPx = estimatedPx,
        floorPx = OffsetModelConfig.estimatePx(FlumeSlots.ESTIMATE_FLOOR_DP.toDouble(), density),
        separatorPx = (separatorSizeDp * density).toFloat().coerceAtLeast(0f),
        mainGapPx = exactGapsPx[0],
        gridRowGapPx = exactGapsPx[1],
        crossGapPx = gapsPx[2],
        laneInsetStartPx = gapsPx[3],
        laneInsetEndPx = gapsPx[4],
        stackFromEnd = shape?.stackFromEnd == true,
        justify = contentJustify,
        growFooter = growFooter && !inverted,
        contentGrows = contentGrows,
        masonry = shape?.masonry == true,
        masonryInTurn = masonryInTurn,
        rightToLeft = turned,
      ),
      rows.fullSpanPositions(adapter.stickyIndices),
    )
  }

  // The lengths of the laid-out rows after each layout pass and scroll step. Unchanged ones cost nothing in the model.
  private fun pushLengths(): List<ChildSample> {
    if (storeId == 0) return emptyList()
    val samples = childSamples()
    if (lengthPositions.size < samples.size) {
      lengthPositions = IntArray(2 * samples.size)
      lengthsPx = FloatArray(2 * samples.size)
      viewsPx = IntArray(2 * samples.size)
    }
    val count = LengthFeed.fill(samples, lengthPositions, lengthsPx, viewsPx)
    if (count > 0) model.push(lengthPositions, lengthsPx, viewsPx, count, LengthFeed.lastPosition(samples))
    return samples
  }

  private val checksModel = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
  private var modelCheckOn = false
  private var modelCheckLogged = false

  // Debug builds only: one log per list the first time RecyclerView and the model disagree.
  private fun checkModel(samples: List<ChildSample>) {
    if (!checksModel || modelCheckLogged || storeId == 0 || samples.isEmpty() || recycler.itemAnimator?.isRunning == true) return
    if (!modelCheckOn) {
      modelCheckOn = true
      Log.i("Flume", "offset model check on")
    }
    val horizontal = geometry.horizontal
    val axis = if (horizontal) "x" else "y"
    val viewport = if (horizontal) recycler.width else recycler.height
    ModelAgreement.firstMismatch(samples, { model.startPx(it, viewport) })?.let {
      modelCheckLogged = true
      Log.w("Flume", "offset model: position ${it.position} starts at ${it.actualPx} px on screen and ${it.modelPx} px in the model ($axis)")
      return
    }
    val first = samples.firstOrNull { it.position == 0 } ?: return
    val padding = paddingWithRoomPx()
    val drift = ModelAgreement.startDrift(
      first,
      model.startPx(0, viewport),
      inverted,
      if (horizontal) padding[0] else padding[1],
      if (horizontal) padding[2] else padding[3],
      viewport,
      model.contentLengthPx(viewport),
    ) ?: return
    if (kotlin.math.abs(drift) > 1.0) {
      modelCheckLogged = true
      Log.w("Flume", "offset model: position 0 is $drift px off the content start ($axis)")
    }
  }

  // Each child's own start and natural length. A React row that has not rendered has no length yet.
  private fun childSamples(): List<ChildSample> = heldSamples ?: readSamples()

  // Several parts of one scroll step read the rows, which do not move in between.
  private var heldSamples: List<ChildSample>? = null

  private inline fun holdingSamples(block: () -> Unit) {
    heldSamples = readSamples()
    try {
      block()
    } finally {
      heldSamples = null
    }
  }

  private fun readSamples(): List<ChildSample> {
    val horizontal = geometry.horizontal
    // The layout manager's children leave out the views RecyclerView keeps only for an item animation.
    val lm = manager.views
    val out = ArrayList<ChildSample>(lm.childCount)
    for (i in 0 until lm.childCount) {
      val child = lm.getChildAt(i) ?: continue
      val holder = recycler.getChildViewHolder(child) as? FlumeAdapter.Holder ?: continue
      val position = holder.absoluteAdapterPosition
      val params = child.layoutParams as RecyclerView.LayoutParams
      // A changed row that went out of view stays for its animation, with its old content.
      val leaving = position == RecyclerView.NO_POSITION || params.isItemRemoved || params.isItemChanged
      val start = if (horizontal) child.left else child.top
      val cell = holder.cell
      val slot = holder.slot
      val view = slot?.view
      val length = when {
        cell != null -> cell.naturalLengthPx(horizontal)
        slot != null && slot.ready && view != null && view.measured -> view.lengthPx(horizontal)
        else -> -1
      }
      val exact = when {
        length < 0 -> 0f
        cell != null -> cell.exactLengthPx(horizontal)
        else -> view?.exactLengthPx(horizontal) ?: 0f
      }
      val extent = if (horizontal) child.width else child.height
      out += ChildSample(position, start, maxOf(0, length), length >= 0, leaving, extent, exact)
    }
    return out
  }

  // Offset, range and extent along the scroll axis, which the layout manager reads from the offset model.
  private fun scrollMetrics(): ScrollRange = if (geometry.horizontal) {
    ScrollRange(recycler.computeHorizontalScrollOffset(), recycler.computeHorizontalScrollRange(), recycler.computeHorizontalScrollExtent())
  } else {
    ScrollRange(recycler.computeVerticalScrollOffset(), recycler.computeVerticalScrollRange(), recycler.computeVerticalScrollExtent())
  }

  private fun evaluateFit() {
    if (fitLengthDp < 0 || fitCount != rows.dataCount || storeId == 0 || !geometry.ready) return
    // The height its rows take on screen, or the last one would be cut.
    val padding = resolvedPaddingPx()
    val contentPx = if (shape?.masonry == true) model.contentLengthPx(0) - keyboardRoomPx else (padding[1] + model.screenPx(0, rows.itemCount) + padding[3]).toDouble()
    val content = contentPx / density
    if (content <= 0 && rows.itemCount > 0) return
    if (!model.measuredWithin(recycler.height)) return
    if (content == sentFitLengthDp || !ContentFit.changed(fitLengthDp, content, (recycler.height / density).toDouble())) return
    sentFitLengthDp = content
    dispatch(FlumeFitLengthEvent(UIManagerHelper.getSurfaceId(this), id, content))
  }

  private fun contentBoxPx(): Int = model.contentBoxPx(if (geometry.horizontal) recycler.width else recycler.height).roundToInt()

  private fun evaluateContentSize() {
    if (!emitContentSize || storeId == 0 || !geometry.ready) return
    val (widthPx, heightPx) = ScrollMetrics.contentSizePx(geometry.horizontal, contentBoxPx(), recycler.width, recycler.height)
    val (sentWidth, sentHeight) = contentSizeWatch.report(widthPx, heightPx) ?: return
    dispatch(FlumeContentSizeEvent(UIManagerHelper.getSurfaceId(this), id, sentWidth / density.toDouble(), sentHeight / density.toDouble()))
  }

  // Once the rows are laid out, since new sticky rows before that meet the old places.
  private fun evaluateSticky() {
    if (!emitStickyChange || storeId == 0) return
    val index = rows.dataIndex(sticky.resolvedPosition)
    val key = if (index < 0) "" else FlumeJni.keyAt(storeId, index)
    // Another header can take the index of the one before it.
    if (index == sentSticky && key == sentStickyKey) return
    sentSticky = index
    sentStickyKey = key
    dispatch(FlumeRowEvent(UIManagerHelper.getSurfaceId(this), id, FlumeRowEvent.STICKY, index, key))
  }

  // Rows still on their way from JS, or waiting for their React content, hold the event back.
  private fun evaluateLoad() {
    if (loaded || storeId == 0 || !geometry.ready || loadCount != rows.dataCount) return
    val shown = manager.views.childCount
    if (sticky.rendering || (shown == 0 && rows.itemCount > 0)) return
    for (i in 0 until shown) {
      val row = manager.views.getChildAt(i) as? FlumeSlotHolder ?: continue
      val inView = if (geometry.horizontal) row.right > 0 && row.left < recycler.width else row.bottom > 0 && row.top < recycler.height
      if (inView && !row.ready) return
    }
    loaded = true
    dispatch(FlumeLoadEvent(UIManagerHelper.getSurfaceId(this), id, System.currentTimeMillis().toDouble()))
  }

  private fun evaluateEdges() {
    if (storeId == 0 || !geometry.ready) return
    val visible = if (geometry.horizontal) geometry.innerWidthPx else geometry.innerHeightPx
    val hits = edges.update(scrollMetrics(), rows.dataCount, inverted, visible, startReachedThresholdViewports, endReachedThresholdViewports, keyboardRoomPx)
    if (hits.end) dispatch(FlumeEdgeEvent(UIManagerHelper.getSurfaceId(this), id, true, hits.distances.fromEndPx / density))
    if (hits.start) dispatch(FlumeEdgeEvent(UIManagerHelper.getSurfaceId(this), id, false, hits.distances.fromStartPx / density))
  }

  fun viewTypeAt(position: Int): Int = adapter.getItemViewType(position)

  fun isReactRow(position: Int): Boolean = ViewTypes.isReact(viewTypeAt(position))

  // The laid-out rows along the scroll axis, in px from the padded leading edge, translation included.
  // Without the gaps, a row is its own box, as viewability counts it.
  fun childFrames(gaps: Boolean = true): List<ChildFrame> {
    val lm = manager.views
    val horizontal = manager.horizontal
    return (0 until lm.childCount).mapNotNull { i ->
      val child = lm.getChildAt(i) ?: return@mapNotNull null
      val position = lm.getPosition(child)
      if (position == RecyclerView.NO_POSITION) return@mapNotNull null
      if (horizontal) {
        val tx = child.translationX.toInt()
        val left = if (gaps) lm.getDecoratedLeft(child) else child.left
        val right = if (gaps) lm.getDecoratedRight(child) else child.right
        ChildFrame(position, left - recycler.paddingLeft + tx, right - recycler.paddingLeft + tx)
      } else {
        val ty = child.translationY.toInt()
        val top = if (gaps) lm.getDecoratedTop(child) else child.top
        val bottom = if (gaps) lm.getDecoratedBottom(child) else child.bottom
        ChildFrame(position, top - recycler.paddingTop + ty, bottom - recycler.paddingTop + ty)
      }
    }
  }

  // index counts data items, as FlatList's does; the header and footer are reached by offset and scrollToEnd.
  fun scrollToIndex(id: Int, index: Int, animated: Boolean, viewPosition: Float, viewOffsetDp: Double, belowHeader: Boolean) {
    beginCommand(id)
    requestJump(JumpTarget.Index(index), animated, viewPosition, viewOffsetDp, belowHeader = belowHeader)
  }

  // A row already fully in view ends the command where the list is. An index past the data lands at the end edge.
  fun scrollIndexIntoView(id: Int, index: Int, animated: Boolean, viewOffsetDp: Double) {
    beginCommand(id)
    val target = JumpTarget.Index(index)
    val position = target.position(rows)
    // In view counts the whole list, padding included, as an index lands in it. The frames count from the padded start.
    val paddingPx = if (geometry.horizontal) recycler.paddingLeft else recycler.paddingTop
    val viewPosition = when {
      position == null || target.waitsForData(rows) -> 1f
      else -> IntoView.target(position, childFrames(), sticky.listHeaderPx - paddingPx, axisLengthPx() - paddingPx)
    }
    if (viewPosition == null) {
      // As any new scroll does: an earlier command's realign or glide must not move the row back out.
      pendingAlign = null
      jumps.cancel()?.let { dropJump(it) }
      forgetLanding()
      recycler.stopScroll()
      startFollowScroll(null)
      landCommand()
      return
    }
    requestJump(target, animated, viewPosition, viewOffsetDp)
  }

  // React rows paint a frame or more after their bind, so a jump first has the rows it will show rendered.
  private fun requestJump(
    target: JumpTarget,
    animated: Boolean,
    viewPosition: Float,
    viewOffsetDp: Double,
    command: Boolean = true,
    follow: Boolean = false,
    takesOver: Boolean = false,
    belowHeader: Boolean = false,
  ) {
    jumps.cancel()?.let { dropJump(it) }
    forgetLanding()
    if (landingOf(target, viewOffsetDp) == null && !target.waitsForData(rows)) {
      if (command) landCommand()
      return
    }
    val jump = Jump(target, animated, viewPosition, viewOffsetDp, adapter.allocateHolderId(), command, follow, takesOver, belowHeader)
    val waiting = reserveJump(jump)
    if (waiting.isEmpty() && !target.waitsForData(rows)) {
      runJump(jump)
      return
    }
    jumps.request(jump, waiting, SystemClock.uptimeMillis(), target.waitsForData(rows))
    removeCallbacks(jumpDue)
    postDelayed(jumpDue, ScrollTargets.JUMP_WAIT_MS)
    startFollowScroll(target)
  }

  // The slots of the React rows the jump shows that have not rendered yet.
  private fun reserveJump(jump: Jump): Set<Int> {
    takeRenderedLengths(jump)
    val at = landingOf(jump) ?: return emptySet()
    val shown = jumpRows(at, jump.animated, jump.viewPosition)
    val pinned = ScrollTargets.pinnedOver(sticky.indices, shown.screens, inverted) + listOfNotNull(headerOver(jump))
    val listHeader = if (sticky.pinsListHeader) listOf(0) else emptyList()
    val requests = (windowOf(jump, shown) + shown.between + listHeader).distinct().filter { isReactRow(it) }.map { adapter.slotRequest(it, viewTypeAt(it)) } +
      pinned.distinct().filter(::isReactRow).map { adapter.pinnedRequest(it, viewTypeAt(it)) }
    return slots.reserve(jump.owner, requests)
  }

  private fun windowOf(jump: Jump, shown: JumpRows): IntRange {
    // An offset counts the rows before it, so those the extra layout space binds there measure before it lands.
    if (jump.target !is JumpTarget.Offset || shape?.masonry == true || shown.window.isEmpty()) return shown.window
    return ScrollTargets.leadFirst(shown.window.first, ExtraLayoutSpace.of(drawDistancePx, axisLengthPx()), ::windowLengthPx)..shown.window.last
  }

  // Rows render at other lengths than their estimates, so a jump shows other rows, which can have rendered too.
  private fun takeRenderedLengths(jump: Jump) {
    // With the columns in turn nothing holds the rows in view, so a length before them would move a column before the glide starts.
    val after = if (jump.animated && shape?.masonry == true && masonryInTurn) manager.findLastVisibleItemPosition() else -1
    for (round in 0 until MAX_REALIGNS) {
      val at = landingOf(jump) ?: return
      val shown = jumpRows(at, jump.animated, jump.viewPosition)
      val found = (windowOf(jump, shown) + shown.between).distinct().filter { it > after && isReactRow(it) }.mapNotNull { position ->
        slots.renderedExactPx(adapter.slotRequest(position, viewTypeAt(position)), geometry.horizontal)?.let { position to it }
      }
      val lengths = FloatArray(found.size) { found[it].second }
      val changed = model.push(IntArray(found.size) { found[it].first }, lengths, IntArray(found.size) { lengths[it].roundToInt() }, found.size, LengthFeed.lastPosition(childSamples()))
      if (changed == 0) return
    }
  }

  private fun settleJump(jump: Jump) {
    val more = reserveJump(jump)
    if (more.isEmpty() || !jumps.rewait(jump, more, SystemClock.uptimeMillis())) runJump(jump)
  }

  // New data moves a waiting jump's target, so it waits for the new rows it shows, before the same deadline.
  private fun retargetJump() {
    val waiting = jumps.pending ?: return
    slots.dropReserved(waiting.owner)
    val jump = waiting.copy(owner = adapter.allocateHolderId())
    val slotsLeft = reserveJump(jump)
    val waitsForData = jump.target.waitsForData(rows)
    jumps.retarget(jump, slotsLeft, waitsForData)
    if (slotsLeft.isEmpty() && !waitsForData) jumps.cancel()?.let { runJump(it) }
  }

  // An instant scroll to an offset, until the next layout pass.
  private var scrollOfFrame: Jump? = null

  private fun runJump(requested: Jump) {
    // A finger can lift, and snap, while the jump waits for its rows.
    forgetSnap()
    leaveCard()
    removeCallbacks(jumpDue)
    // The wait can run out with some of its rows rendered.
    takeRenderedLengths(requested)
    val jump = if (landsAtEnd(requested.target)) requested.copy(target = JumpTarget.End, viewPosition = 1f, viewOffsetDp = 0.0) else requested
    scrollOfFrame = requested.takeIf { it.target is JumpTarget.Offset && !it.animated }
    slots.lend(jump.owner)
    val at = landingOf(jump) ?: return if (jump.command) landCommand() else Unit
    if (!jump.animated) reclaimOnLayout = true
    // The glide this one replaces goes idle first, which would take the slots back before their rows bind.
    reclaimOnIdle = false
    if (jump.command || jump.follow) {
      landing = jump
      aimedAt = at
    }
    // A glide that stopped while the jump waited for its rows leaves nothing to take over.
    if (!jump.takesOver || !gliding) glideClock.restart()
    startScroll(at, jump.animated, jump.viewPosition, jump.command, steers = jump.command || jump.follow)
    if (jump.animated) reclaimOnIdle = true
    startFollowScroll(jump.target)
  }

  // A scroll still on its way as the list leaves the window lands at once, so the list comes back where it was going.
  private fun landScrollInFlight() {
    val jump = jumps.cancel() ?: landing?.takeIf { gliding } ?: return
    forgetLanding()
    runJump(jump.copy(animated = false))
  }

  // The sticky row that covers the list's start once the jump has landed under it.
  private fun headerOver(jump: Jump): Int? {
    if (!jump.belowHeader) return null
    return jump.target.position(rows)?.let { ScrollTargets.headerOver(sticky.indices, it, inverted) }
  }

  // The headers a row asked for by its index lands under: the pinned list header, then the sticky row over it.
  private fun headersOver(target: JumpTarget, stickyRow: Int? = null, belowListHeader: Boolean = true): List<Int> {
    val underList = belowListHeader && sticky.pinsListHeader && target is JumpTarget.Index && (target.position(rows) ?: 0) > 0
    return listOfNotNull(if (underList) 0 else null, stickyRow)
  }

  private fun headersLengthPx(headers: List<Int>): Int = if (headers.isEmpty()) 0 else sticky.offsetPx + headers.sumOf(::headerLengthPx)

  private fun headersRendered(headers: List<Int>): Boolean = headers.all { !isReactRow(it) || headerRenderedPx(it) != null }

  // The length of a React header once one of its two views rendered, null before.
  private fun headerRenderedPx(position: Int): Int? {
    val viewType = viewTypeAt(position)
    return slots.renderedLengthPx(adapter.pinnedRequest(position, viewType), geometry.horizontal)
      ?: slots.renderedLengthPx(adapter.slotRequest(position, viewType), geometry.horizontal)
  }

  private fun headerLengthPx(position: Int): Int = (if (isReactRow(position)) headerRenderedPx(position) else null) ?: rowLengthPx(position)

  private fun landingOf(jump: Jump): JumpLanding? =
    landingOf(jump.target, jump.viewOffsetDp)?.let { under(headersOver(jump.target, headerOver(jump), jump.belowListHeader), it, jump.viewPosition) }

  private fun under(headers: List<Int>, at: JumpLanding, viewPosition: Float): JumpLanding {
    if (headers.isEmpty()) return at
    val headerPx = headersLengthPx(headers)
    val leadPx = ScrollTargets.headerLeadPx(headerPx, viewPosition, inverted)
    // The first visible row is one under the headers, and RecyclerView keeps that one in place instead of the target.
    return at.copy(viewOffsetPx = at.viewOffsetPx + leadPx, overPadding = true, beforePx = at.beforePx + leadPx, headers = headers, headerPx = headerPx)
  }

  private fun landingOf(target: JumpTarget, viewOffsetDp: Double): JumpLanding? = when (target) {
    is JumpTarget.Offset -> landingAt(target).takeIf { it.position >= 0 }?.let {
      JumpLanding(it.position, ScrollTargets.landingViewOffsetPx(it, contentStartPaddingPx()), it.remainderPx.roundToInt().coerceAtLeast(0))
    }
    is JumpTarget.Index, is JumpTarget.Position, JumpTarget.End -> target.position(rows)?.let { row ->
      val it = if (target == JumpTarget.End) endPosition() else row
      val padded = ScrollTargets.padded(target)
      val paddingPx = contentStartPaddingPx() - startRoomPx()
      val beforePx = (viewOffsetDp * density).roundToInt()
      val offsetPx = ScrollTargets.targetViewOffsetPx(beforePx, padded, paddingPx)
      JumpLanding(it, offsetPx, 0, padded, ScrollTargets.overPadding(target, offsetPx, paddingPx), beforePx, startRoomPx(), toEnd = target == JumpTarget.End)
    }
  }

  // Rows measured on the way move where an offset lands, so the seeking glide aims at the row that now holds it.
  private fun retargetGlide() {
    val jump = landing ?: return
    val scroller = glide ?: return
    if (!scroller.isRunning) return steerGlideTail(jump, scroller)
    if (jump.target !is JumpTarget.Offset) return
    val now = ScrollTargets.glideRetarget(jump.target, aimedAt, landingOf(jump)) ?: return
    aimedAt = now
    scroller.retarget(now.position, now.viewOffsetPx)
  }

  // Rows measured under the last segment, or a resize, move where it ends, so it turns onto the offset or the end on the same curve.
  private fun steerGlideTail(jump: Jump, scroller: FlumeSmoothScroller) {
    val tail = scroller.tail ?: return
    if (recycler.scrollState != RecyclerView.SCROLL_STATE_SETTLING) return
    // Rows that measure can push an offset back and forth. The end moves only as the content does.
    if (tailSteers >= MAX_REALIGNS && !reachesVisualBottom(jump.target)) return
    val nowMs = AnimationUtils.currentAnimationTimeMillis()
    val target = jump.target
    val leftPx = when {
      target is JumpTarget.Offset -> screenPxTo(landingOffsetPx(target))
      reachesVisualBottom(target) -> offsetReader.read()?.leftPx?.takeUnless { inverted } ?: EndDistance.px(scrollMetrics())
      else -> return
    }
    val needed = ScrollTargets.steeredTail(leftPx, tail.remainingPx(nowMs)) ?: return
    val horizontal = geometry.horizontal
    if (!canScroll(needed)) return
    tailSteers++
    val ms = maxOf(tail.remainingMs(nowMs), scroller.decelerationMs(abs(needed)))
    scroller.tail = GlideTail(needed, ms, nowMs, scroller.decelerate::getInterpolation)
    recycler.smoothScrollBy(if (horizontal) needed else 0, if (horizontal) 0 else needed, scroller.decelerate, ms)
  }

  // Sends a fling to its snap point. False leaves it to its momentum.
  private fun snapFling(velocityPx: Int): Boolean {
    if (!snapProps.active || abs(velocityPx) < recycler.minFlingVelocity) return false
    // The list flings at a share of the finger's speed, and the snap leaves at the whole of it.
    flinger.fling(0, 0, (velocityPx * recycler.flingFactor).toInt(), 0, Int.MIN_VALUE, Int.MAX_VALUE, 0, 0)
    return snap(flinger.finalX, velocityPx / 1000f, flinger.duration)
  }

  // From where the list is, with the way its momentum would go and the finger's speed in RecyclerView's direction.
  private fun snap(travelPx: Int, velocityPxPerMs: Float, flingMs: Int): Boolean {
    val config = snapProps.config(density, rows)
    val offsetPx = contentOffsetPx()
    val sign = if (inverted) -1 else 1
    fun pick(fromPx: Double) =
      model.snap(config, fromPx, fromPx + sign * travelPx.toDouble(), sign * velocityPxPerMs.toDouble(), axisLengthPx(), wayLength)
    var target = pick(offsetPx) ?: return false
    var neededPx = screenPxTo(target.offsetPx, target, snapLine())
    // The point the list is on can be a px from where it reads, and a fling that picks it means the one after.
    if (velocityPxPerMs != 0f && abs(neededPx) <= 1) {
      target = pick(target.offsetPx) ?: return false
      neededPx = screenPxTo(target.offsetPx, target, snapLine())
    }
    // An end can keep a list at rest from its point.
    if (neededPx == 0 || (velocityPxPerMs == 0f && (stepsOnto(neededPx) || !canScroll(neededPx)))) return false
    snapping = target
    snapSteers = 0
    snapAimed = false
    snapFrom = offsetReader.firstInView()?.position ?: -1
    snapFromPx = model.contentStartPx(snapFrom, axisLengthPx())
    glideToSnap(neededPx, velocityPxPerMs, SnapTiming.durationMs(neededPx, velocityPxPerMs, flingMs, config.oneStep))
    return true
  }

  // A worklet row binds for its length, a React row has one once it rendered.
  private val wayLength = RowMeasure { position ->
    val known = !isReactRow(position) || (recycler.findViewHolderForAdapterPosition(position) as? FlumeAdapter.Holder)?.slot?.ready == true
    if (known) exactRowLengthPx(position).takeIf { it > 0 } ?: -1f else -1f
  }

  // The last pixel of a snap takes no glide, and without it a line of the next card shows. View says it cannot scroll with one left.
  private fun stepsOnto(neededPx: Int): Boolean {
    if (abs(neededPx) > 1) return false
    recycler.scrollBy(if (geometry.horizontal) neededPx else 0, if (geometry.horizontal) 0 else neededPx)
    return true
  }

  private fun canScroll(px: Int): Boolean =
    if (geometry.horizontal) recycler.canScrollAlong(px) else recycler.canScrollVertically(px)

  private fun glideToSnap(neededPx: Int, velocityPxPerMs: Float, ms: Int) {
    snapGlide.aim(neededPx, velocityPxPerMs, ms, AnimationUtils.currentAnimationTimeMillis())
    recycler.smoothScrollBy(if (geometry.horizontal) neededPx else 0, if (geometry.horizontal) 0 else neededPx, snapGlide, ms)
  }

  // React rows that render on the way move the row it goes to, and the glide turns onto it at the speed it has.
  private fun steerSnap() {
    val target = snapping?.takeIf { it.position >= 0 || !it.offsetPx.isNaN() } ?: return
    if (recycler.scrollState != RecyclerView.SCROLL_STATE_SETTLING || snapSteers >= MAX_REALIGNS) return
    val nowMs = AnimationUtils.currentAnimationTimeMillis()
    val movedPx = model.contentStartPx(snapFrom, axisLengthPx()) - snapFromPx
    val neededPx = if (target.position >= 0) snapNeededPx(target) else screenPxTo(target.offsetPx + movedPx, align = snapLine())
    val needed = ScrollTargets.steeredTail(neededPx, snapGlide.remainingPx(nowMs)) ?: return
    if (needed == 0) return
    snapSteers++
    val speed = snapGlide.velocityPxPerMs(nowMs)
    glideToSnap(needed, speed, SnapTiming.durationMs(needed, speed, snapGlide.remainingMs(nowMs), oneStep = false))
  }

  // Once, with the rows up to its card laid out, so the glide ends on it and needs no other one.
  private fun aimSnap() {
    if (snapping == null || snapAimed) return
    if (abs(snapGlide.remainingPx(AnimationUtils.currentAnimationTimeMillis())) > axisLengthPx() / 2) return
    snapAimed = true
    steerSnap()
  }

  // The line the cards rest on, as a share of the viewport.
  private fun snapLine(): Double = (snapProps.align ?: SnapAlign.Start).ordinal / 2.0

  private fun snapNeededPx(row: SnapTarget): Int {
    val offsetPx = contentOffsetPx()
    return screenPxTo(offsetPx + model.snapDistancePx(row.position, row.align, offsetPx, axisLengthPx()), row)
  }

  // The scroll to a content offset in RecyclerView's direction. Over many rows the whole px of the views are not the model's length, so
  // it counts the views up to the card that rests there, or to the row that is on the line of an alignment then.
  private fun screenPxTo(targetPx: Double, card: SnapTarget? = null, align: Double = 0.0): Int {
    val viewportPx = axisLengthPx()
    val first = if (shape?.masonry == true) null else offsetReader.firstInView()
    // Half a px on, as a sum that ends on a row can fall a hair before it.
    val linePx = if (targetPx <= 0) 0.0 else align * viewportPx
    val at = model.landing(targetPx + linePx + 0.5, viewportPx)
    if (first == null || at.position < 0) return ScrollTargets.neededPx(targetPx, contentOffsetPx(), inverted)
    val content = when {
      ScrollTargets.landsAtEnd(targetPx, model.contentLengthPx(viewportPx), viewportPx) -> offsetReader.leftToEndPx(first)
      card == null || card.position < 0 || targetPx <= 0 -> first.startPx + model.screenPx(first.position, at.position) + (at.remainderPx - 0.5 - linePx).roundToInt()
      else -> {
        // From the viewport's start to the card's, which its own whole px move for an end or a center alignment.
        val beforePx = model.contentStartPx(card.position, viewportPx) - targetPx - card.align.ordinal / 2.0 * model.viewErrorPx(card.position)
        first.startPx + model.screenPx(first.position, card.position) - beforePx.roundToInt()
      }
    }
    return if (inverted) -content else content
  }

  // At rest: a finger can lift without a fling between two points, and a snap can end short of a row that measured late.
  private fun snapsOn(): Boolean {
    if (!snapOwed || replacingScroll) return false
    val row = snapping?.takeIf { it.position >= 0 }
    val goesOn = snapProps.active && snapRests++ < MAX_REALIGNS && if (row == null) snap(0, 0f, 0) else correctSnap(row)
    if (!goesOn) forgetSnap()
    return goesOn
  }

  private fun correctSnap(row: SnapTarget): Boolean {
    val needed = snapNeededPx(row)
    if (needed == 0 || stepsOnto(needed) || !canScroll(needed)) return false
    glideToSnap(needed, 0f, SnapTiming.durationMs(needed, 0f, 0, oneStep = false))
    return true
  }

  // Another scroll has the list.
  private fun forgetSnap() {
    snapOwed = false
    snapping = null
  }

  private fun restsForSnapping(): Boolean = snapProps.active && storeId != 0 && scrollState == RecyclerView.SCROLL_STATE_IDLE &&
    !gliding && jumps.pending == null && pendingAlign == null && !landingPending && snapping == null && !model.following()

  // The rows no one measured since a resize change with the ones laid out, so the points of the props fit the rows.
  private fun catchUpLengths() {
    val shown = pushLengths().filter { it.measured && !it.leaving }.map { it.position }
    if (shown.isNotEmpty()) model.catchUp(shown.min(), shown.max())
  }

  private fun leaveCard() {
    restingCard.forget()
    focusHold.release()
  }

  private fun takeCard() {
    // The end a list follows has it, whatever card shows there.
    if (model.following()) restingCard.forget()
    if (restsForSnapping()) restingCard.take(snapProps.config(density, rows), contentOffsetPx(), axisLengthPx())
  }

  // Its row can be another one now, so a snap on its way ends on the nearest point instead.
  private fun forgetSnapRow() {
    snapping = snapping?.copy(position = -1, offsetPx = Double.NaN)
  }

  // A snap still on its way as the list leaves the window lands with the next layout, so the list comes back on its point.
  private fun landSnap() {
    val target = snapping
    forgetSnap()
    if (target == null) return
    val metrics = scrollMetrics()
    val point = if (target.position < 0) nearestSnapPx() else null
    val needed = point?.let(::screenPxTo) ?: snapNeededPx(target)
    val jump = point?.let(JumpTarget::Offset) ?: SnapTargets.jump(target, rows)
    momentum.hold(scrollState == RecyclerView.SCROLL_STATE_SETTLING)
    runJump(Jump(jump, animated = false, target.align.ordinal / 2f, 0.0, adapter.allocateHolderId(), command = false, belowListHeader = false))
    // The momentum ends where the list comes back, not where it was stopped.
    for (kind in momentum.release()) emitScroll(kind, metrics = metrics.copy(offsetPx = metrics.offsetPx + needed))
  }

  // The point nearest to where the glide was going.
  private fun nearestSnapPx(): Double {
    val leftPx = snapGlide.remainingPx(AnimationUtils.currentAnimationTimeMillis())
    val at = contentOffsetPx() + if (inverted) -leftPx else leftPx
    return model.snap(snapProps.config(density, rows), at, at, 0.0, axisLengthPx(), wayLength)?.offsetPx ?: at
  }

  // As the model's rows count it, and its last offset where the screen cannot scroll further.
  private fun contentOffsetPx(): Double {
    val read = offsetReader.read()
    if (read != null && read.exactPx < 0.5) return read.exactPx
    if (read != null && read.leftPx != 0) return offsetReader.exactPx(snapLine()) ?: read.exactPx
    val metrics = scrollMetrics()
    return ScrollMetrics.fromContentStart(metrics.offsetPx, metrics.rangePx, metrics.extentPx, inverted).toDouble()
  }

  // A new scroll replaces the landing of the one before it.
  private fun forgetLanding() {
    forgetSnap()
    glide = null
    landing = null
    landOnLayout = false
    scrollToken++
  }

  private fun landCommand() {
    commands.land()
    settleCommand()
  }

  private fun settleCommand() {
    val rest = ScrollCommands.Rest(
      moving = gliding,
      dragging = scrollState == RecyclerView.SCROLL_STATE_DRAGGING,
      jumpWaiting = jumps.pending != null,
      realignPending = pendingAlign != null,
    )
    val ended = commands.settle(rest)
    if (ended != 0) {
      landing = null
      for (kind in momentum.release()) emitScroll(kind)
      dispatch(FlumeScrollCommandEndEvent(UIManagerHelper.getSurfaceId(this), id, ended))
    }
    if (follow.settle(rest, landingPending || replacingScroll, ::scrollMetrics, axisLengthPx()) && commands.pending == 0) landing = null
    // Not every jump brings a layout pass.
    takeCard()
  }

  // A list with no rows yet has no place to land either, so it does not count as resting at its end.
  private val landingPending get() = positionPending || !opening.settled || rows.dataCount == 0

  // A drag, leaving the window, anchoring's own scroll or a dropped view ends the command in flight.
  fun endScrollCommand() {
    landing = null
    landOnLayout = false
    val ended = commands.end()
    if (ended == 0) return
    for (kind in momentum.release()) emitScroll(kind)
    dispatch(FlumeScrollCommandEndEvent(UIManagerHelper.getSurfaceId(this), id, ended))
  }

  private fun dropJump(jump: Jump) {
    removeCallbacks(jumpDue)
    slots.dropReserved(jump.owner)
  }

  // The rows a jump waits for, and its screens: where it lands, and where its glide starts. Near the rows that a masonry list has
  // from its top it waits for the ones in between too, as too few of them cannot end level.
  private class JumpRows(val window: IntRange, val screens: List<IntRange>, val between: List<Int> = emptyList())

  // An instant jump shows the screen it lands on. An animated one also shows where it starts and the rows it glides over.
  private fun jumpRows(at: JumpLanding, animated: Boolean, viewPosition: Float): JumpRows {
    val count = rows.itemCount
    val masonry = shape?.masonry == true
    val landed = if (masonry) landedTiles(at, viewPosition) else landedRows(at.position, viewPosition, at.padded, at.deeperPx, at.beforePx, at.startRoomPx)
    // A row before the screen that renders after the landing would move its column alone, so a masonry list waits for those it binds there.
    val leadPx = ExtraLayoutSpace.of(drawDistancePx, axisLengthPx())
    val window = ScrollTargets.withMargin(landed, count)
    val bound = if (masonry) landedTiles(at, viewPosition, leadPx) else landed
    val lead = if (masonry) ScrollTargets.withMargin(bound, count) else window
    val between = if (masonry) wall.ahead(bound.first, Int.MAX_VALUE).toList() else emptyList()
    val first = manager.findFirstVisibleItemPosition()
    if (!animated || first == RecyclerView.NO_POSITION) return JumpRows(lead, listOf(landed), between)
    val last = manager.findLastVisibleItemPosition()
    val near = ScrollTargets.preJump(first, at.position, last - first + 1, count)
      ?: return JumpRows(ScrollTargets.glideWindow(first..last, window, lead), listOf(landed, first..last), between)
    val start = if (masonry) landedTiles(JumpLanding(near, 0, 0, padded = true), 0f) else landedRows(near, 0f, padded = true)
    return JumpRows(ScrollTargets.glideWindow(ScrollTargets.withMargin(start, count), window, lead), listOf(landed, start), between)
  }

  private fun landedRows(target: Int, viewPosition: Float, padded: Boolean, deeperPx: Int = 0, beforePx: Int = 0, startRoomPx: Int = 0): IntRange {
    val count = rows.itemCount
    var first = target.coerceIn(0, maxOf(0, count - 1))
    while (!startsGridRow(first)) first--
    val viewportPx = axisLengthPx()
    val startPaddingPx = contentStartPaddingPx()
    val endPaddingPx = viewportPx - boxLengthPx(padded = true) - startPaddingPx
    return ScrollTargets.landedRows(
      first, viewPosition, viewportPx + deeperPx, count, ::windowLengthPx, beforePx, startPaddingPx, endPaddingPx, padded, startRoomPx,
    )
  }

  // The columns of a masonry list are not level, so the model says what shows with the item where the jump puts it.
  private fun landedTiles(at: JumpLanding, viewPosition: Float, leadPx: Int = 0): IntRange {
    val position = at.position.coerceIn(0, rows.itemCount - 1)
    val itemPx = if (ScrollTargets.needsLength(viewPosition)) rowLengthPx(position) else 0
    val offsetPx = ScrollTargets.offsetPx(viewPosition, at.viewOffsetPx, boxLengthPx(at.padded), itemPx)
    val edgePx = WallPlace.askedEdgePx(offsetPx, inverted, geometry.heightPx, recycler.paddingTop, recycler.paddingBottom)
    var shown = WallPlace.landed(wall, position, edgePx, inverted, geometry.heightPx, leadPx)
    // Worklet rows get their lengths first, which can bring others into view.
    while (true) {
      measureRowsBefore(shown.last + 1)
      val now = WallPlace.landed(wall, position, edgePx, inverted, geometry.heightPx, leadPx)
      if (now.last <= shown.last) return now
      shown = now
    }
  }

  private fun startsGridRow(position: Int): Boolean {
    val spanCount = (manager as? GridLayoutManager)?.spanCount ?: 1
    val spans = adapter.spans
    return spanCount <= 1 || position <= 0 || spans.groupIndex(position, spanCount) != spans.groupIndex(position - 1, spanCount)
  }

  // A laid-out row's length, else its group's estimate; 0 for a grid position that does not start its row.
  private fun windowLengthPx(position: Int): Int {
    if (!startsGridRow(position)) return 0
    val lengthPx = manager.views.findViewByPosition(position)?.let { if (geometry.horizontal) it.width else it.height } ?: model.itemLengthPx(position)
    // Its share of the width, so that the items across a stretch of a masonry list add up to its length.
    return if (shape?.masonry == true) lengthPx * adapter.spans.of(position, numColumns) / numColumns else lengthPx
  }

  private fun startScroll(at: JumpLanding, animated: Boolean, viewPosition: Float, command: Boolean = true, steers: Boolean = command) {
    val viewOffsetPx = at.viewOffsetPx
    val padded = at.padded
    val overPadding = at.overPadding
    val target = ScrollTargets.clampIndex(at.position, rows.itemCount) ?: return if (command) landCommand() else Unit
    val token = scrollToken
    if (command) viewability.interact()
    // Before stopScroll, whose idle state would correct the scroll this one replaces.
    pendingAlign = null
    replacing { recycler.stopScroll() }
    val anchoredAtEnd = manager.stacksFromEnd
    // A header that has not rendered is still an estimate, whatever the target is.
    val lateHeader = !headersRendered(at.headers)
    val realigns = ScrollTargets.realigns(isReactRow(target) || lateHeader, viewPosition, anchoredAtEnd, overPadding)
    if (animated) {
      val visible = manager.findFirstVisibleItemPosition()
      val perScreen = if (visible == RecyclerView.NO_POSITION) 0 else manager.findLastVisibleItemPosition() - visible + 1
      val near = ScrollTargets.preJump(visible, target, perScreen, rows.itemCount)
      if (near != null) manager.scrollToPositionWithOffset(near, 0)
      lateinit var scroller: FlumeSmoothScroller
      scroller = FlumeSmoothScroller(context, viewPosition, viewOffsetPx, inverted, padded) { glideMsPerPx(scroller) }
      scroller.targetPosition = target
      scroller.onTarget = { view ->
        val found = scroller.targetPosition
        if (ScrollTargets.realigns(isReactRow(found) || lateHeader, viewPosition, anchoredAtEnd, overPadding)) {
          pendingAlign = PendingAlign(
            found,
            viewPosition,
            scroller.viewOffsetPx,
            if (geometry.horizontal) view.width else view.height,
            anchoredAtEnd = anchoredAtEnd,
            padded = padded,
            overPadding = overPadding,
            headers = at.headers,
            headerPx = at.headerPx,
          )
        }
      }
      if (steers) {
        glide = scroller
        tailSteers = 0
      }
      this.scroller = scroller
      // One that a newer scroll replaced lands nothing, but the list may rest only now.
      scroller.onStopped = {
        if (token == scrollToken) {
          landCommand()
          // A scroll that had nowhere to move brings no idle state or layout pass to check its row.
          if (pendingAlign != null) {
            removeCallbacks(realignAfterLayout)
            post(realignAfterLayout)
          }
        } else {
          settleCommand()
        }
      }
      manager.views.startSmoothScroll(scroller)
      return
    }
    val viewportPx = boxLengthPx(padded)
    val itemPx = if (ScrollTargets.needsLength(viewPosition)) rowLengthPx(target) else 0
    if (realigns) pendingAlign = PendingAlign(target, viewPosition, viewOffsetPx, itemPx, anchoredAtEnd = anchoredAtEnd, padded = padded, overPadding = overPadding, headers = at.headers, headerPx = at.headerPx, toEnd = at.toEnd)
    manager.scrollRowTo(target, ScrollTargets.offsetPx(viewPosition, viewOffsetPx, viewportPx, itemPx))
    positionPending = true
    if (command) landOnLayout = true
  }

  // The speed that takes the list to the scroller's row in the time a ScrollView takes.
  private fun glideMsPerPx(scroller: FlumeSmoothScroller): Float {
    val metrics = scrollMetrics()
    val rowPx = model.itemLengthPx(scroller.targetPosition)
    val startPx = (model.startPx(scroller.targetPosition, axisLengthPx()) - metrics.offsetPx).roundToInt()
    val box = if (geometry.horizontal) recycler.paddingLeft to recycler.width - recycler.paddingRight else recycler.paddingTop to recycler.height - recycler.paddingBottom
    val movePx = scroller.calculateDtToFit(startPx, startPx + rowPx, box.first, box.second, LinearSmoothScroller.SNAP_TO_START)
    // The content's own ends stop the list before a row placed past them.
    val distancePx = minOf(abs(movePx), if (movePx > 0) metrics.offsetPx else EndDistance.px(metrics))
    val laidOutPx = ExtraLayoutSpace.of(drawDistancePx, axisLengthPx()) + rowPx
    val minMs = glideClock.leftMs(AnimationUtils.currentAnimationTimeMillis())
    return ScrollTargets.speedMsPerPx(25f / resources.displayMetrics.densityDpi, distancePx, laidOutPx, minMs, SMOOTH_SCROLL_BUDGET_MS)
  }

  // RecyclerView drops a layout request made inside its own layout pass, so a correction found there waits for the pass to end.
  private val realignAfterLayout = Runnable { realign() }

  // The pinned copy renders outside the list, so no layout pass of the list tells its length.
  fun pinnedHeaderRendered() {
    if (!loaded && loadCount >= 0) recycler.requestLayout()
    if (pendingAlign?.headers.isNullOrEmpty()) return
    removeCallbacks(realignAfterLayout)
    post(realignAfterLayout)
  }

  // While the list rests, a React target is put back where its alignment says until it and the rows in view have measured.
  private fun realign() {
    // React rows that rendered since can end the content with another item.
    val asked = pendingAlign?.let { if (it.toEnd && rows.itemCount > 0) it.copy(position = endPosition()) else it } ?: return
    if (scrollState != RecyclerView.SCROLL_STATE_IDLE) return
    val pending = AlignCorrection.underHeader(asked, headersLengthPx(asked.headers), inverted)
    val headerReady = headersRendered(asked.headers)
    val item = recycler.findViewHolderForAdapterPosition(pending.position) as? FlumeAdapter.Holder
    val target = item?.slot?.let { slot -> slot.view?.takeIf { slot.ready } }
    val horizontal = geometry.horizontal
    val viewportPx = boxLengthPx(pending.padded)
    val startPx = item?.let { alignedStartPx(it.itemView) }
    val offset = AlignCorrection.offsetPx(pending, target != null, target?.lengthPx(horizontal) ?: 0, startPx, viewportPx)
    if (offset != null && pending.corrections < MAX_REALIGNS) {
      pendingAlign = pending.copy(corrections = pending.corrections + 1)
      manager.scrollToPositionWithOffset(pending.position, offset)
    } else if (offset != null || ((target != null || !isReactRow(pending.position)) && headerReady && reactRowsReady())) {
      pendingAlign = null
    }
    settleCommand()
  }

  // The start as scrollToPositionWithOffset counts it: from the padded start edge, or from the end under a reversed layout.
  private fun alignedStartPx(child: View): Int {
    val lm = manager.views
    return if (geometry.horizontal) {
      if (manager.reversed) recycler.width - recycler.paddingRight - lm.getDecoratedRight(child) else lm.getDecoratedLeft(child) - recycler.paddingLeft
    } else {
      if (manager.reversed) recycler.height - recycler.paddingBottom - lm.getDecoratedBottom(child) else lm.getDecoratedTop(child) - recycler.paddingTop
    }
  }

  // The rows that a masonry list measures ahead are far above the screen, and nothing waits for those.
  private fun reactRowsReady(): Boolean {
    val leadPx = if (shape?.masonry == true) ExtraLayoutSpace.of(drawDistancePx, axisLengthPx()) else Int.MAX_VALUE / 2
    return (0 until recycler.childCount).all { i ->
      val child = recycler.getChildAt(i) ?: return@all true
      if (child.bottom < -leadPx || child.top > recycler.height + leadPx) return@all true
      (recycler.getChildViewHolder(child) as? FlumeAdapter.Holder)?.slot?.ready != false
    }
  }

  // A worklet row binds into a scratch holder so it lands exactly; a React row has its measured length, else the estimate.
  private fun rowLengthPx(position: Int): Int = exactRowLengthPx(position).roundToInt()

  private fun exactRowLengthPx(position: Int): Float {
    if (storeId == 0 || !geometry.ready) return 0f
    val viewType = adapter.getItemViewType(position)
    if (ViewTypes.isReact(viewType)) {
      val holder = (recycler.findViewHolderForAdapterPosition(position) as? FlumeAdapter.Holder)?.slot
      val view = holder?.view
      if (holder != null && view != null && holder.ready) return view.exactLengthPx(geometry.horizontal)
      return model.itemLengthPx(position).toFloat()
    }
    val index = rows.dataIndex(position).takeIf { it >= 0 } ?: return 0f
    val batch = FlumeJni.bind(storeId, measureHolderId, index, geometry.cellWidthDp(adapter.spans.of(position, geometry.numColumns)), geometry.cellHeightDp()) ?: return 0f
    return (if (geometry.horizontal) batch.rawWidth else batch.rawHeight) * density
  }


  // contentContainerStyle flexGrow with justifyContent places short content and leaves the opening edge alone.
  var contentJustify = ContentJustify.Start
    set(value) {
      if (field == value) return
      field = value
      applyDrawDistance()
      pushModelConfig()
      recycler.requestLayout()
    }

  var growFooter = false
    set(value) {
      if (field == value) return
      field = value
      pushModelConfig()
      updateFooterLength()
    }

  var contentGrows = false
    set(value) {
      if (field == value) return
      field = value
      recycler.contentGrows = value
      pushModelConfig()
      // No row moves when only the growth changes, so no layout pass would send the new box.
      evaluateContentSize()
    }

  var emitContentSize = false
    set(value) {
      if (field == value) return
      field = value
      contentSizeWatch.reset()
      if (value) recycler.requestLayout()
    }
  private val contentSizeWatch = ContentSizeWatch()

  // A growing footer takes what the laid-out rows above it leave of the viewport, an upright list only.
  private fun updateFooterLength() {
    if (!rows.footer || !geometry.ready) return
    val footer = recycler.findViewHolderForAdapterPosition(rows.itemCount - 1) as? FlumeAdapter.Holder ?: return
    val slot = footer.slot ?: return
    val px = when {
      !footerGrows() -> 0
      rows.hasEmptyRow -> emptyListGrowSharePx()
      else -> {
        val first = recycler.findViewHolderForAdapterPosition(0)?.itemView
        val lm = manager.views
        val horizontal = geometry.horizontal
        if (first == null) {
          0
        } else {
          val start = if (horizontal) lm.getDecoratedLeft(first) else lm.getDecoratedTop(first)
          val footerStart = if (horizontal) lm.getDecoratedLeft(footer.itemView) else lm.getDecoratedTop(footer.itemView)
          ContentPlacement.footerMinPx(start, footerStart, if (horizontal) geometry.innerWidthPx else geometry.innerHeightPx)
        }
      }
    }
    slots.setMinMain(slot, px / density)
  }

  private fun footerGrows() = growFooter && rows.footer && !inverted

  // The empty row and a growing footer reserve the same rows and gaps, so together they fill the viewport.
  private fun emptyListGrowSharePx(): Int =
    ContentPlacement.emptyListGrowSharePx(
      viewportPx = if (geometry.horizontal) geometry.innerWidthPx else geometry.innerHeightPx,
      headerPx = if (rows.header) rowLengthPx(0) else 0,
      footerPx = if (rows.footer) rowLengthPx(rows.itemCount - 1) else 0,
      footerGrows = footerGrows(),
      rowCount = rows.itemCount,
      mainGapPx = gapsPx[0],
    )

  // The empty row fills what the header and footer leave of the viewport, so flex content centers in the visible area.
  private fun updateEmptyLength() {
    if (!rows.hasEmptyRow || !geometry.ready) return
    val holder = (recycler.findViewHolderForAdapterPosition(rows.headerCount) as? FlumeAdapter.Holder)?.slot ?: return
    slots.setMinMain(holder, emptyListGrowSharePx() / density)
  }

  // Offsets count from the content start. The jump finds the row that holds the offset each time it reads it, so it follows new data.
  fun scrollToOffset(id: Int, offsetDp: Double, animated: Boolean) {
    beginCommand(id)
    viewability.interact()
    // Before stopScroll, whose idle state would run an older command's realign.
    pendingAlign = null
    jumps.cancel()?.let { dropJump(it) }
    forgetLanding()
    recycler.stopScroll()
    requestJump(offsetTarget(ScrollTargets.commandOffsetDp(offsetDp)), animated, 0f, 0.0)
  }

  private fun resized(): Boolean = axisLengthPx() != laidOutAxisPx

  // The space inside the list's padding, past a pinned header.
  private fun rowsStartPx(): Int = maxOf(if (geometry.horizontal) recycler.paddingLeft else recycler.paddingTop, sticky.coveredPx)
  private fun rowsEndPx(): Int = if (geometry.horizontal) recycler.width - recycler.paddingRight else recycler.height - recycler.paddingBottom

  private val focusRect = Rect()

  // In an input longer than the list, the line with the cursor counts.
  private fun focusSpan(): FocusSpan? {
    // RecyclerView keeps a removed row as its focused child until the pass ends.
    val row = manager.views.focusedChild?.takeIf { it.parent === recycler } ?: return null
    // Selectable text takes the focus too.
    val view = row.findFocus()?.takeIf { it.onCheckIsTextEditor() } ?: return null
    if (axisPx(view) > axisLengthPx()) view.getFocusedRect(focusRect) else view.getDrawingRect(focusRect)
    recycler.offsetDescendantRectToMyCoords(view, focusRect)
    if (recycler.mirrored) focusRect.set(row.left + row.right - focusRect.right, focusRect.top, row.left + row.right - focusRect.left, focusRect.bottom)
    return if (geometry.horizontal) FocusSpan(view.id, focusRect.left, focusRect.right) else FocusSpan(view.id, focusRect.top, focusRect.bottom)
  }

  // From the geometry, which has the size before the RecyclerView is laid out, as when the list opens.
  private fun axisLengthPx(): Int = if (geometry.horizontal) geometry.widthPx else geometry.heightPx

  // The length a target spreads over by viewPosition: the whole list, or inside the padding for a padded one.
  private fun boxLengthPx(padded: Boolean): Int = when {
    !padded -> axisLengthPx() - startRoomPx()
    geometry.horizontal -> geometry.innerWidthPx
    else -> geometry.innerHeightPx - keyboardRoomPx
  }

  // The padding at the content start, the visual end when inverted, where a landing's view offset counts from.
  private fun contentStartPaddingPx(): Int = when {
    geometry.horizontal -> if (inverted) recycler.paddingRight else recycler.paddingLeft
    else -> if (inverted) recycler.paddingBottom else recycler.paddingTop
  }

  fun scrollToEnd(id: Int, animated: Boolean) {
    beginCommand(id)
    requestJump(JumpTarget.End, animated, 1f, 0.0)
  }

  // ScrollView's scrollTo carries no command id: it ends the command in flight, then moves along the list's axis.
  fun scrollToPoint(xDp: Double, yDp: Double, animated: Boolean) {
    endScrollCommand()
    val along = if (recycler.mirrored) (contentBoxPx() - recycler.width) / density - xDp else xDp
    val offsetDp = if (geometry.horizontal) along else yDp
    if (animated || !movedUnderFinger(offsetDp)) scrollToOffset(0, offsetDp, animated)
  }

  // ScrollView's scrollTo moves the content under a finger and the drag goes on. A bottom sheet holds its list in place that way.
  private fun movedUnderFinger(offsetDp: Double): Boolean {
    if (recycler.scrollState != RecyclerView.SCROLL_STATE_DRAGGING) return false
    val byPx = screenPxTo(maxOf(0.0, ScrollTargets.commandOffsetDp(offsetDp) * density))
    // Farther rows wait for React as in any jump.
    if (abs(byPx) > axisLengthPx()) return false
    // It takes the place of a jump that still waits for its rows.
    pendingAlign = null
    jumps.cancel()?.let { dropJump(it) }
    forgetLanding()
    recycler.scrollBy(if (geometry.horizontal) byPx else 0, if (geometry.horizontal) 0 else byPx)
    return true
  }

  fun flashScrollIndicators() = recycler.flashScrollIndicators()

  // Where the list is, as a finger on it does.
  fun cancelScroll() {
    jumps.cancel()?.let { dropJump(it) }
    pendingAlign = null
    recycler.stopScroll()
    endScrollCommand()
  }

  fun recordInteraction() {
    viewability.interact()
    evaluateViewability()
  }

  // In dp.
  private var fadingStartDp = 0.0
  private var fadingEndDp = 0.0

  fun setFadingEdges(startDp: Double = fadingStartDp, endDp: Double = fadingEndDp) {
    fadingStartDp = startDp
    fadingEndDp = endDp
    recycler.setFadingEdges((startDp * density).roundToInt(), (endDp * density).roundToInt())
  }

  fun setListOverScrollMode(value: String?) {
    recycler.overScrollMode = OverScroll.mode(value)
  }

  fun setKeyboardShouldPersistTaps(value: String?) {
    recycler.keyboardShouldPersistTaps = KeyboardTapPolicy.mode(value)
  }

  fun setRefreshColors(colors: IntArray?) {
    if (colors == null || colors.isEmpty()) refreshLayout.setColorSchemeColors() else refreshLayout.setColorSchemeColors(*colors)
  }

  fun setRefreshProgressViewOffset(offsetDp: Double) {
    refreshProgressViewOffsetDp = offsetDp
    applyRefreshOffset()
  }

  private var refreshOffsetDp = 0.0

  // The spinner comes out from under the pinned headers, which are drawn above it.
  private fun applyRefreshOffset() {
    if (!didLayout || geometry.horizontal) return
    val listHeaderPx = sticky.listHeader.view?.takeIf { sticky.pinsListHeader && it.measured }?.let { recycler.paddingTop + it.lengthPx(false) } ?: 0
    val pinnedPx = listHeaderPx + sticky.pinnedRowPx
    val offsetDp = refreshProgressViewOffsetDp + (if (pinnedPx > 0) pinnedPx + sticky.offsetPx else 0) / density
    if (offsetDp == refreshOffsetDp) return
    refreshOffsetDp = offsetDp
    val (start, end) = RefreshOffsets.of(offsetDp, density, refreshLayout.progressCircleDiameter)
    refreshLayout.setProgressViewOffset(false, start, end)
    // SwipeRefreshLayout ends a running refresh when its offsets change.
    if (refreshing) refreshLayout.isRefreshing = true
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    if (!didLayout) {
      didLayout = true
      applyRefreshOffset()
      if (refreshing) refreshLayout.isRefreshing = true
    }
    // Moving the spinner asks for a layout from inside this one. Left like that, it would hold back what the rows ask for later.
    if (refreshLayout.isLayoutRequested) post { requestLayout() }
  }

  fun setViewabilityConfigs(configs: Map<Int, ViewabilityConfig>) {
    // A layout pass evaluates, with every change of the same commit in place.
    if (viewability.configure(configs) && didLayout) recycler.requestLayout()
  }

  // A changed set is reported after minimumViewTime with the rows still in view then, the way FlatList does.
  private fun evaluateViewability() {
    if (viewability.isEmpty || storeId == 0) return
    // As FlatList, the whole list counts, padding included. The frames count from the padded start.
    val paddingPx = if (geometry.horizontal) recycler.paddingLeft else recycler.paddingTop
    val frames = childFrames(gaps = false).mapNotNull { frame -> rows.dataIndex(frame.position).takeIf { it >= 0 }?.let { frame.copy(position = it) } }
    viewability.forEach { callback, tracker ->
      val tokens = tracker.keyed(tracker.compute(axisLengthPx(), frames, -paddingPx)) { FlumeJni.keyAt(storeId, it) } ?: return@forEach
      val delay = tracker.config.minimumViewTime
      if (delay > 0) {
        postDelayed({ emitViewability(callback, viewability.find(callback)?.reportDelayed(tokens)) }, delay)
      } else {
        emitViewability(callback, tracker.report(tokens))
      }
    }
  }

  private fun emitViewability(callback: Int, report: ViewabilityReport?) {
    if (report == null) return
    dispatch(FlumeViewabilityEvent(UIManagerHelper.getSurfaceId(this), id, callback, report.viewable, report.changed))
  }

  private fun applyFullSpan() {
    (manager as? FlumeGridLayoutManager)?.laneLookup?.spans = adapter.spans
  }

  fun setSeparator(sizeDp: Double? = null, color: Int? = null, insetStartDp: Double? = null, insetEndDp: Double? = null) {
    if (sizeDp != null) separatorSizeDp = sizeDp
    if (color != null) separatorColor = color
    if (insetStartDp != null) separatorInsetStartDp = insetStartDp
    if (insetEndDp != null) separatorInsetEndDp = insetEndDp
    applySeparator()
    pushModelConfig()
  }

  private fun applySeparator() {
    separator?.let { recycler.removeItemDecoration(it) }
    val sizePx = (separatorSizeDp * density).roundToInt()
    separator = if (sizePx > 0 && shape?.masonry != true) {
      SeparatorDecoration(sizePx, separatorColor, (separatorInsetStartDp * density).roundToInt(), (separatorInsetEndDp * density).roundToInt(), adapter::separatorBreaks) { rows }
    } else {
      null
    }
    separator?.let { recycler.addItemDecoration(it) }
    recycler.invalidateItemDecorations()
  }

  // Edges are 0 left, 1 top, 2 right, 3 bottom, in dp.
  fun setContentPadding(edge: Int, dp: Double) {
    paddingPx[edge] = (dp * density).roundToInt()
    applyPadding()
  }

  // Edges as above, a fraction of the list width as Yoga resolves a percent on every edge.
  fun setPaddingPercent(edge: Int, fraction: Double) {
    if (paddingPercent[edge] == fraction.toFloat()) return
    paddingPercent[edge] = fraction.toFloat()
    applyPadding()
  }

  private var turned = false  // the list reads right to left

  // Left, top, right and bottom. JS sends the start as left, which is on the right in a list that reads right to left.
  private fun resolvedPaddingPx(): IntArray {
    val padding = ListGeometry.paddingPx(paddingPx, paddingPercent, rowsWidthPx)
    return if (turned && !horizontal) intArrayOf(padding[2], padding[1], padding[0], padding[3]) else padding
  }

  // The room react-native-keyboard-controller asks for at the start and the end of the content. It uses the one at the bottom of the screen.
  private val askedRoomPx = IntArray(2)
  private var keyboardRoomPx = 0

  fun setKeyboardRoom(atStart: Boolean, dp: Double) {
    askedRoomPx[if (atStart) 0 else 1] = (dp * density).roundToInt().coerceAtLeast(0)
    applyKeyboardRoom()
  }

  private fun roomToMakePx(): Int = if (horizontal) 0 else askedRoomPx[if (inverted) 0 else 1]

  // The first row of an inverted list is above the room.
  private fun startRoomPx(): Int = if (inverted) keyboardRoomPx else 0

  // The next layout pass keeps the rows where they are on the screen, and the library scrolls them along with the keyboard.
  private fun applyKeyboardRoom() {
    val grownPx = roomToMakePx() - keyboardRoomPx
    if (grownPx == 0) return
    val scroll = scrollOfFrame
    // A list that rests at its end would jump to the new one, ahead of the keyboard.
    if (pendingAlign?.toEnd == true && !landingPending) pendingAlign = null
    takeKeyboardRoom()
    pushModelConfig()
    noteEndGap()
    val moved = { jump: Jump -> jump.copy(target = ScrollTargets.withRoom(jump.target, grownPx, inverted)) }
    jumps.amend(moved)
    scroll?.let { runJump(moved(it)) }
  }

  private fun takeKeyboardRoom() {
    keyboardRoomPx = roomToMakePx()
    recycler.keyboardRoomPx = keyboardRoomPx
    manager.keyboardRoomPx = keyboardRoomPx
    padRecycler()
  }

  private fun paddingWithRoomPx(): IntArray = resolvedPaddingPx().also { it[3] += keyboardRoomPx }

  private fun padRecycler() {
    val padding = paddingWithRoomPx()
    recycler.setPadding(padding[0], padding[1], padding[2], padding[3])
  }

  private fun applyPadding() {
    padRecycler()
    adapter.configure(horizontal, numColumns, inverted, resolvedPaddingPx(), lanes())
    sticky.refresh(force = true)
    pushModelConfig()
  }

  // Kinds are 0 main, 1 grid row, 2 column, 3 lane inset start and 4 lane inset end, in dp.
  fun setGap(kind: Int, dp: Double) {
    val exact = (dp.coerceAtLeast(0.0) * density).toFloat()
    if (exactGapsPx[kind] == exact) return
    exactGapsPx[kind] = exact
    gapsPx[kind] = exact.roundToInt()
    if (kind >= 2) adapter.configure(horizontal, numColumns, inverted, resolvedPaddingPx(), lanes())
    applyGaps()
    recycler.invalidateItemDecorations()
    sticky.refresh(force = true)
    pushModelConfig()
  }

  private fun applyGaps() {
    val on = shape?.masonry != true && gapsPx.any { it > 0 }
    gaps?.takeIf { !on }?.let { recycler.removeItemDecoration(it) }
    gaps = if (on) gaps ?: GapDecoration(gapsPx) { rows }.also { recycler.addItemDecoration(it) } else null
  }

  private fun lanes() = Lanes(insetStartPx = gapsPx[3], insetEndPx = gapsPx[4], gapPx = gapsPx[2])

  // A grid only reverses; stackFromEnd is unsupported there, so an inverted grid with little content starts at the top.
  private fun rebuildLayoutManager() {
    val next = LayoutShape.of(horizontal, numColumns, inverted, anchorConfig.startRenderingFromBottom, masonry)
    if (next == shape) return
    forgetSnap()
    leaveCard()
    val kept = if (LayoutShape.keepsPosition(shape, next)) adapter.anchorState() else null
    // A new direction opens the list at its own edge, so where it was no longer says whether it follows its end.
    val reopens = shape != null && rows.dataCount > 0 && !LayoutShape.keepsPosition(shape, next)
    shape = next
    val orientation = if (horizontal) RecyclerView.HORIZONTAL else RecyclerView.VERTICAL
    manager = when {
      next.masonry -> FlumeMasonryLayoutManager(inverted, wall)
      numColumns > 1 -> FlumeGridLayoutManager(context, numColumns, orientation, inverted)
      else -> FlumeLinearLayoutManager(context, orientation, inverted).apply { stackFromEnd = next.stackFromEnd }
    }
    // The items of a masonry list have their gaps in their places.
    applyGaps()
    applySeparator()
    applyDrawDistance()
    hookLayoutManager()
    takeKeyboardRoom()
    slots.lendWhile { recycler.layoutManager = manager.views }
    reclaimOnLayout = true
    kept?.let { manager.scrollToPositionWithOffset(it.firstVisiblePosition, it.firstVisibleOffsetPx) }
    adapter.configure(horizontal, numColumns, inverted, resolvedPaddingPx(), lanes())
    sticky.refresh(force = true)
    pushModelConfig()
    layoutWithProps = true
    if (reopens) {
      positionPending = true
      follow.scrollStarted(toEnd = inverted || next.stackFromEnd, underFinger = false)
    }
  }

  // A new layout manager has no rows until it lays out, so it does in the frame of the props that made it.
  private var layoutWithProps = false

  fun afterProps() {
    if (layoutWithProps) {
      layoutWithProps = false
      if (width != 0 && height != 0) {
        removeCallbacks(measureAndLayout)
        measureAndLayout.run()
      }
    }
    movedOffset?.let { (x, y) ->
      movedOffset = null
      moveToOffset(x, y)
    }
  }

  private val drawDistancePx get() = if (drawDistanceDp < 0) -1 else (drawDistanceDp * density).roundToInt()

  private fun applyDrawDistance() {
    manager.drawDistancePx = drawDistancePx
    manager.justify = contentJustify
  }

  // Placed at once for the first frame, then again once its React rows render.
  private fun open(opening: Opening) {
    if (opening.offsetDp >= 0) return placeOffset(opening.offsetDp)
    model.takeMeans()
    val target = opening.target(rows)
    val end = target == JumpTarget.End
    val viewPosition = if (end) 1f else opening.viewPosition
    val viewOffsetDp = if (end) 0.0 else opening.viewOffsetDp
    val at = landingOf(target, viewOffsetDp) ?: return
    startScroll(under(headersOver(target), at, viewPosition), false, viewPosition, command = false)
    requestJump(target, false, viewPosition, viewOffsetDp, command = false)
  }

  // The offset as asked, never negative. Where it lands past the end is decided when the jump runs.
  private fun offsetTarget(offsetDp: Double): JumpTarget = JumpTarget.Offset((offsetDp * density).takeIf { it > 0 } ?: 0.0)

  private fun landingOffsetPx(target: JumpTarget.Offset): Double {
    val viewportPx = axisLengthPx()
    return ScrollTargets.landingOffsetPx(target.contentOffsetPx, model.contentLengthPx(viewportPx), viewportPx)
  }

  private fun landsAtEnd(target: JumpTarget): Boolean {
    if (target !is JumpTarget.Offset) return false
    val viewportPx = axisLengthPx()
    val contentPx = model.contentLengthPx(viewportPx)
    // Content shorter than the list, at its end, shows its last row all the way.
    if (keyboardRoomPx > 0 && abs(contentPx - keyboardRoomPx - viewportPx) < 1) return false
    return ScrollTargets.landsAtEnd(target.contentOffsetPx, contentPx, viewportPx)
  }

  // Instant and not a command, as ScrollView applies contentOffset. Past the content it rests at the end.
  private fun placeOffset(offsetDp: Double) {
    val target = offsetTarget(offsetDp)
    val at = landingOf(target, 0.0) ?: return
    startScroll(at, false, 0f, command = false)
    requestJump(target, false, 0f, 0.0, command = false)
  }

  // A contentOffset that changes after the list opened moves it there once its prop batch, which may switch the axis, is in.
  fun contentOffset(x: Double, y: Double) {
    if (opening.contentOffset(x, y)) movedOffset = x to y
  }

  // It ends a command in flight, as a drag does, and waits for its React rows as scrollToOffset does.
  private fun moveToOffset(x: Double, y: Double) {
    if (!geometry.ready || rows.itemCount == 0) return
    endScrollCommand()
    pendingAlign = null
    requestJump(offsetTarget(if (horizontal) x else y), false, 0f, 0.0, command = false)
  }

  // A scroll command sent before the opening runs wins over it.
  private fun beginCommand(id: Int) {
    opening.dropped()
    commands.begin(id)
  }

  // What is pinned lies over the rows, so Android would give it to a screen reader after them.
  override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
    val from = outChildren.size
    super.addChildrenForAccessibility(outChildren)
    outChildren.subList(from, outChildren.size).sortBy { child ->
      val top = generateSequence(child) { it.parent as? View }.first { it.parent === this }
      if (top === sticky.listHeader) 0 else if (top === sticky.pinnedView || top === sticky.reactPinned) 1 else 2
    }
  }

  private val touch = TouchPoint(this)

  fun placeOfTouch(pressId: String?, pressed: View, holderId: Int): PressPoint =
    touch.on(pressed) { x, y -> pressId?.let { FlumeJni.touchedAt(storeId, holderId, it, x, y) } }

  fun emitPress(index: Int, key: String, news: PressNews, holderId: Int) {
    if (!tellsPressed && (news.kind == PressKind.IN || news.kind == PressKind.OUT)) return
    val at = news.at ?: placeOfTouch(news.id, news.view, holderId)
    dispatch(FlumePressEvent(UIManagerHelper.getSurfaceId(this), id, news.kind, index, key, news.id, at, news.pressNext))
  }

  // From the content's start, and from the left in a horizontal list that starts at the right, as ScrollView says it.
  private fun reportedOffsetPx(metrics: ScrollRange): Int {
    val offsetPx = ScrollMetrics.fromContentStart(metrics.offsetPx, metrics.rangePx, metrics.extentPx, inverted)
    return if (recycler.mirrored) contentBoxPx() - recycler.width - offsetPx else offsetPx
  }

  private fun emitScroll(kind: ScrollKind, afterDrag: Boolean = false, metrics: ScrollRange = scrollMetrics()) {
    val horizontal = geometry.horizontal
    val offsetDp = reportedOffsetPx(metrics) / density
    val (contentWidthPx, contentHeightPx) = ScrollMetrics.contentSizePx(horizontal, contentBoxPx(), recycler.width, recycler.height)
    val (velocityX, velocityY) = velocity.of(kind, horizontal, afterDrag)
    dispatch(FlumeScrollEvent(UIManagerHelper.getSurfaceId(this), id, kind, horizontal, offsetDp, contentWidthPx / density, contentHeightPx / density, recycler.width / density, recycler.height / density, velocityX / density, velocityY / density))
  }

  private val outsideTouch = OutsideTouch()
  private var dispatching = false

  override fun dispatchTouchEvent(e: MotionEvent): Boolean = !outsideTouch.takesInside(e.downTime) || deliver(e)

  private fun deliverFromOutside(e: MotionEvent) {
    if (!outsideTouch.takesOutside(e.downTime, e.eventTime, e.actionMasked, e.getPointerId(e.actionIndex))) return
    recycler.fedFromOutside = true
    deliver(e)
    if (e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) recycler.fedFromOutside = false
  }

  // ScrollView's drag end carries the finger's velocity at release, read before RecyclerView ends the drag inside super.
  private fun deliver(e: MotionEvent): Boolean {
    touch.follow(e)
    val tracker = finger ?: VelocityTracker.obtain().also { finger = it }
    if (e.actionMasked == MotionEvent.ACTION_DOWN) {
      velocity.touchStarted()
      tracker.clear()
    }
    tracker.addMovement(e)
    if (e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) {
      tracker.computeCurrentVelocity(1)
      velocity.released(tracker.xVelocity, tracker.yVelocity, geometry.horizontal, inverted)
      tracker.recycle()
      finger = null
    }
    dispatching = true
    return super.dispatchTouchEvent(e).also { dispatching = false }
  }

  fun dispatch(event: Event<*>) {
    val reactContext = context as? ReactContext ?: return
    UIManagerHelper.getEventDispatcherForReactTag(reactContext, id)?.dispatchEvent(event)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(layoutBeforeDraw)
    if (storeId != 0) attachStore()
  }

  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private var downOnPinned = false
  private var downX = 0f
  private var downY = 0f
  private var forwarding = false
  private val pinnedTap = KeyboardGesture()
  private var swallowingPinned = false

  private fun dragsFromPinned(onPinned: Boolean, e: MotionEvent): Boolean {
    val dx = e.x - downX
    val dy = e.y - downY
    return if (geometry.horizontal) PinnedDrag.takesOver(onPinned, dx, dy, touchSlop) else PinnedDrag.takesOver(onPinned, dy, dx, touchSlop)
  }

  // A drag that starts on the pinned header scrolls the list, as it does on a ScrollView's sticky header; a tap stays with the
  // header, through the list's keyboard policy: under never it only closes the keyboard, and React hears it was taken.
  override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
    if (!dispatching) {
      deliverFromOutside(e)
      return recycler.scrollState == RecyclerView.SCROLL_STATE_DRAGGING
    }
    when (e.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downOnPinned = sticky.contains(e.x, e.y)
        // The sticky row at the top can be another one than at the last pull.
        if (!refreshing) applyRefreshOffset()
        // A touch on a row stops a fling and presses nothing, and so does one on a header above the rows.
        val stops = downOnPinned && scrollState == RecyclerView.SCROLL_STATE_SETTLING
        if (stops) recycler.stopScroll()
        downX = e.x
        downY = e.y
        pinnedTap.down(if (downOnPinned && !stops) recycler.keyboardDecision(sticky.pressableAt(e.x, e.y), sticky.textInputAt(e.x, e.y)) else TapDecision(dismiss = false, swallow = false))
        if (stops || pinnedTap.swallowing) {
          swallowingPinned = true
          NativeGestureUtil.notifyNativeGestureStarted(this, e)
          return true
        }
      }
      MotionEvent.ACTION_MOVE -> if (dragsFromPinned(downOnPinned, e)) {
        forwardToList(e)
        return true
      }
      MotionEvent.ACTION_UP -> if (downOnPinned && pinnedTap.release()) recycler.dismissKeyboard()
      MotionEvent.ACTION_CANCEL -> pinnedTap.release()
    }
    return false
  }

  override fun onTouchEvent(e: MotionEvent): Boolean {
    if (!dispatching) {
      deliverFromOutside(e)
      return true
    }
    if (swallowingPinned) {
      when (e.actionMasked) {
        MotionEvent.ACTION_MOVE -> if (dragsFromPinned(true, e)) forwardToList(e)
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          swallowingPinned = false
          NativeGestureUtil.notifyNativeGestureEnded(this, e)
          if (pinnedTap.release() && e.actionMasked == MotionEvent.ACTION_UP) recycler.dismissKeyboard()
        }
      }
      return true
    }
    if (!forwarding) return super.onTouchEvent(e)
    if (e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) forwarding = false
    return refreshLayout.dispatchTouchEvent(e)
  }

  // The list gets the gesture from its start; it reports the drag to React itself, and a drag closes nothing.
  private fun forwardToList(e: MotionEvent) {
    downOnPinned = false
    swallowingPinned = false
    pinnedTap.scrolled()
    forwarding = true
    val down = MotionEvent.obtain(e.downTime, e.eventTime, MotionEvent.ACTION_DOWN, downX, downY, e.metaState)
    refreshLayout.dispatchTouchEvent(down)
    down.recycle()
  }

  // A list clips to its bounds like a ScrollView, so a pinned copy pushed past the edge leaves the screen with it.
  override fun dispatchDraw(canvas: Canvas) {
    val saved = canvas.save()
    BackgroundStyleApplicator.clipToPaddingBox(this, canvas)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(saved)
  }

  // The size the border leaves, where the rows lay out.
  private val rowsWidthPx get() = width - paddingLeft - paddingRight
  private val rowsHeightPx get() = height - paddingTop - paddingBottom

  fun setBorder(left: Int, top: Int, right: Int, bottom: Int) {
    setPadding(left, top, right, bottom)
    if (width > 0) resizeRows()
  }

  private fun resizeRows(fontScale: Float = resources.configuration.fontScale) {
    if (paddingPercent.any { it != 0f }) applyPadding()
    snapRests = 0
    // Most rows of a horizontal list take their width from it, once JS renders them again.
    val rewidens = geometry.horizontal && geometry.widthPx > 0 && geometry.widthPx != rowsWidthPx
    if (adapter.onViewportChanged(rowsWidthPx, rowsHeightPx, fontScale)) {
      sticky.refresh(force = true)
    } else if (rewidens && snapProps.active) {
      model.invalidateLengths()
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    resizeRows()
    if (geometry.ready) opening.viewportReady(horizontal)?.let { open(it) }
    focusHold.passBegan(laidOutAxisPx)
    // The layout pass keeps the end as far as an input the user types in allows.
    if (!focusHold.shown || manager.endOverflowPx(rows.itemCount) == null) {
      focusHold.release()
      if (model.follows(FollowTrigger.Viewport)) followToEnd(false)
    }
  }

  override fun onRtlPropertiesChanged(layoutDirection: Int) {
    super.onRtlPropertiesChanged(layoutDirection)
    val app = I18nUtil.instance
    val swapsSides = app.isRTL(context) && app.doLeftAndRightSwapInRTL(context)
    turned = layoutDirection == LAYOUT_DIRECTION_RTL
    recycler.mirrored = turned && horizontal
    if (!adapter.setDirection(turned, swapsSides)) return
    applyPadding()
    recycler.invalidateItemDecorations()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    resizeRows(newConfig.fontScale)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(layoutBeforeDraw)
    dropMountListener()
    follow.left(scrollMetrics(), axisLengthPx(), landingPending)
    adapter.detach()
    endScrollCommand()
    super.onDetachedFromWindow()
  }

  // Fabric never runs a second Android layout pass, so a RecyclerView relayout is driven here: one pending pass
  // however many slots resize in a mount batch. It always posts, as the super constructor calls this before fields exist.
  override fun requestLayout() {
    super.requestLayout()
    layoutPending = true
    removeCallbacks(measureAndLayout)
    post(measureAndLayout)
  }

  private val dataRefresh = Runnable { if (storeId != 0) FlumeJni.refresh(storeId) }
  @OptIn(UnstableReactNativeAPI::class) private var mountListener: UIManagerListener? = null

  // Data JS deferred for its pre-rendered cells applies right after the mount batch that registers them, in the frame
  // that shows the rows it re-rendered with them. The post only covers a batch Fabric never reports.
  @OptIn(UnstableReactNativeAPI::class)
  fun refreshData() {
    removeCallbacks(dataRefresh)
    post(dataRefresh)
    if (mountListener != null) return
    val uiManager = UIManagerHelper.getUIManager(context as ReactContext, UIManagerType.FABRIC) ?: return
    val listener = object : UIManagerListener {
      override fun willDispatchViewUpdates(uiManager: UIManager) = Unit
      override fun willMountItems(uiManager: UIManager) = Unit
      override fun didDispatchMountItems(uiManager: UIManager) = Unit
      override fun didScheduleMountItems(uiManager: UIManager) = Unit
      // A batch that lands before the deferred data keeps the listener and the posted fallback.
      override fun didMountItems(uiManager: UIManager) {
        if (storeId == 0 || !FlumeJni.applyNow(storeId)) return
        dropMountListener()
        removeCallbacks(dataRefresh)
      }
    }
    mountListener = listener
    uiManager.addUIManagerEventListener(listener)
  }

  // The spans JS sent last belong to the mount batch that brings the token: they apply once its columns and React widths are in.
  @OptIn(UnstableReactNativeAPI::class)
  var spansToken = 0
    set(value) {
      if (field == value) return
      field = value
      val uiManager = UIManagerHelper.getUIManager(context as ReactContext, UIManagerType.FABRIC) ?: return
      uiManager.addUIManagerEventListener(object : UIManagerListener {
        override fun willDispatchViewUpdates(uiManager: UIManager) = Unit
        override fun willMountItems(uiManager: UIManager) = Unit
        override fun didDispatchMountItems(uiManager: UIManager) = Unit
        override fun didScheduleMountItems(uiManager: UIManager) = Unit
        override fun didMountItems(uiManager: UIManager) {
          uiManager.removeUIManagerEventListener(this)
          if (storeId != 0) FlumeJni.applyNow(storeId)
        }
      })
    }

  @OptIn(UnstableReactNativeAPI::class)
  fun dropMountListener() {
    val listener = mountListener ?: return
    mountListener = null
    UIManagerHelper.getUIManager(context as ReactContext, UIManagerType.FABRIC)?.removeUIManagerEventListener(listener)
  }

  fun setEstimatedItemSize(dp: Double) {
    estimatedPx = OffsetModelConfig.estimatePx(dp, density)
    pushModelConfig()
  }

  fun dropModel() = model.drop()

  fun dropNativeViews() = natives.dropAll()
}
