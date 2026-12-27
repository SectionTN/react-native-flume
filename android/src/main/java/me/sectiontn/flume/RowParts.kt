package me.sectiontn.flume

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.facebook.react.uimanager.TouchTargetHelper

// The React parts of one list's worklet rows. Each has a slot of the pool, as a React row does.
class RowParts(private val slots: FlumeSlots, private val nextOwner: () -> Int) {
  fun create(context: Context): FlumePartBox = FlumePartBox(context, slots).also { it.holder.owner = nextOwner() }

  // Gives the box the part of a row, for the place it has there. A pinned copy of a row has its own.
  fun show(box: FlumePartBox, key: String, index: Int, widthDp: Float, heightDp: Float, pinned: Boolean) {
    slots.bindPart(box.holder, SlotGroup(PART_GROUP, pinned), SlotKinds.PART + box.part, key, index, widthDp, heightDp)
  }

  fun release(box: FlumePartBox) {
    if (box.holder.slot != 0) slots.recycle(box.holder)
  }

  fun drop(box: FlumePartBox) {
    if (box.holder.slot != 0) slots.drop(box.holder)
  }

  private companion object {
    // No row has this view type, so rows and parts never trade slots.
    const val PART_GROUP = -2
  }
}

// The place of a React part. The children the row gives it stand in until React has rendered the part.
class FlumePartBox(context: Context, slots: FlumeSlots) : FlumeGroup(context) {
  // The number cellPart gave the component.
  var part = 0
  val holder = FlumeSlotHolder(context, slots.parking)
  private val built = true  // false while ViewGroup's constructor runs

  init {
    clipChildren = false
    addView(holder)
    holder.onShown = { shown -> for (i in 0 until childCount - 1) getChildAt(i).visibility = if (shown) INVISIBLE else VISIBLE }
  }

  // What the part draws past its place shows, whatever boxes the row put it in.
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    var group = parent as? ViewGroup
    while (group is FlumeGroup) {
      group.clipChildren = false
      group = group.parent as? ViewGroup
    }
  }

  // Whether a point in the box is on what React drew.
  fun touchesPart(x: Float, y: Float): Boolean {
    val slot = holder.view?.takeIf { holder.ready } ?: return false
    val target = TouchTargetHelper.findTargetTagForTouch(x, y, holder)
    return target > 0 && target != slot.id
  }

  // React Native's texts and images leave a touch to the views around, where it would press the row too.
  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean =
    event.actionMasked != MotionEvent.ACTION_DOWN || touchesPart(event.x, event.y) || super.onTouchEvent(event)

  // The part stays over what stands in for it.
  fun addStandIn(child: View, index: Int) {
    child.visibility = holder.visibility.let { if (it == VISIBLE) INVISIBLE else VISIBLE }
    addView(child, index.coerceAtMost(childCount - 1))
  }

  // The place keeps its size, so what changes inside needs no layout pass of the list.
  override fun requestLayout() {
    if (!built || width == 0 || height == 0) super.requestLayout() else placeHolder()
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = placeHolder()

  private fun placeHolder() {
    holder.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    holder.layout(0, 0, width, height)
  }
}
