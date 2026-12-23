package me.sectiontn.flume

import android.view.animation.Interpolator
import com.facebook.proguard.annotations.DoNotStrip
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sign

// The scroll to a snap point: a cubic that leaves at the finger's speed and comes to rest on the point.
// Turning it onto a new distance keeps the same interpolator, without which RecyclerView ends the scroll.
class SnapGlide : Interpolator {
  private var distancePx = 0
  private var durationMs = 1
  private var startMs = 0L
  // The curve's first slope. Above 3 it would pass the point and come back.
  private var slope = 0f

  fun aim(distancePx: Int, velocityPxPerMs: Float, durationMs: Int, nowMs: Long) {
    this.distancePx = distancePx
    this.durationMs = max(1, durationMs)
    startMs = nowMs
    slope = if (distancePx == 0) 0f else (velocityPxPerMs * this.durationMs / distancePx).coerceIn(0f, SnapTiming.MAX_SLOPE)
  }

  override fun getInterpolation(input: Float): Float {
    val t = input.coerceIn(0f, 1f)
    return slope * t * (1 - t) * (1 - t) + t * t * (3 - 2 * t)
  }

  fun remainingPx(nowMs: Long): Int = distancePx - (getInterpolation(progress(nowMs)) * distancePx).roundToInt()

  fun remainingMs(nowMs: Long): Int = (durationMs - (nowMs - startMs)).coerceIn(0L, durationMs.toLong()).toInt()

  fun velocityPxPerMs(nowMs: Long): Float {
    val t = progress(nowMs)
    return (slope * (1 - t) * (1 - 3 * t) + 6 * t * (1 - t)) * distancePx / durationMs
  }

  private fun progress(nowMs: Long): Float = ((nowMs - startMs).toFloat() / durationMs).coerceIn(0f, 1f)
}

object SnapTiming {
  const val MAX_SLOPE = 3f
  // ScrollView's animated scroll, and what RecyclerView's PagerSnapHelper gives a page.
  private const val STILL_MS = 250
  private const val PAGE_MS = 300

  fun durationMs(distancePx: Int, velocityPxPerMs: Float, flingMs: Int, oneStep: Boolean): Int {
    if (velocityPxPerMs == 0f || sign(velocityPxPerMs) != sign(distancePx.toFloat())) return STILL_MS
    val fastestMs = (MAX_SLOPE * abs(distancePx) / abs(velocityPxPerMs)).toInt()
    return min(if (oneStep) PAGE_MS else max(STILL_MS, flingMs), fastestMs).coerceAtLeast(1)
  }
}

// In the order of the core's SnapAlign.
enum class SnapAlign { Start, Center, End }

// The paging and snap props as JS sends them: dp and data indices.
data class SnapProps(
  val paging: Boolean = false,
  val intervalDp: Double = 0.0,
  val offsetsDp: List<Double> = emptyList(),
  val indices: List<Int> = emptyList(),
  val align: SnapAlign? = null,
  val toStart: Boolean = true,
  val toEnd: Boolean = true,
  val oneInterval: Boolean = false,
) {
  // The first one set decides, in this order: offsets, indices, interval, paging.
  val active get() = paging || intervalDp > 0 || offsetsDp.isNotEmpty() || indices.isNotEmpty()

  fun config(density: Float, rows: ListRows): SnapConfig = SnapConfig(
    intervalDp * density,
    DoubleArray(offsetsDp.size) { offsetsDp[it] * density },
    indices.filter { it < rows.dataCount }.map(rows::position).toIntArray(),
    paging,
    align,
    toStart,
    toEnd,
    oneInterval,
  )

  companion object {
    fun alignOf(value: String?): SnapAlign? = when (value) {
      "start" -> SnapAlign.Start
      "center" -> SnapAlign.Center
      "end" -> SnapAlign.End
      else -> null
    }
  }
}

