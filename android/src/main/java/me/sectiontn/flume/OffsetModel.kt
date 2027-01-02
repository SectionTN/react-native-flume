package me.sectiontn.flume

// The list's geometry in px for the offset model. Padding runs along the axis, at the visual top or left first.
data class OffsetModelConfig(
  val horizontal: Boolean = false,
  val inverted: Boolean = false,
  val lanes: Int = 1,
  val paddingStartPx: Int = 0,
  val paddingEndPx: Int = 0,
  // The share of it that is room for the keyboard.
  val keyboardRoomPx: Int = 0,
  val paddingCrossStartPx: Int = 0,
  val paddingCrossEndPx: Int = 0,
  val estimatedPx: Float = -1f,
  val floorPx: Float = 0f,
  // With their fraction of a pixel, which the views leave out.
  val separatorPx: Float = 0f,
  val mainGapPx: Float = 0f,
  val gridRowGapPx: Float = 0f,
  val crossGapPx: Int = 0,
  val laneInsetStartPx: Int = 0,
  val laneInsetEndPx: Int = 0,
  val stackFromEnd: Boolean = false,
  val justify: ContentJustify = ContentJustify.Start,
  val growFooter: Boolean = false,
  val contentGrows: Boolean = false,
  val masonry: Boolean = false,
  val masonryInTurn: Boolean = false,
  val rightToLeft: Boolean = false,
) {
  // Padding start, end, cross start, cross end, estimate, floor, separator, main gap, grid row gap, column gap, lane insets, room.
  fun floats(): FloatArray = floatArrayOf(
    paddingStartPx.toFloat(), paddingEndPx.toFloat(), paddingCrossStartPx.toFloat(), paddingCrossEndPx.toFloat(),
    estimatedPx, floorPx, separatorPx, mainGapPx, gridRowGapPx,
    crossGapPx.toFloat(), laneInsetStartPx.toFloat(), laneInsetEndPx.toFloat(), keyboardRoomPx.toFloat(),
  )

  // Horizontal, inverted, lanes, stack from end, justify as 0 start, 1 center or 2 end, growing footer, growing content, masonry,
  // its items in turn, right to left.
  fun ints(): IntArray = intArrayOf(
    if (horizontal) 1 else 0, if (inverted) 1 else 0, lanes, if (stackFromEnd) 1 else 0, justify.ordinal, if (growFooter) 1 else 0,
    if (contentGrows) 1 else 0, if (masonry) 1 else 0, if (masonryInTurn) 1 else 0, if (rightToLeft) 1 else 0,
  )

  companion object {
    // Unmeasured rows add up, so an estimate keeps its fraction of a pixel. Negative means none.
    fun estimatePx(dp: Double, density: Float): Float = if (dp < 0) -1f else (dp * density).toFloat()
  }
}

// What the list shows for JS: the offset in the model and as it is reported, what is left to scroll or -1, the viewport, and the first
// and last data row in view, -1 for none.
data class ShownWindow(
  val exactPx: Double,
  val offsetPx: Int,
  val leftPx: Int,
  val lengthPx: Int,
  val crossPx: Int,
  val density: Float,
  val first: Int,
  val last: Int,
)

// The first item of the row that holds a content-start offset, and how far past that row's start the offset is.
data class OffsetLanding(val position: Int, val remainderPx: Double)

// What can move the visual bottom while a list follows it, in the order of the core's FollowTrigger.
enum class FollowTrigger { Data, Append, ItemLayout, ComponentLayout, Viewport }

// The end follow's config. Thresholds are fractions of the viewport or px, negative means none.
data class FollowConfig(
  val enabled: Boolean = false,
  val thresholdViewports: Double = -1.0,
  val thresholdPx: Double = -1.0,
  val animateAppend: Boolean = false,
  val onData: Boolean = true,
  val appendOnly: Boolean = false,
  val onItemLayout: Boolean = true,
  val onComponentLayout: Boolean = true,
  val onViewport: Boolean = true,
) {
  // Viewports, px.
  fun thresholds(): DoubleArray = doubleArrayOf(thresholdViewports, thresholdPx)

  // Enabled, animated append, data, appends only, item layout, component layout, viewport.
  fun flags(): IntArray = intArrayOf(
    if (enabled) 1 else 0, if (animateAppend) 1 else 0, if (onData) 1 else 0, if (appendOnly) 1 else 0,
    if (onItemLayout) 1 else 0, if (onComponentLayout) 1 else 0, if (onViewport) 1 else 0,
  )

  companion object {
    // The model works in px, so a threshold in points crosses multiplied by the density.
    fun thresholdPx(points: Double, density: Float): Double = if (points < 0) -1.0 else points * density
  }
}

