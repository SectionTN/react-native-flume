package me.sectiontn.flume

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.View
import android.view.animation.LinearInterpolator
import androidx.recyclerview.widget.DefaultItemAnimator
import androidx.recyclerview.widget.RecyclerView

// RecyclerView's animator, held still for the layout that rebinds every row at a new shape or size. A row that changes its size
// grows or shrinks along with the rows after it, which RecyclerView moves.
class FlumeItemAnimator : DefaultItemAnimator() {
  // Set before such a rebind and cleared once its layout completes, so its rows land in place instead of fading in.
  var still = false

  // Set for a layout that keeps the visual end in view: rows already shown land in place, and only new ones fade in.
  var holdsMoves = false

  // The ids of the rows whose data changed, until the layout that shows them. When a row changes its kind, RecyclerView lets go of
  // the old holder before anything can be animated and takes the new one for a new row, which would fade in.
  val changed = HashSet<Long>()

  private val turnover = Turnover()

  // The ids of the rows laid out before the pass, on the screen or next to it.
  private val laid = HashSet<Long>()

  // The rows whose boxes wait for the moves to start, each with its ride, and the animations of those on their way.
  private val held = ArrayList<Pair<FlumeCellView, Int>>()
  private val running = HashSet<ValueAnimator>()
  private var removes = false
  private var keepsBoxes = false

  override fun recordPreLayoutInformation(
    state: RecyclerView.State,
    holder: RecyclerView.ViewHolder,
    changeFlags: Int,
    payloads: MutableList<Any>,
  ): ItemHolderInfo {
    if (changeFlags and FLAG_APPEARED_IN_PRE_LAYOUT == 0) laid.add(holder.itemId)
    // Every row, as the one next to a longer tile of a grid changes with it.
    if (!still && !holdsMoves) cellOf(holder)?.noteBoxes()
    return super.recordPreLayoutInformation(state, holder, changeFlags, payloads)
  }

  override fun animateAppearance(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo?, post: ItemHolderInfo): Boolean {
    val redrawn = pre == null && holder.itemId in changed
    note(holder, if (redrawn) post else pre, post)
    return if (still || (holdsMoves && pre != null) || redrawn) settle(holder) else super.animateAppearance(holder, pre, post)
  }

  override fun animateDisappearance(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo, post: ItemHolderInfo?): Boolean {
    note(holder, pre, null)
    return if (still || holdsMoves) settle(holder) else super.animateDisappearance(holder, pre, post)
  }

  override fun animatePersistence(holder: RecyclerView.ViewHolder, pre: ItemHolderInfo, post: ItemHolderInfo): Boolean {
    note(holder, pre, post)
    if (still || holdsMoves) {
      cellOf(holder)?.let { it.endBoxes(it.holdBoxes(false)) }
      dispatchAnimationFinished(holder)
      return false
    }
    val sets = setsOff(holder, !samePlace(pre, post))
    return keepingBoxes { super.animatePersistence(holder, pre, post) } || sets
  }

  override fun animateRemove(holder: RecyclerView.ViewHolder): Boolean {
    removes = true
    return super.animateRemove(holder)
  }

  override fun animateChange(
    oldHolder: RecyclerView.ViewHolder,
    newHolder: RecyclerView.ViewHolder,
    pre: ItemHolderInfo,
    post: ItemHolderInfo,
  ): Boolean {
    note(newHolder, pre, post)
    if (still || holdsMoves) {
      if (newHolder !== oldHolder) dispatchAnimationFinished(newHolder)
      return settle(oldHolder)
    }
    if (newHolder !== oldHolder) return super.animateChange(oldHolder, newHolder, pre, post)
    val sets = setsOff(newHolder, !samePlace(pre, post))
    // RecyclerView would start a row again that is on its way to the same place, and not the rows around it.
    if (samePlace(pre, post)) {
      dispatchAnimationFinished(newHolder)
      return sets
    }
    return keepingBoxes { super.animateChange(oldHolder, newHolder, pre, post) } || sets
  }

  // The boxes start with the moves, which wait for the rows that fade out.
  override fun runPendingAnimations() {
    super.runPendingAnimations()
    val cells = held.toList()
    val delay = if (removes) removeDuration else 0
    held.clear()
    removes = false
    if (cells.isEmpty()) return
    val animation = ValueAnimator.ofFloat(0f, 1f).setDuration(moveDuration)
    animation.startDelay = delay
    animation.interpolator = LinearInterpolator()
    animation.addUpdateListener { for ((cell, ride) in cells) cell.moveBoxes(ride, animation.animatedFraction) }
    animation.addListener(object : AnimatorListenerAdapter() {
      override fun onAnimationEnd(ended: Animator) {
        for ((cell, ride) in cells) cell.endBoxes(ride)
        running.remove(animation)
        if (!isRunning) dispatchAnimationsFinished()
      }
    })
    running.add(animation)
    animation.start()
  }

  override fun endAnimation(item: RecyclerView.ViewHolder) {
    if (!keepsBoxes) cellOf(item)?.endBoxes()
    super.endAnimation(item)
  }

  override fun endAnimations() {
    removes = false
    for ((cell) in held) cell.endBoxes()
    held.clear()
    for (animation in running.toList()) animation.end()
    super.endAnimations()
  }

  // New data takes the place of the old rows, which a reload does not animate.
  fun reloads() = turnover.reloaded()

  // At the end of a layout pass. Rows that replace all the ones on the screen are there at once.
  fun laidOut() {
    if (turnover.take()) endAnimations()
    still = false
    holdsMoves = false
    changed.clear()
    laid.clear()
  }

  override fun isRunning(): Boolean = super.isRunning() || held.isNotEmpty() || running.isNotEmpty()

  private fun note(holder: RecyclerView.ViewHolder, before: ItemHolderInfo?, after: ItemHolderInfo?) {
    val list = holder.itemView.parent as? View ?: return
    if (!ViewTypes.isData(holder.itemViewType)) return
    val shows = { at: ItemHolderInfo? -> at != null && at.right > 0 && at.left < list.width && at.bottom > 0 && at.top < list.height }
    // After a reload a row has no place to slide in from, also when it was laid out before.
    turnover.row(shows(before), shows(after), near = before != null && holder.itemId in laid)
  }

  private fun cellOf(holder: RecyclerView.ViewHolder) = holder.itemView as? FlumeCellView

  private fun samePlace(pre: ItemHolderInfo, post: ItemHolderInfo) = pre.left == post.left && pre.top == post.top

  private fun setsOff(holder: RecyclerView.ViewHolder, moved: Boolean): Boolean {
    val cell = cellOf(holder) ?: return false
    val ride = cell.holdBoxes(moved)
    if (ride != 0) held.add(cell to ride)
    return ride != 0
  }

  // RecyclerView ends what a row was doing before it moves it.
  private inline fun keepingBoxes(animate: () -> Boolean): Boolean {
    keepsBoxes = true
    return animate().also { keepsBoxes = false }
  }

  private fun settle(holder: RecyclerView.ViewHolder): Boolean {
    cellOf(holder)?.endBoxes()
    dispatchAnimationFinished(holder)
    return false
  }
}
