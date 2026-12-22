package me.sectiontn.flume

import androidx.recyclerview.widget.DefaultItemAnimator
import androidx.recyclerview.widget.RecyclerView

// RecyclerView's animator, held still for the layout that rebinds every row at a new shape or size.
class FlumeItemAnimator : DefaultItemAnimator() {
  // Set before such a rebind and cleared once its layout completes, so its rows land in place instead of fading in.
  var still = false

  // Set for a layout that keeps the visual end in view: rows already shown land in place, and only new ones fade in.
  var holdsMoves = false

  override fun animateAppearance(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo?, post: ItemHolderInfo): Boolean =
    if (still || (holdsMoves && pre != null)) settle(holder) else super.animateAppearance(holder, pre, post)

  override fun animateDisappearance(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo, post: ItemHolderInfo?): Boolean =
    if (still || holdsMoves) settle(holder) else super.animateDisappearance(holder, pre, post)

  override fun animatePersistence(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo, post: ItemHolderInfo): Boolean =
    if (still || holdsMoves) settle(holder) else super.animatePersistence(holder, pre, post)

  override fun animateChange(
    oldHolder: RecyclerView.ViewHolder,
    newHolder: RecyclerView.ViewHolder,
    pre: ItemHolderInfo,
    post: ItemHolderInfo,
  ): Boolean {
    if (!still && !holdsMoves) return super.animateChange(oldHolder, newHolder, pre, post)
    if (newHolder !== oldHolder) dispatchAnimationFinished(newHolder)
    return settle(oldHolder)
  }

  private fun settle(holder: RecyclerView.ViewHolder): Boolean {
    dispatchAnimationFinished(holder)
    return false
  }
}
