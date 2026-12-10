package me.sectiontn.flume

import android.view.View
import com.facebook.react.bridge.ColorPropConverter
import com.facebook.react.bridge.ReadableType
import com.facebook.react.uimanager.BackgroundStyleApplicator
import com.facebook.react.uimanager.LengthPercentage
import com.facebook.react.uimanager.ReactStylesDiffMap
import com.facebook.react.uimanager.ViewProps
import com.facebook.react.uimanager.style.BorderRadiusProp
import com.facebook.react.uimanager.style.BorderStyle
import com.facebook.react.uimanager.style.LogicalEdge

// The border style props, which React Native draws for its own views only.
object ListBorder {
  private val widths = mapOf(
    ViewProps.BORDER_WIDTH to LogicalEdge.ALL,
    ViewProps.BORDER_LEFT_WIDTH to LogicalEdge.LEFT,
    ViewProps.BORDER_RIGHT_WIDTH to LogicalEdge.RIGHT,
    ViewProps.BORDER_TOP_WIDTH to LogicalEdge.TOP,
    ViewProps.BORDER_BOTTOM_WIDTH to LogicalEdge.BOTTOM,
    ViewProps.BORDER_START_WIDTH to LogicalEdge.START,
    ViewProps.BORDER_END_WIDTH to LogicalEdge.END,
  )
  private val colors = mapOf(
    ViewProps.BORDER_COLOR to LogicalEdge.ALL,
    ViewProps.BORDER_LEFT_COLOR to LogicalEdge.LEFT,
    ViewProps.BORDER_RIGHT_COLOR to LogicalEdge.RIGHT,
    ViewProps.BORDER_TOP_COLOR to LogicalEdge.TOP,
    ViewProps.BORDER_BOTTOM_COLOR to LogicalEdge.BOTTOM,
    ViewProps.BORDER_START_COLOR to LogicalEdge.START,
    ViewProps.BORDER_END_COLOR to LogicalEdge.END,
    ViewProps.BORDER_BLOCK_COLOR to LogicalEdge.BLOCK,
    ViewProps.BORDER_BLOCK_START_COLOR to LogicalEdge.BLOCK_START,
    ViewProps.BORDER_BLOCK_END_COLOR to LogicalEdge.BLOCK_END,
  )
  private val radii = mapOf(
    ViewProps.BORDER_RADIUS to BorderRadiusProp.BORDER_RADIUS,
    ViewProps.BORDER_TOP_LEFT_RADIUS to BorderRadiusProp.BORDER_TOP_LEFT_RADIUS,
    ViewProps.BORDER_TOP_RIGHT_RADIUS to BorderRadiusProp.BORDER_TOP_RIGHT_RADIUS,
    ViewProps.BORDER_BOTTOM_RIGHT_RADIUS to BorderRadiusProp.BORDER_BOTTOM_RIGHT_RADIUS,
    ViewProps.BORDER_BOTTOM_LEFT_RADIUS to BorderRadiusProp.BORDER_BOTTOM_LEFT_RADIUS,
    ViewProps.BORDER_TOP_START_RADIUS to BorderRadiusProp.BORDER_TOP_START_RADIUS,
    ViewProps.BORDER_TOP_END_RADIUS to BorderRadiusProp.BORDER_TOP_END_RADIUS,
    ViewProps.BORDER_BOTTOM_START_RADIUS to BorderRadiusProp.BORDER_BOTTOM_START_RADIUS,
    ViewProps.BORDER_BOTTOM_END_RADIUS to BorderRadiusProp.BORDER_BOTTOM_END_RADIUS,
    ViewProps.BORDER_START_START_RADIUS to BorderRadiusProp.BORDER_START_START_RADIUS,
    ViewProps.BORDER_START_END_RADIUS to BorderRadiusProp.BORDER_START_END_RADIUS,
    ViewProps.BORDER_END_START_RADIUS to BorderRadiusProp.BORDER_END_START_RADIUS,
    ViewProps.BORDER_END_END_RADIUS to BorderRadiusProp.BORDER_END_END_RADIUS,
  )

  fun update(view: View, props: ReactStylesDiffMap) {
    for ((name, edge) in widths) {
      if (props.hasKey(name)) BackgroundStyleApplicator.setBorderWidth(view, edge, (valueOf(props, name) as? Double)?.toFloat())
    }
    for ((name, edge) in colors) {
      if (props.hasKey(name)) BackgroundStyleApplicator.setBorderColor(view, edge, ColorPropConverter.getColor(valueOf(props, name), view.context))
    }
    for ((name, corner) in radii) {
      if (!props.hasKey(name)) continue
      val radius = if (props.isNull(name)) null else LengthPercentage.setFromDynamic(props.getDynamic(name))
      BackgroundStyleApplicator.setBorderRadius(view, corner, radius)
    }
    if (props.hasKey(STYLE)) BackgroundStyleApplicator.setBorderStyle(view, (valueOf(props, STYLE) as? String)?.let(BorderStyle::fromString))
  }

  // A platform color comes as a ReadableMap, the only form of it the converter reads.
  private fun valueOf(props: ReactStylesDiffMap, name: String): Any? {
    val value = props.getDynamic(name)
    return when (value.type) {
      ReadableType.Number -> value.asDouble()
      ReadableType.String -> value.asString()
      ReadableType.Map -> value.asMap()
      else -> null
    }
  }

  private const val STYLE = "borderStyle"
}
