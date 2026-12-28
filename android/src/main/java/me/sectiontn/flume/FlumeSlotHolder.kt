package me.sectiontn.flume

import android.content.Context
import android.view.ViewGroup
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView

// Shows one slot's view once Fabric has measured it; until then it is invisible and, since touch targeting
// ignores visibility, out of touch targeting too.
class FlumeSlotHolder(context: Context, private val parking: ViewGroup) : ViewGroup(context), ReactPointerEventsView {
  var horizontal = false
  var estimatePx = 0
  var owner = 0
  var slot = 0
  var group: SlotGroup? = null
  // The holder above the list that shows this row's view. This one keeps the row's place, at the length of that view.
  var stand: FlumeSlotHolder? = null
  private var own: FlumeSlotView? = null
  val view: FlumeSlotView? get() = stand?.view ?: own
  var onReady: (() -> Unit)? = null
  var onShown: ((Boolean) -> Unit)? = null
  private var touch = PointerEvents.NONE
  private var shown = false
  private var measuredPx = 0
  // The length it was laid out at, null before it showed its view.
  private var laidPx: Int? = null

  override val pointerEvents: PointerEvents get() = touch

  val ready: Boolean get() = view?.measured == true
  // The row has another length than the list laid it out at, until the next layout pass.
  val resized: Boolean get() = ready && lengthPx() != laidPx
  val hadLength: Boolean get() = laidPx != null

  init {
    visibility = INVISIBLE
    // RecyclerView makes a row one element for a screen reader. In a FlatList the views in it are the elements.
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    // As React Native's views, which draw a shadow or a badge past their edges.
    clipChildren = false
  }

  // The incoming holder can bind before the outgoing one recycles, so a view goes back to the bay only from its holder.
  fun show(next: FlumeSlotView?) {
    val previous = own
    if (previous !== next) {
      laidPx = null
      if (previous != null && previous.parent === this) {
        removeView(previous)
        parking.addView(previous)
      }
      own = next
      if (next != null) {
        (next.parent as? ViewGroup)?.removeView(next)
        addView(next)
      }
    }
    refresh()
  }

  fun refresh() {
    val wasShown = shown
    shown = ready
    visibility = if (shown) VISIBLE else INVISIBLE
    touch = if (shown) PointerEvents.BOX_NONE else PointerEvents.NONE
    requestLayout()
    if (shown != wasShown) onShown?.invoke(shown)
    if (shown && !wasShown) onReady?.invoke()
  }

  // A ReactViewGroup throws on an UNSPECIFIED spec, so the view is measured at its own Fabric size.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    own?.takeIf { it.measured }?.let { it.measure(exactly(it.measuredWidth), exactly(it.measuredHeight)) }
    val main = lengthPx()
    measuredPx = main
    if (horizontal) {
      setMeasuredDimension(main, MeasureSpec.getSize(heightMeasureSpec))
    } else {
      setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), main)
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    own?.takeIf { it.measured }?.let { it.layout(0, 0, it.measuredWidth, it.measuredHeight) }
    laidPx = if (ready) measuredPx else null
  }

  private fun lengthPx() = view?.takeIf { it.measured }?.lengthPx(horizontal) ?: estimatePx

  private fun exactly(px: Int) = MeasureSpec.makeMeasureSpec(px, MeasureSpec.EXACTLY)
}