// The core's end follow on the same native model, see EndFollow.h. Distances and viewports in px.
interface EndFollowModel {
  fun configureFollow(config: FollowConfig)

  fun rested(distancePx: Double, viewportPx: Int)

  fun dragBegan()

  // The user's scroll settled, after any momentum.
  fun dragEnded(distancePx: Double, viewportPx: Int)

  // Under a dragging finger, a scroll to the end leaves the decision to the drag's release.
  fun commandStarted(toEnd: Boolean, underFinger: Boolean)

  fun commandEnded(distancePx: Double, viewportPx: Int)

  fun following(): Boolean

  fun follows(trigger: FollowTrigger): Boolean
}

// The C++ list model that mirrors what RecyclerView lays out, in px, one per FlumeView.
interface OffsetModel {
  fun configure(config: OffsetModelConfig, fullSpanPositions: IntArray)

  // The data rows with no separator after them, before the change of the data they belong to.
  fun setBreaks(breaks: IntArray) = Unit

  // The data rows that take more than one column, each index followed by its columns, before that change too.
  fun setWideRows(wide: IntArray) = Unit

  // JS asks for the places of the store's rows from here on, and for what the list shows of them.
  fun share(storeId: Int) = Unit

  // The store's data changed and no row moved.
  fun keepRows(storeId: Int) = Unit

  // The first data row in view, -1 for none.
  fun showWindow(window: ShownWindow): Int = -1

  // The lengths the app gave the rows of the store's data, before that change too. When only they changed, takeKnown gives them to
  // the rows and says whether one has another length.
  fun setKnown(storeId: Int, density: Float) = Unit

  fun takeKnown(): Boolean = false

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

  // The lengths of count positions, exact and as their views have them. Rows up to the last laid out one keep their estimates.
  // Returns how many lengths changed.
  fun push(positions: IntArray, lengthsPx: FloatArray, viewsPx: IntArray, count: Int, laidOut: Int): Int

  // Without a resize the lengths are expected to stay.
  fun invalidateLengths(resized: Boolean = true)

  // The user's scroll. What a row measures after the end of one tells nothing about the others.
  fun scrollBegan()

  fun scrollEnded()

  // A list that opens at a row counts the rows before it at the mean of the ones it shows.
  fun takeMeans()

  // The rows no one measured since a resize or their new content change by as much as the ones that were, first the ones shown.
  fun catchUp(firstShown: Int, lastShown: Int): Boolean

  // Where the items of a masonry list between two offsets of the content are.
  fun tiles(fromPx: Int, toPx: Int, widthPx: Int, viewportPx: Int): List<Tile> = emptyList()

  fun tile(position: Int, widthPx: Int, viewportPx: Int): Tile = Tile(position, 0, 0, 0, 0)

  // The items on screen of a masonry list, which keep their columns from now on.
  fun show(first: Int, last: Int) = Unit

  // What the user sees of it, by offsets. Rows before it that get their length later move nothing in there.
  fun see(startPx: Int, endPx: Int, viewportPx: Int) = Unit

  // Whether an item in there stays where it is while others change.
  fun stays(position: Int): Boolean = true

  // The items to measure before one shows at the top of a masonry list, the nearest first.
  fun ahead(position: Int, most: Int): IntArray = IntArray(0)

  // The positions before one whose length is a guess or an old one, each of them once until the rows change.
  fun unmeasuredBefore(position: Int): IntArray = IntArray(0)

  // The position's start along the axis in the model's visual frame.
  fun startPx(position: Int, viewportPx: Int): Double

  // From where the content starts, which is the visual end of an inverted list.
  fun contentStartPx(position: Int, viewportPx: Int): Double

