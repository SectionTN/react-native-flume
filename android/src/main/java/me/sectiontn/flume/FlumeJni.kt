package me.sectiontn.flume

import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.turbomodule.core.interfaces.BindingsInstallerHolder
import com.facebook.soloader.SoLoader

@DoNotStrip
object FlumeJni {
  init {
    SoLoader.loadLibrary("flume")
  }

  @JvmStatic external fun createBindingsInstaller(measurers: FlumeMeasurers): BindingsInstallerHolder

  // Returns the store's item count; the listener and measurer are held until detach.
  @JvmStatic
  external fun attach(storeId: Int, listener: FlumeStoreListener, measurer: FlumeTextMeasurer, pointScale: Float): Int

  @JvmStatic external fun detach(storeId: Int)

  @JvmStatic external fun count(storeId: Int): Int

  // Per position: the view type id, the stable item id (-1 when unknown) and the key ("" when unknown).
  @JvmStatic external fun viewType(storeId: Int, position: Int): Int

  @JvmStatic external fun itemId(storeId: Int, position: Int): Long

  @JvmStatic external fun keyAt(storeId: Int, position: Int): String

  // The sticky header indices of the data the store applied.
  @JvmStatic external fun stickyIndices(storeId: Int): IntArray

  // Its rows with no separator after them.
  @JvmStatic external fun separatorBreaks(storeId: Int): IntArray

  @JvmStatic external fun wideRows(storeId: Int): IntArray

  // Null when the store is gone.
  @JvmStatic external fun bind(storeId: Int, holderId: Int, index: Int, widthDp: Float, heightDp: Float): FlumeBatch?

  // The holder's bound tree laid out again at a main length in dp, NaN for its own, with no worklet call.
  @JvmStatic external fun relayout(storeId: Int, holderId: Int, mainDp: Float): FlumeBatch?

  // A point of a pressed view in the innermost view under it, which React Native counts a touch from. In dp, null for a row that is gone.
  @JvmStatic external fun touchedAt(storeId: Int, holderId: Int, pressId: String, x: Float, y: Float): FloatArray?

  // One finger on a pressable, which cpp/core/Press.h follows in this array. Both answer as PressTouch reads it.
  @JvmStatic external fun newPress(): ByteArray

  @JvmStatic external fun pressDown(press: ByteArray, delays: IntArray, longAfter: Int, x: Float, y: Float, now: Long): Long

  @JvmStatic external fun pressStep(press: ByteArray, step: Int, inside: Boolean, takesLong: Boolean, x: Float, y: Float, now: Long): Long

  @JvmStatic external fun releaseHolder(storeId: Int, holderId: Int)

  // Drops the measure cache so the next binds measure at the current width and font scale.
  @JvmStatic external fun invalidateMeasures(storeId: Int)

  // Applies data JS deferred until its pre-rendered cells mounted.
  @JvmStatic external fun refresh(storeId: Int)

  // UI thread: applies deferred data now, in the frame of the mount that brought its cells. False when none was pending.
  @JvmStatic external fun applyNow(storeId: Int): Boolean

  // UI thread: the shape the rows are laid out with, before any bind that uses it.
  @JvmStatic external fun setRowShape(
    storeId: Int,
    horizontal: Boolean,
    inverted: Boolean,
    lanes: Int,
    rightToLeft: Boolean,
    swapsSides: Boolean,
  )

  // Binds read the clock and return stats only while this is on.
  @JvmStatic external fun setStatsEnabled(enabled: Boolean)

  // The offset model of one view, in FlumeModelJni.cpp. The handle lives until modelDrop.
  @JvmStatic external fun modelCreate(): Long

  @JvmStatic external fun modelDrop(handle: Long)

  @JvmStatic external fun modelConfigure(handle: Long, floats: FloatArray, ints: IntArray, fullSpan: IntArray)

  @JvmStatic external fun modelSetBreaks(handle: Long, breaks: IntArray)

  @JvmStatic external fun modelShare(handle: Long, storeId: Int)

  @JvmStatic external fun modelKeepRows(handle: Long, storeId: Int)

  @JvmStatic
  external fun modelShowWindow(
    handle: Long,
    exactPx: Double,
    offsetPx: Int,
    leftPx: Int,
    lengthPx: Int,
    crossPx: Int,
    density: Float,
    first: Int,
    last: Int,
  ): Int

  @JvmStatic external fun modelSetKnown(handle: Long, storeId: Int, density: Float)

  @JvmStatic external fun modelTakeKnown(handle: Long): Boolean

  @JvmStatic external fun modelSetWideRows(handle: Long, wide: IntArray)

  @JvmStatic
  external fun modelReset(handle: Long, storeId: Int, header: Boolean, dataCount: Int, emptyComponent: Boolean, footer: Boolean)

  @JvmStatic
  external fun modelApply(
    handle: Long,
    storeId: Int,
    header: Boolean,
    dataCount: Int,
    emptyComponent: Boolean,
    footer: Boolean,
    reset: Boolean,
    removed: IntArray,
    inserted: IntArray,
    moved: IntArray,
    changed: IntArray,
    fullSpan: IntArray,
  )

