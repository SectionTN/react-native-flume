package me.sectiontn.flume

import android.content.Context
import android.util.DisplayMetrics
import android.view.View
import android.view.animation.AnimationUtils
import android.view.animation.Interpolator
import androidx.recyclerview.widget.LinearSmoothScroller
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// Where a jump lands in the current rows. An offset lands its row a remainder deeper, which the reserved rows reach too.
// padded: placed inside the content padding, else in the whole viewport.
data class JumpLanding(
  val position: Int,
  val viewOffsetPx: Int,
  val deeperPx: Int,
  val padded: Boolean = false,
  val overPadding: Boolean = false,
  // The room the view offset and a header keep before the position.
  val beforePx: Int = 0,
  // The room for the keyboard under the first row of an inverted list, which an offset counts and a row does not.
  val startRoomPx: Int = 0,
  // The headers it lands under, and the sum of their lengths when this was computed.
  val headers: List<Int> = emptyList(),
  val headerPx: Int = 0,
  val toEnd: Boolean = false,
)

// viewPosition is in content order: 0 puts the item's start edge at the list's start edge, 1 its end at the end.
object ScrollTargets {
  // New data sends a command on its way again, unless it is an offset that lands where its scroller already aims.
  fun resendsOnData(reset: Boolean, target: JumpTarget, aimed: JumpLanding, now: JumpLanding?): Boolean =
    reset || target !is JumpTarget.Offset || now != aimed

  // Rows measured during an offset glide move where its offset sits, and the glide aims there instead.
  fun glideRetarget(target: JumpTarget, aimed: JumpLanding, now: JumpLanding?): JumpLanding? =
    now?.takeIf { target is JumpTarget.Offset && it != aimed }

  // Where an offset lands: past the end it lands at the end as the content stands when it runs, not when it was asked.
  fun landingOffsetPx(requestedPx: Double, contentLengthPx: Double, viewportPx: Int): Double =
    requestedPx.coerceAtMost(maxOf(0.0, contentLengthPx - viewportPx))

  // An offset at or past the end of a list that scrolls lands as the end, which keeps the end while the last rows measure.
  fun landsAtEnd(requestedPx: Double, contentLengthPx: Double, viewportPx: Int): Boolean {
    val lastPx = contentLengthPx - viewportPx
    // The app's sum and the model's can differ in the last digits.
    return lastPx > 0 && requestedPx >= lastPx - 0.5
  }

  // The scroll an offset glide still needs, in RecyclerView's direction. An inverted list counts its offset from the visual end.
  fun neededPx(targetPx: Double, contentOffsetPx: Double, inverted: Boolean): Int {
    val needed = (targetPx - contentOffsetPx).roundToInt()
    return if (inverted) -needed else needed
  }

  // The last segment's new distance once rows measured under it moved where it ends, or null while it still ends on the offset.
  fun steeredTail(neededPx: Int, remainingPx: Int): Int? = neededPx.takeIf { abs(it - remainingPx) > 1 }

  // A scroll command's offset: NaN scrolls to the start, as ScrollView's scrollTo does.
  fun commandOffsetDp(offsetDp: Double): Double = if (offsetDp.isNaN()) 0.0 else offsetDp

  // The view offset that puts a landing row where its content offset sits, from the padded content-start edge.
  fun landingViewOffsetPx(landing: OffsetLanding, contentStartPaddingPx: Int): Int = (-landing.remainderPx).roundToInt() - contentStartPaddingPx

  // FlatList places an index in the whole viewport, padding included. The ends and an anchor's edge keep the padding in view.
  fun padded(target: JumpTarget): Boolean = target == JumpTarget.End || target is JumpTarget.Position

  // An index whose start rests before the padded edge, where RecyclerView does not anchor a relayout. An offset holds an offset, not a row.
  fun overPadding(target: JumpTarget, viewOffsetPx: Int, contentStartPaddingPx: Int): Boolean =
    target is JumpTarget.Index && contentStartPaddingPx > 0 && viewOffsetPx < 0

  // The view offset from the padded edge, where scrollToPositionWithOffset counts. In the whole viewport the padding comes off.
  fun targetViewOffsetPx(viewOffsetPx: Int, padded: Boolean, contentStartPaddingPx: Int): Int =
    if (padded) viewOffsetPx else viewOffsetPx - contentStartPaddingPx

  // A scroll runs before the keyboard room of its frame. It was meant for the larger one, which is at the start of an inverted list.
  fun withRoom(target: JumpTarget, grownPx: Int, inverted: Boolean): JumpTarget =
    if (target is JumpTarget.Offset && inverted && grownPx < 0) JumpTarget.Offset(maxOf(0.0, target.contentOffsetPx + grownPx)) else target

