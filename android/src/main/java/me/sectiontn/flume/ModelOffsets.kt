package me.sectiontn.flume

import kotlin.math.abs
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

  // The share of the padding at the bottom that is room for the keyboard.
  val keyboardRoomPx: Int get() = 0

  // The rows run from the end edge, so the content starts there.
  val reversed: Boolean

  // The last item, -1 where the rows are not one after the other.
  val lastPosition: Int

  fun samples(): List<ChildSample>
}

// A row in view and how far its start edge is from the edge the content starts at, negative once it is cut.
data class RowInView(val position: Int, val startPx: Int)

// Where the list is, from where its content starts. The views are whole px and the model is not, so the two disagree by some px over
// the rows in view. Exact is where the model has the first row, for whatever is compared with the model's rows. Reported meets the
// end where the last view ends. Left is what the screen can still scroll, null far from the end.
data class OffsetReading(val exactPx: Double, val reportedPx: Double, val leftPx: Int?)

// Reads the offset from where the model puts the first row in view, in place of RecyclerView's average-length estimate.
class OffsetReader(private val model: OffsetModel, private val frame: OffsetFrame) : OffsetSource {
  private var lastOffsetPx = 0

  override val active: Boolean get() = frame.attached

  override fun rangePx(): Int = lastPx().roundToInt() + extentPx()

  override fun extentPx(): Int = frame.viewportPx - frame.paddingStartPx - frame.paddingEndPx

  // The last offset stands, inside the current range, while no child has a position, as during a change that removes every laid-out row.
  override fun offsetPx(): Int {
    val offset = reportedPx(read())
    return if (frame.reversed) max(0, lastPx().roundToInt()) - offset else offset
  }

  // From where the content starts, in whole px inside the range.
  fun reportedPx(read: OffsetReading?): Int {
    if (read != null) lastOffsetPx = read.reportedPx.roundToInt()
    lastOffsetPx = lastOffsetPx.coerceIn(0, max(0, lastPx().roundToInt()))
    return lastOffsetPx
  }

  // The offset at the end. For content about as long as the viewport the views tell, as rows can fit in the model and not on screen, or
  // the other way round.
  private fun lastPx(): Double {
    val lastPx = model.contentLengthPx(frame.viewportPx) - frame.viewportPx
    val count = frame.lastPosition + 1
    if (count == 0 || abs(lastPx) > PX_PER_ROW * count) return lastPx
    return (frame.paddingStartPx + model.screenPx(0, count) + frame.paddingEndPx - frame.viewportPx).toDouble()
  }

  fun read(samples: List<ChildSample> = frame.samples()): OffsetReading? {
    val first = firstInView(samples) ?: return null
    val lastPx = lastPx()
    val exact = model.contentStartPx(first.position, frame.viewportPx) - first.startPx
    if (frame.lastPosition < 0 || lastPx - exact > extentPx() / 2) return OffsetReading(exact, exact, null)
    val left = max(0, leftToEndPx(first))
    // None of the difference at the start, all of it at the end, and never a jump between.
    val share = minOf(1 - 4.0 * left / max(1, extentPx()), if (exact > 0) exact / (exact + left) else 0.0).coerceIn(0.0, 1.0)
    return OffsetReading(exact, exact + (lastPx - left - exact) * share, left)
  }

  // The offset by the row on the line an alignment counts from, 0 for the start edge, 0.5 for the center and 1 for the end.
  fun exactPx(align: Double): Double? {
    val linePx = align * frame.viewportPx
    val rows = frame.samples().filter { !it.leaving && it.position >= 0 }
    val row = rows.minByOrNull { abs(startOf(it) + align * it.extentPx - linePx) } ?: return null
    return model.contentStartPx(row.position, frame.viewportPx) - startOf(row) - align * model.viewErrorPx(row.position)
  }

  // One laid out before the viewport stands in while none is in view.
  // Every scroll step asks, so it walks the rows once and builds nothing.
  fun firstInView(samples: List<ChildSample> = frame.samples()): RowInView? {
    var first: ChildSample? = null
    var firstPx = 0
    var inView = false
    for (sample in samples) {
      if (sample.leaving || sample.position < 0) continue
      val startPx = startOf(sample)
      val shows = startPx + sample.extentPx > 0
      if (first == null || (shows && !inView) || (shows == inView && (if (shows) startPx < firstPx else startPx > firstPx))) {
        first = sample
        firstPx = startPx
        inView = shows
      }
    }
    return first?.let { RowInView(it.position, firstPx) }
  }

  // How far the screen can still scroll, counted over the views.
  fun leftToEndPx(first: RowInView): Int = if (endsInside()) {
    (lastPx() - model.contentStartPx(first.position, frame.viewportPx) + first.startPx).roundToInt()
  } else {
    first.startPx + model.screenPx(first.position, frame.lastPosition + 1) + (if (frame.reversed) frame.paddingStartPx else frame.paddingEndPx) -
      frame.viewportPx
  }

  // Content shorter than the list scrolls by the room for the keyboard alone, and its last row never reaches the edge.
  private fun endsInside(): Boolean {
    val contentPx = frame.paddingStartPx + model.screenPx(0, frame.lastPosition + 1) + frame.paddingEndPx - frame.keyboardRoomPx
    return frame.keyboardRoomPx > 0 && contentPx < frame.viewportPx
  }

  // What a px on screen is in the model, over the rows laid out now.
  fun modelPerScreenPx(): Double {
    var first: ChildSample? = null
    var last: ChildSample? = null
    for (sample in frame.samples()) {
      if (sample.leaving || sample.position < 0) continue
      if (first == null || startOf(sample) < startOf(first)) first = sample
      if (last == null || startOf(sample) > startOf(last)) last = sample
    }
    if (first == null || last == null) return 1.0
    val screenPx = model.screenPx(first.position, last.position)
    if (screenPx <= 0) return 1.0
    val modelPx = model.contentStartPx(last.position, frame.viewportPx) - model.contentStartPx(first.position, frame.viewportPx)
    return (modelPx / screenPx).coerceIn(0.9, 1.1)
  }

  private fun startOf(sample: ChildSample): Int =
    if (frame.reversed) frame.viewportPx - sample.startPx - sample.extentPx else sample.startPx

  private companion object {
    // Half a pixel for the row, its line and its gap.
    const val PX_PER_ROW = 1.5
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