  @JvmStatic
  external fun modelComponents(
    handle: Long,
    storeId: Int,
    header: Boolean,
    dataCount: Int,
    emptyComponent: Boolean,
    footer: Boolean,
    fullSpan: IntArray,
  )

  @JvmStatic external fun modelPush(handle: Long, positions: IntArray, lengthsPx: FloatArray, viewsPx: IntArray, count: Int, laidOut: Int): Int

  @JvmStatic external fun modelInvalidate(handle: Long, resized: Boolean)

  // The rows no one has measured take the mean of the ones that have, now or once one is.
  @JvmStatic external fun modelTakeMeans(handle: Long)

  // The user's scroll began or ended.
  @JvmStatic external fun modelScroll(handle: Long, began: Boolean)

  // The rows no one measured since a resize or their new content change as the measured ones did.
  @JvmStatic external fun modelCatchUp(handle: Long, firstShown: Int, lastShown: Int): Boolean

  // Five numbers for each item between two offsets of the content, its position, x, y, width and height, or for one position.
  @JvmStatic external fun modelTiles(handle: Long, position: Int, startPx: Double, endPx: Double, widthPx: Int, viewportPx: Int): DoubleArray

  @JvmStatic external fun modelShow(handle: Long, first: Int, last: Int)

  @JvmStatic external fun modelSee(handle: Long, startPx: Int, endPx: Int, viewportPx: Int)

  @JvmStatic external fun modelStays(handle: Long, position: Int): Boolean

  @JvmStatic external fun modelAhead(handle: Long, position: Int, most: Int): IntArray

  @JvmStatic external fun modelUnmeasuredBefore(handle: Long, position: Int): IntArray

  @JvmStatic external fun modelStart(handle: Long, position: Int, viewportPx: Int): Double

  @JvmStatic external fun modelItemLength(handle: Long, position: Int): Int

  @JvmStatic external fun modelContentLength(handle: Long, viewportPx: Int): Double
  @JvmStatic external fun modelContentBox(handle: Long, viewportPx: Int): Double

  // No row in the content's first length is an estimate.
  @JvmStatic external fun modelMeasuredWithin(handle: Long, lengthPx: Int): Boolean

  // The landing's position and remainder.
  @JvmStatic external fun modelLanding(handle: Long, contentOffsetPx: Double, viewportPx: Int): DoubleArray

  // The offset, position and alignment a release snaps to, null when it keeps its momentum. The position is -1 for a plain offset.
  @JvmStatic
  external fun modelSnap(
    handle: Long,
    intervalPx: Double,
    offsetsPx: DoubleArray,
    positions: IntArray,
    flags: IntArray,
    offsetPx: Double,
    landingPx: Double,
    velocity: Double,
    viewportPx: Int,
    measure: RowMeasure,
  ): DoubleArray?

  @JvmStatic external fun modelContentStart(handle: Long, position: Int, viewportPx: Int): Double

  @JvmStatic external fun modelScreenPx(handle: Long, from: Int, to: Int): Int

  @JvmStatic external fun modelViewError(handle: Long, position: Int): Double

  @JvmStatic external fun modelSnapDistance(handle: Long, position: Int, align: Int, offsetPx: Double, viewportPx: Int): Double

  // The card a list rests on, in the order of SnapPoint.values. Null past the content's edges.
  @JvmStatic
  external fun modelSnapPoint(
    handle: Long,
    intervalPx: Double,
    offsetsPx: DoubleArray,
    positions: IntArray,
    flags: IntArray,
    offsetPx: Double,
    viewportPx: Int,
  ): DoubleArray?

  // The offset that shows that card again, NaN once it is gone.
  @JvmStatic
  external fun modelSnapPointOffset(
    handle: Long,
    point: DoubleArray,
    intervalPx: Double,
    offsetsPx: DoubleArray,
    positions: IntArray,
    flags: IntArray,
    offsetPx: Double,
    viewportPx: Int,
  ): Double

  // The end follow on the same model, see EndFollow.h.
  @JvmStatic external fun modelFollowConfigure(handle: Long, thresholds: DoubleArray, flags: IntArray)

  @JvmStatic external fun modelFollowRested(handle: Long, distancePx: Double, viewportPx: Int)

  @JvmStatic external fun modelFollowDragBegan(handle: Long)

  @JvmStatic external fun modelFollowDragEnded(handle: Long, distancePx: Double, viewportPx: Int)

  @JvmStatic external fun modelFollowCommandStarted(handle: Long, toEnd: Boolean, underFinger: Boolean)

  @JvmStatic external fun modelFollowCommandEnded(handle: Long, distancePx: Double, viewportPx: Int)

  @JvmStatic external fun modelFollowing(handle: Long): Boolean

  @JvmStatic external fun modelFollows(handle: Long, trigger: Int): Boolean
}