  // The sticky row that covers the top of the list with the target in view: the one before it, or after it when inverted.
  fun headerOver(sticky: IntArray, target: Int, inverted: Boolean): Int? =
    if (inverted) sticky.firstOrNull { it > target } else sticky.lastOrNull { it < target }

  // The sticky rows that pin while a jump goes through these screens, given by the rows on them.
  fun pinnedOver(sticky: IntArray, screens: List<IntRange>, inverted: Boolean): List<Int> {
    val tops = screens.filterNot(IntRange::isEmpty).map { if (inverted) it.last else it.first }
    if (tops.isEmpty()) return emptyList()
    val pinnedFirst = if (inverted) sticky.firstOrNull { it >= tops.max() } else sticky.lastOrNull { it <= tops.min() }
    return (sticky.filter { it in tops.min()..tops.max() } + listOfNotNull(pinnedFirst)).distinct()
  }

  // The view offset that places an item in the area a pinned header of this length leaves free.
  fun headerLeadPx(headerPx: Int, viewPosition: Float, inverted: Boolean): Int =
    ((if (inverted) -viewPosition else 1 - viewPosition) * headerPx).roundToInt()

  fun clampIndex(index: Int, count: Int): Int? = if (count <= 0) null else index.coerceIn(0, count - 1)

  // FlatList scrolls to the end for an initial index at or past the data.
  fun initialPosition(index: Int, rows: ListRows): Int =
    if (index < rows.dataCount) rows.position(maxOf(0, index)) else maxOf(0, rows.itemCount - 1)

  // At viewPosition 0 the offset does not depend on the row's length.
  fun needsLength(viewPosition: Float): Boolean = viewPosition != 0f

  // Past two screens a smooth scroll passes over its target between frames, so it starts one screen before it.
  fun preJump(first: Int, target: Int, perScreen: Int, itemCount: Int): Int? {
    if (perScreen <= 0 || abs(target - first) <= 2 * perScreen) return null
    val near = if (target < first) target + perScreen else target - perScreen
    return near.coerceIn(0, itemCount - 1)
  }

  const val JUMP_MARGIN_ROWS = 2
  const val MAX_JUMP_ROWS = 48
  const val JUMP_WAIT_MS = 1000L

  // The rows on screen once a jump has landed, placed as FlatList places the item. The list stops at its ends, where the
  // screen shows more rows on the other side of the target. A padded target takes its place between the paddings.
  fun landedRows(
    target: Int,
    viewPosition: Float,
    viewportPx: Int,
    itemCount: Int,
    lengthPx: (Int) -> Int,
    beforePx: Int = 0,
    startPaddingPx: Int = 0,
    endPaddingPx: Int = 0,
    padded: Boolean = false,
    startRoomPx: Int = 0,
  ): IntRange {
    if (itemCount <= 0) return IntRange.EMPTY
    val at = target.coerceIn(0, itemCount - 1)
    val roomPx = viewportPx - lengthPx(at)
    val alignPx = if (padded) roomPx - startPaddingPx - endPaddingPx else roomPx - startRoomPx
    val startPx = if (padded) startPaddingPx else startRoomPx
    val before = ((viewPosition * alignPx).roundToInt() + startPx + beforePx).coerceIn(-viewportPx, viewportPx)
    var first = at
    var above = 0
    while (first > 0 && above < before) above += lengthPx(--first)
    val after = roomPx - minOf(before, above + startPaddingPx)
    var last = at
    var below = 0
    while (last < itemCount - 1 && (below < after || lengthPx(last + 1) == 0)) below += lengthPx(++last)
    while (first > 0 && above < roomPx - below - endPaddingPx) above += lengthPx(--first)
    return first..last
  }

  // Rows can measure shorter than their estimate, so a jump waits for two more on each side.
  fun withMargin(shown: IntRange, itemCount: Int): IntRange =
    (shown.first - JUMP_MARGIN_ROWS).coerceAtLeast(0)..(shown.last + JUMP_MARGIN_ROWS).coerceAtMost(itemCount - 1)

  // The first position the extra layout space holds before a window, back to the content start.
  fun leadFirst(first: Int, distancePx: Int, lengthPx: (Int) -> Int): Int {
    var at = first
    var covered = 0
    while (at > 0 && covered < distancePx) covered += lengthPx(--at)
    return at
  }

  // An animated jump shows its landing screen and every row it glides over; past the cap, the rows nearest the target. The cap has
  // room for both screens, and the rows of the lead, which are off the screen, come on top of it.
  fun glideWindow(landing: IntRange, target: IntRange, lead: IntRange = IntRange.EMPTY): IntRange {
    val span = minOf(landing.first, target.first)..maxOf(landing.last, target.last)
    val cap = maxOf(MAX_JUMP_ROWS, landing.count() + target.count())
    val glide = when {
      span.last - span.first + 1 <= cap -> span
      landing.first < target.first -> (span.last - cap + 1)..span.last
      else -> span.first..(span.first + cap - 1)
    }
    return if (lead.isEmpty()) glide else minOf(glide.first, lead.first)..maxOf(glide.last, lead.last)
  }