// The same in px and list positions, for one release.
class SnapConfig(
  val intervalPx: Double,
  val offsetsPx: DoubleArray,
  val positions: IntArray,
  private val paging: Boolean,
  val align: SnapAlign?,
  private val toStart: Boolean,
  private val toEnd: Boolean,
  private val oneInterval: Boolean,
) {
  // A swipe never goes past the next point.
  val oneStep get() = oneInterval || (intervalPx <= 0 && offsetsPx.isEmpty() && positions.isEmpty())

  // Paging, the alignment or -1, the content's start and end as points, one interval per swipe.
  fun flags(): IntArray = intArrayOf(
    if (paging) 1 else 0, align?.ordinal ?: -1, if (toStart) 1 else 0, if (toEnd) 1 else 0, if (oneInterval) 1 else 0,
  )
}

// Where a snap goes, in content order. The position is -1 for an offset that belongs to no row, else align says how it rests.
data class SnapTarget(val offsetPx: Double, val position: Int, val align: SnapAlign = SnapAlign.Start)

// The core's snap rule on the native model, see SnapTarget.h.
interface SnapModel {
  // Null leaves the release to its momentum.
  fun snap(
    config: SnapConfig,
    offsetPx: Double,
    landingPx: Double,
    velocity: Double,
    viewportPx: Int,
    measure: RowMeasure,
  ): SnapTarget?

  // From the offset to where the position rests, in content order.
  fun snapDistancePx(position: Int, align: SnapAlign, offsetPx: Double, viewportPx: Int): Double

  // The card the list rests on, null past the content's edges.
  fun snapPoint(config: SnapConfig, offsetPx: Double, viewportPx: Int): SnapPoint?

  // The offset that shows it again at the size, the rows and the props of now. Null once its row is gone.
  fun snapPointOffsetPx(point: SnapPoint, config: SnapConfig, offsetPx: Double, viewportPx: Int): Double?
}

// A card and where the list rests on it, as the core's SnapPoint.
data class SnapPoint(
  val position: Int,
  val align: SnapAlign = SnapAlign.Start,
  val padded: Boolean = false,
  val pastPx: Double = 0.0,
  val free: Boolean = false,
) {
  fun values(): DoubleArray =
    doubleArrayOf(position.toDouble(), align.ordinal.toDouble(), if (padded) 1.0 else 0.0, pastPx, if (free) 1.0 else 0.0)

  companion object {
    fun of(values: DoubleArray) =
      SnapPoint(values[0].toInt(), SnapAlign.entries[values[1].toInt()], values[2] != 0.0, values[3], values[4] != 0.0)
  }
}

// The card a list with snap props rests on. A new size, new lengths or other snap props move the list back to it.
class RestingCard(private val model: SnapModel) {
  private var point: SnapPoint? = null

  fun forget() {
    point = null
  }

  fun take(config: SnapConfig, offsetPx: Int, viewportPx: Int) {
    if (point == null) point = model.snapPoint(config, offsetPx.toDouble(), viewportPx)
  }

  // The scroll that takes the list back, in RecyclerView's direction. A list at rest can sit a pixel off its card.
  fun neededPx(config: SnapConfig, offsetPx: Int, viewportPx: Int, inverted: Boolean): Int {
    val target = point?.let { model.snapPointOffsetPx(it, config, offsetPx.toDouble(), viewportPx) } ?: return 0
    return ScrollTargets.neededPx(target, offsetPx, inverted).takeIf { abs(it) > 1 } ?: 0
  }
}

// A row's length before the list lays it out, negative while nobody can tell.
@DoNotStrip
fun interface RowMeasure {
  @DoNotStrip
  fun lengthPx(position: Int): Int
}

object SnapTargets {
  // The jump that rests the list where the snap would. The first and the last row rest with the content's padding in view.
  fun jump(target: SnapTarget, rows: ListRows): JumpTarget {
    val outer = (target.position == 0 && target.align == SnapAlign.Start) || (target.position == rows.itemCount - 1 && target.align == SnapAlign.End)
    val index = rows.dataIndex(target.position)
    return if (outer || index < 0) JumpTarget.Position(target.position) else JumpTarget.Index(index)
  }
}
