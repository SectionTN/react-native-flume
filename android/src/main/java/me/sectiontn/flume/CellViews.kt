package me.sectiontn.flume

import android.graphics.Rect
import com.facebook.react.bridge.ReadableMap

// What a cell tree needs from its platform views; the JVM tests drive it with fakes.
interface CellViews<V : Any> {
  val root: V

  fun create(kind: Int): V

  fun add(parent: V, child: V, index: Int)

  fun remove(parent: V, child: V)

  fun move(parent: V, child: V, index: Int)

  fun removeAll()

  fun viewStyle(view: V, backgroundColor: Int, borderColor: Int, opacity: Float, radiiPx: FloatArray, borderWidthPx: Float, elevationPx: Float)

  // place is 0 for the top of the box, 1 for its middle and 2 for its bottom.
  fun textPlace(view: V, place: Int, insetBottomPx: Float)
  fun text(view: V, spec: TextSpec, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float)

  fun image(view: V, spec: ImageSpec)

  fun imageInsets(view: V, leftPx: Float, topPx: Float, rightPx: Float, bottomPx: Float)

  // A border that differs by side, of top, right, bottom and left. It follows the view's style, which takes the last one away.
  fun sides(view: V, colors: IntArray, widthsPx: FloatArray, radiiPx: FloatArray)

  // Whether the box cuts what is inside it at its border.
  fun clip(view: V, clips: Boolean)

  // The 4x4 matrix of cpp/core/Transform.h, in dp. The identity takes a transform away.
  fun transform(view: V, matrix: FloatArray)

  // The slop is how far past its box it takes a touch, in pixels. Without takesLong a finger that stays down still gives a press. A silent
  // one plays no click.
  fun pressable(view: V, id: String, pressedOpacity: Float, slop: Rect, ripple: CellRipple?, takesLong: Boolean, silent: Boolean)

  // Comes after pressable or textLinks, which take the ones before away. The link is its place in textLinks, -1 for a pressable.
  fun pressRules(view: V, link: Int, rules: PressRules)

  // The props that changed, null for one that is gone.
  fun native(view: V, name: String, props: ReadableMap)

  // A place keeps its part for life.
  fun part(view: V, part: Int)

  fun accessibility(view: V, label: String?, access: CellAccess)

  // The x, y, width and height of a node the app listens to, in its parent, in dp.
  fun layout(id: String, frame: FloatArray)

  // The parts of the text that take a press of their own, none for a text that has no more.
  fun textLinks(view: V, links: List<TextLink>)

  // The lines of a text the app listens to, as FlumeTextMeasurer.lines gives them.
  fun textLines(id: String, lines: FloatArray)
}