  // How far the screen scrolls from one item's row to another's, or to the end for the item count. Each view and gap is whole px.
  fun screenPx(from: Int, to: Int): Int

  // How much longer an item's row is on screen than in the model.
  fun viewErrorPx(position: Int): Double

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

class NativeOffsetModel : OffsetModel, EndFollowModel, SnapModel {
  private var handle = FlumeJni.modelCreate()

  override fun configureFollow(config: FollowConfig) {
    if (handle != 0L) FlumeJni.modelFollowConfigure(handle, config.thresholds(), config.flags())
  }

  override fun rested(distancePx: Double, viewportPx: Int) {
    if (handle != 0L) FlumeJni.modelFollowRested(handle, distancePx, viewportPx)
  }

  override fun dragBegan() {
    if (handle != 0L) FlumeJni.modelFollowDragBegan(handle)
  }

  override fun dragEnded(distancePx: Double, viewportPx: Int) {
    if (handle != 0L) FlumeJni.modelFollowDragEnded(handle, distancePx, viewportPx)
  }

  override fun commandStarted(toEnd: Boolean, underFinger: Boolean) {
    if (handle != 0L) FlumeJni.modelFollowCommandStarted(handle, toEnd, underFinger)
  }

  override fun commandEnded(distancePx: Double, viewportPx: Int) {
    if (handle != 0L) FlumeJni.modelFollowCommandEnded(handle, distancePx, viewportPx)
  }

  override fun following(): Boolean = handle != 0L && FlumeJni.modelFollowing(handle)

  override fun follows(trigger: FollowTrigger): Boolean = handle != 0L && FlumeJni.modelFollows(handle, trigger.ordinal)

  override fun configure(config: OffsetModelConfig, fullSpanPositions: IntArray) {
    askedBefore = 0
    if (handle != 0L) FlumeJni.modelConfigure(handle, config.floats(), config.ints(), fullSpanPositions)
  }

  override fun setBreaks(breaks: IntArray) {
    if (handle != 0L) FlumeJni.modelSetBreaks(handle, breaks)
  }

  override fun share(storeId: Int) {
    if (handle != 0L) FlumeJni.modelShare(handle, storeId)
  }

  override fun keepRows(storeId: Int) {
    if (handle != 0L) FlumeJni.modelKeepRows(handle, storeId)
  }

  override fun showWindow(window: ShownWindow): Int = with(window) {
    if (handle == 0L) -1
    else FlumeJni.modelShowWindow(handle, exactPx, offsetPx, leftPx, lengthPx, crossPx, density, first, last)
  }

  override fun setKnown(storeId: Int, density: Float) {
    if (handle != 0L) FlumeJni.modelSetKnown(handle, storeId, density)
  }

  override fun takeKnown(): Boolean {
    askedBefore = 0
    return handle != 0L && FlumeJni.modelTakeKnown(handle)
  }

  override fun setWideRows(wide: IntArray) {
    if (handle != 0L) FlumeJni.modelSetWideRows(handle, wide)
  }

  override fun reset(storeId: Int, rows: ListRows) {
    askedBefore = 0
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
    askedBefore = 0
    if (handle == 0L) return
    FlumeJni.modelApply(
      handle, storeId, rows.header, rows.dataCount, rows.emptyComponent, rows.footer, reset, removed, inserted, moved, changed,
      fullSpanPositions,
    )
  }

  override fun components(storeId: Int, rows: ListRows, fullSpanPositions: IntArray) {
    askedBefore = 0
    if (handle == 0L) return
    FlumeJni.modelComponents(handle, storeId, rows.header, rows.dataCount, rows.emptyComponent, rows.footer, fullSpanPositions)
  }

  override fun push(positions: IntArray, lengthsPx: FloatArray, viewsPx: IntArray, count: Int, laidOut: Int): Int =
    if (handle == 0L) 0 else FlumeJni.modelPush(handle, positions, lengthsPx, viewsPx, count, laidOut)

  override fun invalidateLengths(resized: Boolean) {
    askedBefore = 0
    if (handle != 0L) FlumeJni.modelInvalidate(handle, resized)
  }

  override fun scrollBegan() {
    if (handle != 0L) FlumeJni.modelScroll(handle, true)
  }

