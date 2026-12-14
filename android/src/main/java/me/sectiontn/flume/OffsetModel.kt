package me.sectiontn.flume

// The list's geometry in px for the offset model. Padding runs along the axis, at the visual top or left first.
data class OffsetModelConfig(
  val horizontal: Boolean = false,
  val inverted: Boolean = false,
  val lanes: Int = 1,
  val paddingStartPx: Int = 0,
  val paddingEndPx: Int = 0,
  val paddingCrossStartPx: Int = 0,
  val paddingCrossEndPx: Int = 0,
  val estimatedPx: Float = -1f,
  val floorPx: Float = 0f,
  val separatorPx: Int = 0,
  val mainGapPx: Int = 0,
  val gridRowGapPx: Int = 0,
  val crossGapPx: Int = 0,
  val laneInsetStartPx: Int = 0,
  val laneInsetEndPx: Int = 0,
  val stackFromEnd: Boolean = false,
  val justify: ContentJustify = ContentJustify.Start,
  val growFooter: Boolean = false,
  val contentGrows: Boolean = false,
) {
  // Padding start, end, cross start, cross end, estimate, floor, separator, main gap, grid row gap, column gap, lane insets.
  fun floats(): FloatArray = floatArrayOf(
    paddingStartPx.toFloat(), paddingEndPx.toFloat(), paddingCrossStartPx.toFloat(), paddingCrossEndPx.toFloat(),
    estimatedPx, floorPx, separatorPx.toFloat(), mainGapPx.toFloat(), gridRowGapPx.toFloat(),
    crossGapPx.toFloat(), laneInsetStartPx.toFloat(), laneInsetEndPx.toFloat(),
  )

  // Horizontal, inverted, lanes, stack from end, justify as 0 start, 1 center or 2 end, growing footer, growing content.
  fun ints(): IntArray = intArrayOf(
    if (horizontal) 1 else 0, if (inverted) 1 else 0, lanes, if (stackFromEnd) 1 else 0, justify.ordinal, if (growFooter) 1 else 0,
    if (contentGrows) 1 else 0,
  )

  companion object {
    // Unmeasured rows add up, so an estimate keeps its fraction of a pixel. Negative means none.
    fun estimatePx(dp: Double, density: Float): Float = if (dp < 0) -1f else (dp * density).toFloat()
  }
}

// The first item of the row that holds a content-start offset, and how far past that row's start the offset is.
data class OffsetLanding(val position: Int, val remainderPx: Double)

// The C++ list model that mirrors what RecyclerView lays out, in px, one per FlumeView.
interface OffsetModel {
  fun configure(config: OffsetModelConfig, fullSpanPositions: IntArray)

  fun reset(storeId: Int, rows: ListRows)

  fun apply(
    storeId: Int,
    rows: ListRows,
    reset: Boolean,
    removed: IntArray,
    inserted: IntArray,
    moved: IntArray,
    changed: IntArray,
    fullSpanPositions: IntArray,
  )

  // The header, footer and empty row changed with the same data: each comes or goes as one row.
  fun components(storeId: Int, rows: ListRows, fullSpanPositions: IntArray)

  // Position and length pairs, count pairs long. Rows up to the last laid out one keep their estimates. Returns how many lengths changed.
  fun push(pairs: IntArray, count: Int, laidOut: Int): Int

  fun invalidateLengths()

  // The position's start along the axis in the model's visual frame.
  fun startPx(position: Int, viewportPx: Int): Double

  // The item's own length, measured or the estimate the model made it with.
  fun itemLengthPx(position: Int): Int

  fun contentLengthPx(viewportPx: Int): Double
  fun contentBoxPx(viewportPx: Int): Double

  // No row in the content's first length is an estimate.
  fun measuredWithin(lengthPx: Int): Boolean

  // An offset counted from the content start in content order.
  fun landing(contentOffsetPx: Double, viewportPx: Int): OffsetLanding

  fun drop()
}

class NativeOffsetModel : OffsetModel {
  private var handle = FlumeJni.modelCreate()

  override fun configure(config: OffsetModelConfig, fullSpanPositions: IntArray) {
    if (handle != 0L) FlumeJni.modelConfigure(handle, config.floats(), config.ints(), fullSpanPositions)
  }

  override fun reset(storeId: Int, rows: ListRows) {
    if (handle != 0L) FlumeJni.modelReset(handle, storeId, rows.header, rows.dataCount, rows.emptyComponent, rows.footer)
  }

  override fun apply(
    storeId: Int,
    rows: ListRows,
    reset: Boolean,
    removed: IntArray,
    inserted: IntArray,
    moved: IntArray,
    changed: IntArray,
    fullSpanPositions: IntArray,
  ) {
    if (handle == 0L) return
    FlumeJni.modelApply(
      handle, storeId, rows.header, rows.dataCount, rows.emptyComponent, rows.footer, reset, removed, inserted, moved, changed,
      fullSpanPositions,
    )
  }

  override fun components(storeId: Int, rows: ListRows, fullSpanPositions: IntArray) {
    if (handle == 0L) return
    FlumeJni.modelComponents(handle, storeId, rows.header, rows.dataCount, rows.emptyComponent, rows.footer, fullSpanPositions)
  }

  override fun push(pairs: IntArray, count: Int, laidOut: Int): Int =
    if (handle == 0L) 0 else FlumeJni.modelPush(handle, pairs, count, laidOut)

  override fun invalidateLengths() {
    if (handle != 0L) FlumeJni.modelInvalidate(handle)
  }

  override fun startPx(position: Int, viewportPx: Int): Double =
    if (handle == 0L) 0.0 else FlumeJni.modelStart(handle, position, viewportPx)

  override fun itemLengthPx(position: Int): Int = if (handle == 0L) 0 else FlumeJni.modelItemLength(handle, position)

  override fun contentLengthPx(viewportPx: Int): Double = if (handle == 0L) 0.0 else FlumeJni.modelContentLength(handle, viewportPx)
  override fun contentBoxPx(viewportPx: Int): Double = if (handle == 0L) 0.0 else FlumeJni.modelContentBox(handle, viewportPx)

  override fun measuredWithin(lengthPx: Int): Boolean = handle != 0L && FlumeJni.modelMeasuredWithin(handle, lengthPx)

  override fun landing(contentOffsetPx: Double, viewportPx: Int): OffsetLanding {
    if (handle == 0L) return OffsetLanding(0, 0.0)
    val out = FlumeJni.modelLanding(handle, contentOffsetPx, viewportPx)
    return OffsetLanding(out[0].toInt(), out[1])
  }

  override fun drop() {
    if (handle == 0L) return
    FlumeJni.modelDrop(handle)
    handle = 0L
  }
}
