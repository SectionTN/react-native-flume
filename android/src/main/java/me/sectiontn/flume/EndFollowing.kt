package me.sectiontn.flume

import kotlin.math.roundToInt

// Append adds rows at the visual bottom only and keeps every other row in order, see followTriggerOf in ContentAnchor.h.
object FollowTriggers {
  // removed, inserted and moved hold pairs, an index and a count or two positions.
  fun of(reset: Boolean, removed: IntArray, inserted: IntArray, moved: IntArray, newCount: Int, inverted: Boolean): FollowTrigger {
    if (reset || removed.isNotEmpty() || moved.isNotEmpty() || inserted.isEmpty()) return FollowTrigger.Data
    val added = (1 until inserted.size step 2).sumOf { inserted[it] }
    val first = if (inverted) 0 else newCount - added
    val appends = (inserted.indices step 2).all { inserted[it] >= first && inserted[it] + inserted[it + 1] <= first + added }
    return if (appends) FollowTrigger.Append else FollowTrigger.Data
  }
}

// Any scroll the app or the system started, as the end follow counts it: open until the list rests.
class ScrollInFlight {
  var open = false
    private set

  fun start() {
    open = true
  }

  // True once, when the open scroll finds the list at rest with its position laid out.
  fun settle(rest: ScrollCommands.Rest, positionPending: Boolean): Boolean {
    if (!open || rest.moving || rest.dragging || rest.jumpWaiting || rest.realignPending || positionPending) return false
    open = false
    return true
  }

  // Closes an open scroll at once, as leaving the window does, and says whether there was one.
  fun end(): Boolean = open.also { open = false }
}

// Content that grew below the viewport since the finger lifted does not count against a fling, as LegendList credits it.
class LiftCredit {
  private var lift: ScrollRange? = null
  private var scrolledPx = 0.0

  fun lifted(range: ScrollRange) {
    lift = range
    scrolledPx = 0.0
  }

  // The offsets are the model's px, and a long fling over whole px views is some px off them.
  fun scrolled(px: Int, modelPerScreenPx: () -> Double) {
    if (lift != null) scrolledPx += px * modelPerScreenPx()
  }

  fun forget() {
    lift = null
  }

  // The distance from the visual bottom, less that growth. Growth above the viewport moved the offset with it.
  fun distancePx(now: ScrollRange): Int {
    val from = lift ?: return EndDistance.px(now)
    lift = null
    val grownAbove = now.offsetPx - from.offsetPx - scrolledPx.roundToInt()
    val grownBelow = now.rangePx - from.rangePx - grownAbove
    return maxOf(0, EndDistance.px(now) - maxOf(0, grownBelow))
  }
}

object EndDistance {
  // The offset counts from the visual top in both orientations, so what is left of the range is below.
  fun px(range: ScrollRange): Int = maxOf(0, range.rangePx - range.offsetPx - range.extentPx)

  // How far the content's visual end sits past the viewport's, nothing for content that ends above it.
  fun overflowPx(contentEndPx: Int, viewportEndPx: Int): Int = maxOf(0, contentEndPx - viewportEndPx)
}

// What a layout pass found, for the rule that decides whether it keeps the visual end in view.
data class EndPass(
  val overflowPx: Int,
  // How far the end sat past the viewport before the pass, null when it was not laid out.
  val gapPx: Int?,
  val resting: Boolean,
  val viewportChanged: Boolean = false,
  val componentsChanged: Boolean = false,
  // A growing footer still fills the free space, so it gives way to rows that grow.
  val footerFills: Boolean = false,
) {
  // Only a pass that moved the end keeps it, and a scroll under way lands on the end itself. New rows count as item layout, as on LegendList.
  fun keepsEnd(follows: (FollowTrigger) -> Boolean): Boolean {
    if (!resting || footerFills || overflowPx == 0 || overflowPx == gapPx) return false
    if (viewportChanged) return follows(FollowTrigger.Viewport)
    return follows(if (componentsChanged) FollowTrigger.ComponentLayout else FollowTrigger.ItemLayout)
  }
}

// Tells the core's end follow what moves the list. Distances and viewports are read when the list calls.
class EndFollowDriver(private val model: EndFollowModel) {
  private val inFlight = ScrollInFlight()
  private val lift = LiftCredit()
  private var dragOpen = false

  fun dragBegan() {
    model.dragBegan()
    inFlight.end()
    dragOpen = true
  }

  fun lifted(range: ScrollRange) = lift.lifted(range)

  // A finger that moves the list again takes over from the fling before it, whose growth no longer counts.
  fun scrolled(px: Int, underFinger: Boolean, modelPerScreenPx: () -> Double) {
    if (underFinger) lift.forget() else lift.scrolled(px, modelPerScreenPx)
  }

  // The user's scroll settled, after any momentum.
  fun dragSettled(range: ScrollRange, viewportPx: Int) {
    if (!dragOpen) return
    dragOpen = false
    model.dragEnded(lift.distancePx(range).toDouble(), viewportPx)
  }

  // Called once a scroll is issued with its moving state set, so a list found at rest has finished it.
  fun scrollStarted(toEnd: Boolean, underFinger: Boolean) {
    lift.forget()
    model.commandStarted(toEnd, underFinger)
    inFlight.start()
  }

  // True when the scroll in flight ended here.
  fun settle(rest: ScrollCommands.Rest, positionPending: Boolean, range: () -> ScrollRange, viewportPx: Int): Boolean {
    if (!inFlight.settle(rest, positionPending)) return false
    model.commandEnded(EndDistance.px(range()).toDouble(), viewportPx)
    return true
  }

  // A wheel moves the list in one step with no scroll state of its own.
  fun movedAtRest(range: ScrollRange, viewportPx: Int) {
    model.commandStarted(toEnd = false, underFinger = false)
    model.commandEnded(EndDistance.px(range).toDouble(), viewportPx)
  }

  // Leaving the window ends whatever scroll was under way where the list is. One not laid out yet stays open and lands on return.
  fun left(range: ScrollRange, viewportPx: Int, positionPending: Boolean) {
    if (!positionPending && inFlight.end()) model.commandEnded(EndDistance.px(range).toDouble(), viewportPx)
    dragSettled(range, viewportPx)
  }

  fun rested(range: ScrollRange, viewportPx: Int) = model.rested(EndDistance.px(range).toDouble(), viewportPx)
}
