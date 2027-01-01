package me.sectiontn.flume

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.view.FocusFinder
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.recyclerview.widget.RecyclerView
import com.facebook.react.bridge.ReactContext
import com.facebook.react.uimanager.TouchTargetHelper
import com.facebook.react.uimanager.events.NativeGestureUtil

// decelerationRate scales the fling velocity: RecyclerView exposes no friction, so fast halves it.
object FlingFactor {
  fun of(decelerationRate: Double): Float {
    val t = ((decelerationRate - 0.99) / (0.998 - 0.99)).toFloat()
    return (0.5f + 0.5f * t).coerceIn(0.25f, 1f)
  }
}

enum class KeyboardTaps { ALWAYS, NEVER, HANDLED }

data class TapDecision(val dismiss: Boolean, val swallow: Boolean)

// never: the first tap only closes the keyboard. handled: a tap off any pressable closes it. always: never. A text input always gets its tap.
object KeyboardTapPolicy {
  fun decide(mode: KeyboardTaps, keyboardUp: Boolean, pressableHit: Boolean, textInputHit: Boolean): TapDecision = when {
    !keyboardUp || mode == KeyboardTaps.ALWAYS || textInputHit -> TapDecision(dismiss = false, swallow = false)
    mode == KeyboardTaps.NEVER -> TapDecision(dismiss = true, swallow = true)
    else -> TapDecision(dismiss = !pressableHit, swallow = false)
  }

  fun mode(value: String?): KeyboardTaps = when (value) {
    "always" -> KeyboardTaps.ALWAYS
    "handled" -> KeyboardTaps.HANDLED
    else -> KeyboardTaps.NEVER
  }
}

// ScrollView's responder logic: a gesture the policy dismisses on closes the keyboard at its release, unless it scrolled.
class KeyboardGesture {
  var swallowing = false
    private set
  private var dismissOnRelease = false

  fun down(decision: TapDecision) {
    swallowing = decision.swallow
    dismissOnRelease = decision.dismiss
  }

  fun scrolled() {
    dismissOnRelease = false
  }

  // True when the keyboard closes now.
  fun release(): Boolean {
    val dismiss = dismissOnRelease
    swallowing = false
    dismissOnRelease = false
    return dismiss
  }
}

enum class GestureSignal { NONE, STARTED, ENDED }

// React Native hears of a gesture the list takes (a drag, or a tap the keyboard policy swallows) once, and of its end,
// so a Pressable in a React cell cancels instead of firing, as in ReactScrollView.
class NativeGestureTracker {
  private var started = false

  fun onEvent(actionMasked: Int, dragging: Boolean, swallowing: Boolean): GestureSignal {
    if (actionMasked == MotionEvent.ACTION_UP || actionMasked == MotionEvent.ACTION_CANCEL) {
      val ended = started
      started = false
      return if (ended) GestureSignal.ENDED else GestureSignal.NONE
    }
    if (actionMasked == MotionEvent.ACTION_DOWN) started = false
    if (started || !(dragging || swallowing)) return GestureSignal.NONE
    started = true
    return GestureSignal.STARTED
  }
}

// ScrollView looks at the JS touch target, found as JSTouchDispatcher finds it (z-index, transforms, pointerEvents).
object TextInputHit {
  fun at(group: ViewGroup, x: Float, y: Float): Boolean =
    group.findViewById<View>(TouchTargetHelper.findTargetTagForTouch(x, y, group)) is EditText
}

// ScrollView's rule: a focused input with the keyboard shown; before API 30 the IME's visibility is unknown and counts as shown.
object KeyboardState {
  fun dismissible(hasFocusedInput: Boolean, imeVisible: Boolean?): Boolean = hasFocusedInput && imeVisible != false
}

object OverScroll {
  fun mode(value: String?): Int = when (value) {
    "always" -> View.OVER_SCROLL_ALWAYS
    "never" -> View.OVER_SCROLL_NEVER
    else -> View.OVER_SCROLL_IF_CONTENT_SCROLLS
  }
}

