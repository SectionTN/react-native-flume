package me.sectiontn.flume

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.events.Event

// The numbers JS reads, in this order.
enum class ImageStage { STARTED, LOADED, FAILED }

// What becomes of an image with an id. The size is the picture's, in pixels.
class ImageNews(val id: String, val stage: ImageStage, val width: Int, val height: Int, val error: String)

// The row is told by its key, since other rows can have come before it while the image loaded.
class FlumeImageEvent(surfaceId: Int, viewTag: Int, private val key: String, private val news: ImageNews) :
  Event<FlumeImageEvent>(surfaceId, viewTag) {
  override fun getEventName(): String = NAME

  // The start and the end of a load are two events.
  override fun canCoalesce(): Boolean = false

  override fun getEventData(): WritableMap = Arguments.createMap().apply {
    putString("key", key)
    putString("id", news.id)
    putInt("stage", news.stage.ordinal)
    putDouble("width", news.width.toDouble())
    putDouble("height", news.height.toDouble())
    putString("error", news.error)
  }

  companion object {
    const val NAME = "topCellImage"
  }
}
