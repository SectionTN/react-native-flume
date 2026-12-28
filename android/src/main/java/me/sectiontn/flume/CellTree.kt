package me.sectiontn.flume

import android.graphics.Rect
import kotlin.math.roundToInt

// Interprets op batches into a view tree through CellViews; a first bind starts from an empty tree.
class CellTree<V : Any>(private val views: CellViews<V>, private val density: Float) {
  private val byId = HashMap<Int, V>()
  private val parents = HashMap<Int, V>()
  private val frames = HashMap<Int, IntArray>()
  var rootWidthPx = 0
    private set
  var rootHeightPx = 0
    private set
  var rawWidthDp = 0f
    private set
  var rawHeightDp = 0f
    private set

  fun apply(batch: FlumeBatch): Int {
    if (batch.first) reset()
    val ints = batch.ints
    val floats = batch.floats
    val strings = batch.strings
    rawWidthDp = batch.rawWidth
    rawHeightDp = batch.rawHeight
    var i = 0
    var f = 0
    while (i + 1 < ints.size) {
      val id = ints[i + 1]
      when (ints[i]) {
        1 -> {
          val view = views.create(ints[i + 2])
          val parent = if (ints[i + 3] == 0) views.root else byId[ints[i + 3]] ?: views.root
          byId[id] = view
          parents[id] = parent
          views.add(parent, view, ints[i + 4])
          i += 5
        }
        2 -> {
          val view = byId.remove(id)
          val parent = parents.remove(id)
          frames.remove(id)
          if (view != null && parent != null) views.remove(parent, view)
          i += 2
        }
        3 -> {
          val left = (floats[f] * density).roundToInt()
          val top = (floats[f + 1] * density).roundToInt()
          val width = (floats[f + 2] * density).roundToInt()
          val height = (floats[f + 3] * density).roundToInt()
          if (id == 0) {
            rootWidthPx = width
            rootHeightPx = height
          } else {
            frames[id] = intArrayOf(left, top, width, height)
          }
          i += 2
          f += 4
        }
        4 -> {
          val radii = FloatArray(4) { floats[f + 1 + it] * density }
          target(id)?.let { views.viewStyle(it, ints[i + 2], ints[i + 3], floats[f], radii, floats[f + 5] * density, floats[f + 6] * density) }
          i += 5
          f += 11
        }
        5 -> {
          val spec = TextSpec(
            text = strings[ints[i + 2]],
            fontSizeDp = floats[f],
            fontWeight = ints[i + 4],
            fontFamily = if (ints[i + 6] >= 0) strings[ints[i + 6]] else null,
            italic = ints[i + 7] == 1,
            lineHeightDp = floats[f + 2],
            letterSpacingDp = floats[f + 3],
            textAlign = ints[i + 8],
            decoration = ints[i + 9],
            maxWidthDp = floats[f + 1],
            numberOfLines = ints[i + 5],
            fontScaling = ints[i + 10],
            runs = if (ints[i + 11] >= 0) strings[ints[i + 11]] else null,
          )
          target(id)?.let { views.text(it, spec, ints[i + 3], floats[f + 4] * density, floats[f + 5] * density, floats[f + 6] * density) }
          i += 12
          f += 7
        }
        6 -> {
          val headerCount = ints[i + 7]
          val headers = HashMap<String, String>(headerCount)
          for (h in 0 until headerCount) headers[strings[ints[i + 8 + 2 * h]]] = strings[ints[i + 9 + 2 * h]]
          val spec = ImageSpec(
            uri = strings[ints[i + 2]],
            resizeMode = ints[i + 3],
            tintColor = if (ints[i + 4] == 1) ints[i + 5] else null,
            headers = headers,
            widthPx = (floats[f] * density).roundToInt(),
            heightPx = (floats[f + 1] * density).roundToInt(),
            radiiPx = FloatArray(4) { floats[f + 2 + it] * density },
            id = if (ints[i + 6] >= 0) strings[ints[i + 6]] else null,
          )
          target(id)?.let { views.image(it, spec) }
          i += 8 + 2 * headerCount
          f += 6
        }
        10 -> {
          target(id)?.let { views.imageInsets(it, floats[f] * density, floats[f + 1] * density, floats[f + 2] * density, floats[f + 3] * density) }
          i += 2
          f += 4
        }
        7 -> {
          fun px(at: Int) = (floats[f + at] * density).roundToInt()
          val opacity = if (ints[i + 3] and 16 != 0) 1f else floats[f]
          val ripple = CellRipple.of(ints[i + 3], ints[i + 4], floats[f + 5], density)
          target(id)?.let { views.pressable(it, strings[ints[i + 2]], opacity, Rect(px(4), px(1), px(2), px(3)), ripple, ints[i + 3] and 32 == 0, ints[i + 3] and 64 != 0) }
          i += 5
          f += 6
        }
        19 -> {
          val count = ints[i + 2]
          target(id)?.let { views.textLinks(it, TextLink.read(ints, i + 3, count, strings)) }
          i += 3 + count * TextLink.INTS
        }
        20 -> {
          val rules = PressRules(FloatArray(4) { floats[f + it] * density }, ints.copyOfRange(i + 3, i + 7))
          target(id)?.let { views.pressRules(it, ints[i + 2], rules) }
          i += 7
          f += 4
        }
        18 -> {
          val count = ints[i + 3] * 10
          views.textLines(strings[ints[i + 2]], floats.copyOfRange(f, f + count))
          i += 4
          f += count
        }
        17 -> {
          views.layout(strings[ints[i + 2]], floats.copyOfRange(f, f + 4))
          i += 3
          f += 4
        }
        16 -> {
          target(id)?.let { views.textPlace(it, ints[i + 2], floats[f] * density) }
          i += 3
          f += 1
        }
        8 -> {
          fun word(at: Int): String? = if (ints[at] >= 0) strings[ints[at]] else null
          target(id)?.let { views.accessibility(it, word(i + 2), CellAccess(word(i + 3), word(i + 4), word(i + 5), ints[i + 6] and 0xffff, ints[i + 7], ints[i + 6] and (1 shl 17) != 0)) }
          i += 8
        }
        9 -> {
          val view = byId[id]
          val parent = parents[id]
          if (view != null && parent != null) views.move(parent, view, ints[i + 2])
          i += 3
        }
        11 -> {
          val props = batch.values?.getOrNull(ints[i + 3])
          if (props != null) target(id)?.let { views.native(it, strings[ints[i + 2]], props) }
          i += 4
        }
        13 -> {
          fun px(at: Int) = FloatArray(4) { floats[f + at + it] * density }
          target(id)?.let { views.sides(it, IntArray(4) { side -> ints[i + 2 + side] }, px(0), px(4)) }
          i += 6
          f += 8
        }
        15 -> {
          target(id)?.let { views.clip(it, ints[i + 2] == 1) }
          i += 3
        }
        14 -> {
          target(id)?.let { views.transform(it, FloatArray(16) { at -> floats[f + at] }) }
          i += 2
          f += 16
        }
        12 -> {
          target(id)?.let { views.part(it, ints[i + 2]) }
          i += 3
        }
        else -> return rootHeightPx
      }
    }
    return rootHeightPx
  }

  // Every tracked view with its frame in px; the root's own frame is its size only.
  fun frames(block: (view: V, left: Int, top: Int, width: Int, height: Int) -> Unit) {
    for ((id, frame) in frames) byId[id]?.let { block(it, frame[0], frame[1], frame[2], frame[3]) }
  }

  private fun target(id: Int): V? = if (id == 0) views.root else byId[id]

  private fun reset() {
    byId.clear()
    parents.clear()
    frames.clear()
    rootWidthPx = 0
    rootHeightPx = 0
    rawWidthDp = 0f
    rawHeightDp = 0f
    views.removeAll()
  }
}