  // Relayouts anchor on the last row when stacking from the end, and on a row inside the padding, so those targets drift.
  fun realigns(reactTarget: Boolean, viewPosition: Float, stacksFromEnd: Boolean, overPadding: Boolean = false): Boolean =
    reactTarget && (needsLength(viewPosition) || stacksFromEnd || overPadding)

  // RecyclerView slows down over the last laidOutPx, which take 1 / 0.3356 of their time at full speed (LinearSmoothScroller).
  private const val DECELERATION = 0.3356f

  fun decelerationMs(msPerPx: Float, px: Int): Int = ceil(px * msPerPx / DECELERATION).toInt()

  // A ScrollView animates any distance in a fixed time, so a short scroll slows down to last minMs and a long one speeds up to fit the budget.
  fun speedMsPerPx(defaultMsPerPx: Float, distancePx: Int, laidOutPx: Int, minMs: Int, budgetMs: Int): Float {
    if (distancePx <= 0) return defaultMsPerPx
    val slowingPx = laidOutPx.coerceIn(0, distancePx)
    val slowest = minMs / (distancePx - slowingPx + slowingPx / DECELERATION)
    return max(slowest, min(defaultMsPerPx, budgetMs.toFloat() / distancePx))
  }

  // The offset for scrollToPositionWithOffset, which already counts from the end under a reversed layout.
  fun offsetPx(viewPosition: Float, viewOffsetPx: Int, viewportPx: Int, itemPx: Int): Int =
    (viewPosition * (viewportPx - itemPx)).roundToInt() + viewOffsetPx

  // The delta for calculateDtToFit in visual pixels, with viewPosition spread over viewportPx. Reversed, the content start is the box end.
  fun smoothDt(
    viewStart: Int,
    viewEnd: Int,
    boxStart: Int,
    boxEnd: Int,
    viewPosition: Float,
    viewOffsetPx: Int,
    reverse: Boolean,
    viewportPx: Int = boxEnd - boxStart,
  ): Int {
    val slack = viewportPx - (viewEnd - viewStart)
    val shift = (viewPosition * slack).roundToInt()
    return if (reverse) (boxEnd - shift - viewOffsetPx) - viewEnd else (boxStart + shift + viewOffsetPx) - viewStart
  }
}

// A React row is aligned with the length it has when the scroll starts, often the estimate, and the layout manager then
// anchors on the first visible row (the last under stackFromEnd): rows measuring between it and the target push it, and
// it may measure at another length itself.
data class PendingAlign(
  val position: Int,
  val viewPosition: Float,
  val viewOffsetPx: Int,
  val assumedLengthPx: Int,
  val corrections: Int = 0,
  val anchoredAtEnd: Boolean = false,
  val padded: Boolean = false,
  val overPadding: Boolean = false,
  // The headers the target rests under and the length they were given, which can still be an estimate.
  val headers: List<Int> = emptyList(),
  val headerPx: Int = 0,
  val toEnd: Boolean = false,
)

object AlignCorrection {
  // The correction after rows came or went, null once its row or a header of it is gone.
  fun follow(pending: PendingAlign, after: (Int) -> Int?): PendingAlign? {
    val position = after(pending.position) ?: return null
    return pending.copy(position = position, headers = pending.headers.map { after(it) ?: return null })
  }

  // The alignment with the headers at their length now.
  fun underHeader(pending: PendingAlign, headerPx: Int, inverted: Boolean): PendingAlign {
    if (pending.headers.isEmpty() || headerPx == pending.headerPx) return pending
    val moved = ScrollTargets.headerLeadPx(headerPx, pending.viewPosition, inverted) - ScrollTargets.headerLeadPx(pending.headerPx, pending.viewPosition, inverted)
    return pending.copy(viewOffsetPx = pending.viewOffsetPx + moved, headerPx = headerPx)
  }

  // The offset to apply again when the target does not start where its length puts it (targetStartPx null: out of the
  // layout); null where it sits, and at viewPosition 0 when the anchor keeps it (not under stackFromEnd or over the padding).
  fun offsetPx(pending: PendingAlign, targetReady: Boolean, targetLengthPx: Int, targetStartPx: Int?, viewportPx: Int): Int? {
    if (pending.viewPosition == 0f && !pending.anchoredAtEnd && !pending.overPadding) return null
    val length = if (targetReady) targetLengthPx else pending.assumedLengthPx
    val desired = ScrollTargets.offsetPx(pending.viewPosition, pending.viewOffsetPx, viewportPx, length)
    return if (targetStartPx == desired) null else desired
  }
}

