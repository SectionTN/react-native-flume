package me.sectiontn.flume

// viewOffsetDp is subtracted from the scroll offset, as FlatList does, so a positive value moves the row down.
data class Opening(val index: Int, val viewPosition: Float, val viewOffsetDp: Double)

// Where a list opens: once, on its first fill after mount, once the viewport is laid out. A scroll that starts first drops it.
class OpeningState {
  var index = -1
  var viewPosition = 0f
  var viewOffsetDp = 0.0
  private var done = false
  private var held: Opening? = null

  fun filled(viewportReady: Boolean): Opening? {
    if (done) return null
    done = true
    val opening = if (index >= 0) Opening(index, viewPosition, viewOffsetDp) else null
    if (viewportReady) return opening
    held = opening
    return null
  }

  fun viewportReady(): Opening? = held.also { held = null }

  fun dropped() {
    done = true
    held = null
  }
}
