package me.sectiontn.flume

import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.bridge.ReadableMap

// One bind's view operations as typed arrays, dp units; stats (null unless BindStats is on) are workletNs, reconcileNs, layoutNs, measureCalls, measureHits, first.
@DoNotStrip
class FlumeBatch
@DoNotStrip
constructor(
  @JvmField val ints: IntArray,
  @JvmField val floats: FloatArray,
  @JvmField val strings: Array<String>,
  // The props of native views, null when the row changes none.
  @JvmField val values: Array<ReadableMap>?,
  @JvmField val rootWidth: Float,
  @JvmField val rootHeight: Float,
  // Before Yoga rounds them to whole px.
  @JvmField val rawWidth: Float,
  @JvmField val rawHeight: Float,
  @JvmField val first: Boolean,
  @JvmField val stats: LongArray?,
)