// The time a short scroll fills. One that takes over a scroll under way gets what is left of it, which also keeps its speed.
class GlideClock(private val lengthMs: Int) {
  private var endsAt: Long? = null

  fun restart() {
    endsAt = null
  }

  // Asked on a scroll's first frame, which starts the clock.
  fun leftMs(nowMs: Long): Int {
    val end = endsAt ?: (nowMs + lengthMs).also { endsAt = it }
    return (end - nowMs).coerceAtLeast(0L).toInt()
  }
}

// A glide's last segment: one fixed distance on the scroller's clock, which RecyclerView runs after the target is found.
class GlideTail(val distancePx: Int, val durationMs: Int, val startMs: Long, private val curve: (Float) -> Float) {
  private fun progress(nowMs: Long): Float = if (durationMs <= 0) 1f else ((nowMs - startMs).toFloat() / durationMs).coerceIn(0f, 1f)

  fun remainingPx(nowMs: Long): Int = distancePx - (curve(progress(nowMs)) * distancePx).roundToInt()

  fun remainingMs(nowMs: Long): Int = (durationMs - (nowMs - startMs)).coerceAtLeast(0L).toInt()
}

class FlumeSmoothScroller(
  context: Context,
  private val viewPosition: Float,
  viewOffsetPx: Int,
  private val reverse: Boolean,
  private val padded: Boolean = false,
  // Asked once, on the first frame, when the rows this scroll starts from are laid out.
  private val msPerPx: (() -> Float)? = null,
) : LinearSmoothScroller(context) {
  private val displayMetrics = context.resources.displayMetrics
  var viewOffsetPx = viewOffsetPx
    private set
  var onTarget: ((View) -> Unit)? = null
  // RecyclerView may still run the last segment after this, so the list rests only at its idle state.
  var onStopped: (() -> Unit)? = null

  // While it seeks, the scroller turns toward the new row at its next step.
  fun retarget(position: Int, viewOffsetPx: Int) {
    this.viewOffsetPx = viewOffsetPx
    targetPosition = position
    mInterimTargetDx = 0
    mInterimTargetDy = 0
    findViewByPosition(position)?.let { onChildAttachedToWindow(it) }
  }

  // RecyclerView finds the target only as it attaches, so a target laid out already, or rebound under it, is found here.
  override fun onSeekTargetStep(dx: Int, dy: Int, state: RecyclerView.State, action: Action) {
    findViewByPosition(targetPosition)?.let { onChildAttachedToWindow(it) }
    super.onSeekTargetStep(dx, dy, state, action)
  }

  override fun onStop() {
    super.onStop()
    onStopped?.invoke()
  }

  override fun calculateSpeedPerPixel(displayMetrics: DisplayMetrics): Float =
    msPerPx?.invoke() ?: super.calculateSpeedPerPixel(displayMetrics)

  override fun onTargetFound(targetView: View, state: RecyclerView.State, action: Action) {
    onTarget?.invoke(targetView)
    super.onTargetFound(targetView, state, action)
    val distance = if (layoutManager?.canScrollHorizontally() == true) action.dx else action.dy
    tail = if (action.duration > 0) GlideTail(distance, action.duration, AnimationUtils.currentAnimationTimeMillis(), decelerate::getInterpolation) else null
  }

  // The segment RecyclerView runs after the target is found, which a steer replaces.
  var tail: GlideTail? = null

  // The curve of the last segment. Steering with the same one keeps the flinger's scroller.
  val decelerate: Interpolator get() = mDecelerateInterpolator

  // The least a turned last segment takes, at RecyclerView's own speed when this scroll was slowed down to fill its time.
  fun decelerationMs(px: Int): Int = min(calculateTimeForDeceleration(px), ScrollTargets.decelerationMs(super.calculateSpeedPerPixel(displayMetrics), px))

  // The box RecyclerView passes is inside the padding. A target placed in the whole viewport spreads over the whole list.
  override fun calculateDtToFit(viewStart: Int, viewEnd: Int, boxStart: Int, boxEnd: Int, snapPreference: Int): Int {
    val lm = layoutManager
    val viewportPx = when {
      padded || lm == null -> boxEnd - boxStart
      lm.canScrollHorizontally() -> lm.width
      reverse -> lm.height - ((lm as? ListManager)?.keyboardRoomPx ?: 0)
      else -> lm.height
    }
    return ScrollTargets.smoothDt(viewStart, viewEnd, boxStart, boxEnd, viewPosition, viewOffsetPx, reverse, viewportPx)
  }

  override fun getVerticalSnapPreference(): Int = SNAP_TO_START

  override fun getHorizontalSnapPreference(): Int = SNAP_TO_START
}
