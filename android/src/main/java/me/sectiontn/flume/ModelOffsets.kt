package me.sectiontn.flume

import kotlin.math.max
import kotlin.math.roundToInt

// Scroll offset, range and extent in RecyclerView's frame: from the visual top, inside the padding.
interface OffsetSource {
  val active: Boolean

  fun offsetPx(): Int

  fun rangePx(): Int

  fun extentPx(): Int
}

// The list along its scroll axis and its laid-out children at the moment of a read.
interface OffsetFrame {
  val attached: Boolean
  val viewportPx: Int
  val paddingStartPx: Int
  val paddingEndPx: Int

  fun samples(): List<ChildSample>
}

// Reads the offset from where the model puts the topmost laid-out child, in place of RecyclerView's average-length estimate.
class OffsetReader(private val model: OffsetModel, private val frame: OffsetFrame) : OffsetSource {
  private var lastOffsetPx = 0

  override val active: Boolean get() = frame.attached

  override fun rangePx(): Int =
    model.contentLengthPx(frame.viewportPx).roundToInt() - frame.paddingStartPx - frame.paddingEndPx

  override fun extentPx(): Int = frame.viewportPx - frame.paddingStartPx - frame.paddingEndPx

  // The last offset stands, inside the current range, while no child has a position, as during a change that removes every laid-out row.
  override fun offsetPx(): Int {
    var top: ChildSample? = null
    for (sample in frame.samples()) {
      if (sample.leaving || sample.position < 0) continue
      if (top == null || sample.startPx < top.startPx) top = sample
    }
    val offset = if (top == null) lastOffsetPx else (model.startPx(top.position, frame.viewportPx) - top.startPx).roundToInt()
    lastOffsetPx = offset.coerceIn(0, max(0, rangePx() - extentPx()))
    return lastOffsetPx
  }
}

// A layout pass that moves the offset without a scroll, as when rows above the viewport measure, reports it as UIKit does.
class OffsetWatch {
  private var lastOffsetPx = 0

  fun scrolled(offsetPx: Int) {
    lastOffsetPx = offsetPx
  }

  fun laidOut(offsetPx: Int): Boolean {
    if (offsetPx == lastOffsetPx) return false
    lastOffsetPx = offsetPx
    return true
  }
}