  override fun scrollEnded() {
    if (handle != 0L) FlumeJni.modelScroll(handle, false)
  }

  override fun takeMeans() {
    if (handle != 0L) FlumeJni.modelTakeMeans(handle)
  }

  override fun catchUp(firstShown: Int, lastShown: Int): Boolean =
    handle != 0L && FlumeJni.modelCatchUp(handle, firstShown, lastShown)

  override fun tiles(fromPx: Int, toPx: Int, widthPx: Int, viewportPx: Int): List<Tile> =
    if (handle == 0L) emptyList() else Tile.listOf(FlumeJni.modelTiles(handle, -1, fromPx.toDouble(), toPx.toDouble(), widthPx, viewportPx))

  override fun tile(position: Int, widthPx: Int, viewportPx: Int): Tile =
    if (handle == 0L) super.tile(position, widthPx, viewportPx)
    else Tile.listOf(FlumeJni.modelTiles(handle, position, 0.0, 0.0, widthPx, viewportPx)).first()

  override fun show(first: Int, last: Int) {
    if (handle != 0L) FlumeJni.modelShow(handle, first, last)
  }

  override fun see(startPx: Int, endPx: Int, viewportPx: Int) {
    if (handle != 0L) FlumeJni.modelSee(handle, startPx, endPx, viewportPx)
  }

  override fun stays(position: Int): Boolean = handle == 0L || FlumeJni.modelStays(handle, position)

  override fun ahead(position: Int, most: Int): IntArray = if (handle == 0L) IntArray(0) else FlumeJni.modelAhead(handle, position, most)

  // Asked for with every layout pass, and a React row cannot answer.
  private var askedBefore = 0

  override fun unmeasuredBefore(position: Int): IntArray {
    if (handle == 0L || position <= askedBefore) return IntArray(0)
    val from = askedBefore
    askedBefore = position
    return FlumeJni.modelUnmeasuredBefore(handle, position).filter { it >= from }.toIntArray()
  }

  override fun contentStartPx(position: Int, viewportPx: Int): Double =
    if (handle == 0L) 0.0 else FlumeJni.modelContentStart(handle, position, viewportPx)

  override fun screenPx(from: Int, to: Int): Int = if (handle == 0L) 0 else FlumeJni.modelScreenPx(handle, from, to)

  override fun viewErrorPx(position: Int): Double = if (handle == 0L) 0.0 else FlumeJni.modelViewError(handle, position)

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

  override fun snap(
    config: SnapConfig,
    offsetPx: Double,
    landingPx: Double,
    velocity: Double,
    viewportPx: Int,
    measure: RowMeasure,
  ): SnapTarget? {
    if (handle == 0L) return null
    val out = FlumeJni.modelSnap(
      handle, config.intervalPx, config.offsetsPx, config.positions, config.flags(), offsetPx, landingPx, velocity, viewportPx,
      measure,
    ) ?: return null
    return SnapTarget(out[0], out[1].toInt(), SnapAlign.entries[out[2].toInt()])
  }

  override fun snapDistancePx(position: Int, align: SnapAlign, offsetPx: Double, viewportPx: Int): Double =
    if (handle == 0L) 0.0 else FlumeJni.modelSnapDistance(handle, position, align.ordinal, offsetPx, viewportPx)

  override fun snapPoint(config: SnapConfig, offsetPx: Double, viewportPx: Int): SnapPoint? {
    if (handle == 0L) return null
    return FlumeJni.modelSnapPoint(handle, config.intervalPx, config.offsetsPx, config.positions, config.flags(), offsetPx, viewportPx)
      ?.let(SnapPoint::of)
  }

  override fun snapPointOffsetPx(point: SnapPoint, config: SnapConfig, offsetPx: Double, viewportPx: Int): Double? {
    if (handle == 0L) return null
    return FlumeJni.modelSnapPointOffset(
      handle, point.values(), config.intervalPx, config.offsetsPx, config.positions, config.flags(), offsetPx, viewportPx,
    ).takeUnless { it.isNaN() }
  }

  override fun drop() {
    if (handle == 0L) return
    FlumeJni.modelDrop(handle)
    handle = 0L
  }
}