// ScrollView's default style gives the view its themed scroll bars, which a view built in code lacks.
class FlumeRecyclerView(context: Context) :
  RecyclerView(context, null, android.R.attr.scrollViewStyle) {
  var scrollEnabled = true
  var flingFactor = 1f
  var keyboardShouldPersistTaps = KeyboardTaps.NEVER
  private val keyboardGesture = KeyboardGesture()
  private val nativeGesture = NativeGestureTracker()
  private val backgroundPaint = Paint()

  init {
    // The style enables the vertical bar only. Outside the padding, as React Native's ScrollView draws it.
    isHorizontalScrollBarEnabled = true
    scrollBarStyle = View.SCROLLBARS_OUTSIDE_OVERLAY
  }

  // The position of the row that lies under its pinned copy, -1 without one.
  var coveredRow: () -> Int = { -1 }

  // Android sorts children by where they are on screen, so a screen reader would jump between the columns of a masonry list. It reads a
  // pinned row from its copy.
  override fun addChildrenForAccessibility(outChildren: ArrayList<View>) {
    val from = outChildren.size
    super.addChildrenForAccessibility(outChildren)
    val covered = coveredRow()
    if (covered >= 0) outChildren.subList(from, outChildren.size).removeAll { findContainingViewHolder(it)?.layoutPosition == covered }
    val manager = layoutManager as? FlumeMasonryLayoutManager ?: return
    val order = compareBy<View> { findContainingViewHolder(it)?.layoutPosition ?: NO_POSITION }
    outChildren.subList(from, outChildren.size).sortWith(if (manager.reversed) order.reversed() else order)
  }

  // contentContainerStyle's backgroundColor, 0 for none: the rows and their padding, scrolled with them.
  var contentBackground = 0
    set(value) {
      if (field == value) return
      field = value
      backgroundPaint.color = value
      setWillNotDraw(false)
      invalidate()
    }

  // RecyclerView stops its scroll as it leaves the window, so this runs first.
  var onLeavingWindow: (() -> Unit)? = null

  override fun onDetachedFromWindow() {
    onLeavingWindow?.invoke()
    super.onDetachedFromWindow()
  }

  // ScrollView's flashScrollIndicators: the scroll bars show, then fade as after a scroll.
  fun flashScrollIndicators() {
    awakenScrollBars()
  }

  // Fills the space that the rows leave past their end.
  var endFillColor = 0
    set(value) {
      field = value
      endFillPaint.color = value
      invalidate()
    }
  private val endFillPaint = Paint()

  private var fades = FadingEdges(0, 0)

  fun setFadingEdges(startPx: Int, endPx: Int) {
    fades = FadingEdges(startPx, endPx)
    setFadingEdgeLength(fades.lengthPx)
    invalidate()
  }

  private val horizontal: Boolean get() = listManager?.horizontal == true
  // Whether the first row is at the far end.
  private val reversed: Boolean get() = listManager?.reversed == true

  // A horizontal list that reads from right to left. It is drawn mirrored and each row is mirrored back, so all of it counts from the
  // list's start, on either side.
  var mirrored = false
    set(value) {
      if (field == value) return
      field = value
      scaleX = if (value) -1f else 1f
      layoutDirection = if (value) LAYOUT_DIRECTION_LTR else LAYOUT_DIRECTION_INHERIT
      for (i in 0 until childCount) mirrorBack(getChildAt(i))
    }

  override fun onChildAttachedToWindow(child: View) {
    super.onChildAttachedToWindow(child)
    mirrorBack(child)
  }

  private fun mirrorBack(row: View) {
    row.scaleX = if (mirrored) -1f else 1f
    row.layoutDirection = if (mirrored) LAYOUT_DIRECTION_RTL else LAYOUT_DIRECTION_INHERIT
  }

  // The views around the list ask about the sides of the screen, and RecyclerView asks itself about its start and its end.
  private var asksItself = false

  override fun canScrollHorizontally(direction: Int): Boolean =
    super.canScrollHorizontally(if (mirrored && !asksItself) -direction else direction)

  fun canScrollAlong(px: Int): Boolean = askingItself { canScrollHorizontally(px) }

  private inline fun <T> askingItself(run: () -> T): T {
    val before = asksItself
    asksItself = true
    try {
      return run()
    } finally {
      asksItself = before
    }
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) = askingItself { super.onInitializeAccessibilityNodeInfo(info) }

  override fun onInitializeAccessibilityEvent(event: AccessibilityEvent) = askingItself { super.onInitializeAccessibilityEvent(event) }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean =
    askingItself { super.performAccessibilityAction(action, arguments) }

  // Where a row wants to show a place inside it, whose scale Android passes over. Null outside the row: an input with right to left text
  // asks for one a million px aside until its text is laid out, then for the right one.
  fun placeInRow(row: View, place: Rect): Rect? = when {
    !horizontal -> place
    place.right < 0 || place.left > row.width -> null
    // The whole row, with its gap.
    place.left <= 0 && place.right >= row.width -> place
    mirrored -> Rect(row.width - place.right, place.top, row.width - place.left, place.bottom)
    else -> place
  }

  // Left and right are the screen's: first inside the row, then to the next row, then out of the list.
  override fun focusSearch(focused: View?, direction: Int): View? {
    if (!mirrored || focused == null || (direction != FOCUS_LEFT && direction != FOCUS_RIGHT)) return super.focusSearch(focused, direction)
    if ((if (direction == FOCUS_LEFT) focused.nextFocusLeftId else focused.nextFocusRightId) != View.NO_ID) return super.focusSearch(focused, direction)
    val row = findContainingItemView(focused) ?: return super.focusSearch(focused, direction)
    (row as? ViewGroup)?.let { FocusFinder.getInstance().findNextFocus(it, focused, direction) }?.let { return it }
    val next = super.focusSearch(row, if (direction == FOCUS_LEFT) FOCUS_RIGHT else FOCUS_LEFT)
    val nextRow = next?.let(::findContainingItemView)
    return when {
      next === row -> focused
      nextRow == null -> leave(direction)
      nextRow === next -> next
      else -> enter(nextRow, focused, direction) ?: next
    }
  }

  // The rows are at mirrored places for the views around the list, so none of them is offered as the way out.
  private fun leave(direction: Int): View? {
    leaving = true
    return parent?.focusSearch(this, direction).also { leaving = false }
  }

  private var leaving = false

  override fun addFocusables(views: ArrayList<View>, direction: Int, focusableMode: Int) {
    if (!leaving) super.addFocusables(views, direction, focusableMode)
  }

  // The place in a row next to the side the focus comes from, null when the row takes the focus itself.
  private fun enter(row: View, focused: View, direction: Int): View? {
    if (row !is ViewGroup) return null
    val from = Rect()
    focused.getDrawingRect(from)
    offsetDescendantRectToMyCoords(focused, from)
    val side = if (direction == FOCUS_LEFT) row.width else 0
    from.set(side, from.top - row.top, side, from.bottom - row.top)
    return FocusFinder.getInstance().findNextFocusFromRect(row, from, direction)
  }

  // A wheel's sideways turn is the screen's too, and no scale of the view changes it.
  override fun onGenericMotionEvent(event: MotionEvent): Boolean {
    val sideways = if (mirrored && event.actionMasked == MotionEvent.ACTION_SCROLL) event.getAxisValue(MotionEvent.AXIS_HSCROLL) else 0f
    if (sideways == 0f) return super.onGenericMotionEvent(event)
    val coords = MotionEvent.PointerCoords().also { event.getPointerCoords(0, it) }
    coords.setAxisValue(MotionEvent.AXIS_HSCROLL, -sideways)
    val pointer = MotionEvent.PointerProperties().also { event.getPointerProperties(0, it) }
    val turned = MotionEvent.obtain(
      event.downTime, event.eventTime, event.action, 1, arrayOf(pointer), arrayOf(coords), event.metaState, event.buttonState,
      event.xPrecision, event.yPrecision, event.deviceId, event.edgeFlags, event.source, event.flags,
    )
    return super.onGenericMotionEvent(turned).also { turned.recycle() }
  }

  override fun getTopFadingEdgeStrength(): Float = if (horizontal) 0f else fades.share(atStart = !reversed)
  override fun getBottomFadingEdgeStrength(): Float = if (horizontal) 0f else fades.share(atStart = reversed)
  override fun getLeftFadingEdgeStrength(): Float = if (horizontal) fades.share(atStart = !reversed) else 0f
  override fun getRightFadingEdgeStrength(): Float = if (horizontal) fades.share(atStart = reversed) else 0f

  // The rows show in the padding too, so the edges fade from the view's own, as ListView's do.
  override fun isPaddingOffsetRequired(): Boolean = fades.lengthPx > 0
  override fun getLeftPaddingOffset(): Int = -paddingLeft
  override fun getTopPaddingOffset(): Int = -paddingTop
  override fun getRightPaddingOffset(): Int = paddingRight
  override fun getBottomPaddingOffset(): Int = paddingBottom

  // The share of the bottom padding that is room for the keyboard, where the content has ended.
  var keyboardRoomPx = 0

  // The content box fills the view, so nothing is left past its end.
  var contentGrows = false
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  // Whether an input that takes the focus scrolls into view.
  var scrollsChildToFocus = true

  override fun requestChildRectangleOnScreen(child: View, rect: Rect, immediate: Boolean): Boolean =
    scrollsChildToFocus && super.requestChildRectangleOnScreen(child, rect, immediate)

  override fun draw(c: Canvas) {
    // An edge fades only along the scroll axis, since Android shortens the fade of a view that is small on either one.
    isVerticalFadingEdgeEnabled = fades.lengthPx > 0 && !horizontal
    isHorizontalFadingEdgeEnabled = fades.lengthPx > 0 && horizontal
    // Before the fades, which leave it solid.
    if (Color.alpha(endFillColor) != 0 && !contentGrows) {
      ContentBackground.pastEnd(contentSpan(), if (horizontal) width else height, reversed)?.let { (from, to) ->
        drawAlong(c, from, to, endFillPaint)
      }
    }
    super.draw(c)
    // Rows that move on their own do not draw the list again.
    val follows = Color.alpha(endFillColor) != 0 || Color.alpha(contentBackground) != 0
    if (follows && itemAnimator?.isRunning == true) postInvalidateOnAnimation()
  }

  // Under the decorations, so a separator line draws over it.
  override fun onDraw(c: Canvas) {
    if (Color.alpha(contentBackground) != 0) contentSpan()?.let { (from, to) -> drawAlong(c, from, to, backgroundPaint) }
    super.onDraw(c)
  }

  private fun drawAlong(c: Canvas, from: Int, to: Int, paint: Paint) {
    if (horizontal) c.drawRect(from.toFloat(), 0f, to.toFloat(), height.toFloat(), paint)
    else c.drawRect(0f, from.toFloat(), width.toFloat(), to.toFloat(), paint)
  }

  // Where the rows and their padding are along the scroll axis, null without any.
  private fun contentSpan(): IntArray? {
    val lm = layoutManager
    if (lm !is ListManager) return null
    val count = adapter?.itemCount ?: 0
    if (childCount == 0 || count == 0) return null
    val firstPosition = if (lm.reversed) count - 1 else 0
    val lastPosition = if (lm.reversed) 0 else count - 1
    var firstStart = Int.MAX_VALUE
    var lastEnd = Int.MIN_VALUE
    var hasFirst = false
    var hasLast = false
    for (i in 0 until childCount) {
      val child = getChildAt(i)
      val shift = if (horizontal) child.translationX else child.translationY
      val start = (if (horizontal) lm.getDecoratedLeft(child) else lm.getDecoratedTop(child)) + shift.toInt()
      val end = (if (horizontal) lm.getDecoratedRight(child) else lm.getDecoratedBottom(child)) + shift.toInt()
      firstStart = minOf(firstStart, start)
      lastEnd = maxOf(lastEnd, end)
      val position = getChildAdapterPosition(child)
      if (position == firstPosition) hasFirst = true
      if (position == lastPosition) hasLast = true
    }
    return ContentBackground.span(
      firstStart, lastEnd, hasFirst, hasLast,
      if (horizontal) paddingLeft else paddingTop, if (horizontal) paddingRight else paddingBottom - keyboardRoomPx,
      if (horizontal) width else height,
    )
  }

  // While gesture handler hands the list its touches. It then sends a cancel to every view under the finger but the one it is
  // attached to, which must not end the drag it feeds.
  var fedFromOutside = false
  private var dispatching = false
  private val sweptFromOutside get() = fedFromOutside && !dispatching

  override fun stopNestedScroll() {
    if (!sweptFromOutside) super.stopNestedScroll()
  }

  // The keyboard policy sees every gesture here, including the ones a row consumes.
  override fun dispatchTouchEvent(e: MotionEvent): Boolean {
    if (e.actionMasked == MotionEvent.ACTION_DOWN) {
      keyboardGesture.down(keyboardDecision(pressableHitAt(e.x, e.y), textInputAt(e.x, e.y)))
    }
    dispatching = true
    val handled = super.dispatchTouchEvent(e)
    dispatching = false
    when (nativeGesture.onEvent(e.actionMasked, scrollState == SCROLL_STATE_DRAGGING, keyboardGesture.swallowing)) {
      GestureSignal.STARTED -> NativeGestureUtil.notifyNativeGestureStarted(this, e)
      GestureSignal.ENDED -> NativeGestureUtil.notifyNativeGestureEnded(this, e)
      GestureSignal.NONE -> Unit
    }
    if (e.actionMasked == MotionEvent.ACTION_UP && keyboardGesture.release()) dismissKeyboard()
    return handled
  }

  // A swallowed gesture never reaches a row but still scrolls the list; a disabled list leaves taps to its rows and takes no drag.
  override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
    if (!scrollEnabled) return keyboardGesture.swallowing
    return askingItself { super.onInterceptTouchEvent(e) } || keyboardGesture.swallowing
  }

  override fun onTouchEvent(e: MotionEvent): Boolean {
    if (sweptFromOutside && e.actionMasked == MotionEvent.ACTION_CANCEL) return true
    if (!scrollEnabled) return keyboardGesture.swallowing
    return askingItself { super.onTouchEvent(e) } || keyboardGesture.swallowing
  }

  override fun onScrollStateChanged(state: Int) {
    super.onScrollStateChanged(state)
    if (state == SCROLL_STATE_DRAGGING) keyboardGesture.scrolled()
  }

  // Decides where a fling ends in place of its momentum. False leaves it to RecyclerView.
  var onSnap: ((velocityX: Int, velocityY: Int) -> Boolean)? = null

  // Asked first, since RecyclerView flings out of a stretched edge without asking its fling listener.
  override fun fling(velocityX: Int, velocityY: Int): Boolean {
    if (onSnap?.invoke(velocityX, velocityY) == true) {
      dispatchNestedFling(velocityX.toFloat(), velocityY.toFloat(), true)
      return true
    }
    return super.fling((velocityX * flingFactor).toInt(), (velocityY * flingFactor).toInt())
  }

  // Fabric lays out a detached list (an inactive tab on rotation); RecyclerView records those item animations but runs them
  // only while attached, and the rows it was animating out stay drawn in place, so they end here.
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    itemAnimator?.endAnimations()
  }

  fun keyboardDecision(pressableHit: Boolean, textInputHit: Boolean): TapDecision =
    KeyboardTapPolicy.decide(keyboardShouldPersistTaps, KeyboardState.dismissible(focusedInput() != null, imeVisible()), pressableHit, textInputHit)

  fun dismissKeyboard() {
    val input = focusedInput() ?: return
    input.clearFocus()
    (context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.hideSoftInputFromWindow(input.windowToken, 0)
  }

  private fun focusedInput(): View? = (context as? ReactContext)?.currentActivity?.currentFocus as? EditText

  private fun imeVisible(): Boolean? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) rootWindowInsets?.isVisible(WindowInsets.Type.ime()) else null

  // A worklet row holds inputs in its React parts only.
  private fun textInputAt(x: Float, y: Float): Boolean {
    val child = findChildViewUnder(x, y) as? ViewGroup ?: return false
    if (child !is FlumeSlotHolder && (child as? FlumeCellView)?.hasParts != true) return false
    return TextInputHit.at(child, inRow(child, x), y - child.top - child.translationY)
  }

  private fun inRow(row: View, x: Float): Float {
    val from = x - row.left - row.translationX
    return if (mirrored) row.width - from else from
  }

  // A React row decides for itself: its slot view takes a tap no child claims and closes the keyboard (FlumeSlot).
  private fun pressableHitAt(x: Float, y: Float): Boolean {
    val child = findChildViewUnder(x, y) ?: return false
    if (child is FlumeSlotHolder) return true
    val cell = child as? FlumeCellView ?: return false
    return cell.isClickable || cell.hasPressableAt(inRow(cell, x).toInt(), (y - cell.top - cell.translationY).toInt())
  }
}

// Along the scroll axis: the padding past the first and last laid-out rows, the view's edge where those rows are off screen.
object ContentBackground {
  fun span(firstStart: Int, lastEnd: Int, hasFirst: Boolean, hasLast: Boolean, paddingStart: Int, paddingEnd: Int, viewLength: Int): IntArray =
    intArrayOf(if (hasFirst) firstStart - paddingStart else 0, if (hasLast) lastEnd + paddingEnd else viewLength)

  // The space past the content's end, before it in a reversed list. All of the view without rows, null when they fill it.
  fun pastEnd(span: IntArray?, viewLength: Int, reversed: Boolean): IntArray? = when {
    span == null -> intArrayOf(0, viewLength)
    reversed -> if (span[0] > 0) intArrayOf(0, span[0]) else null
    else -> if (span[1] < viewLength) intArrayOf(span[1], viewLength) else null
  }
}

// ScrollView's fadingEdgeLength: the longer edge gives the length, and the other one fades by its share of it.
data class FadingEdges(val startPx: Int, val endPx: Int) {
  val lengthPx: Int get() = maxOf(startPx, endPx)

  fun share(atStart: Boolean): Float = if (lengthPx == 0) 0f else (if (atStart) startPx else endPx).toFloat() / lengthPx
}
