package me.sectiontn.flume

import android.graphics.Rect
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.ReadableMap
import kotlin.math.min
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class FakeView(val kind: Int) {
  var sides: Triple<List<Int>, List<Float>, List<Float>>? = null
  val children = mutableListOf<FakeView>()
  var text: TextSpec? = null
  var insetPx: List<Float>? = null
  var imageInsetsPx: List<Float>? = null
  var pressId: String? = null
  var native: Pair<String, ReadableMap>? = null
  var part = -1
  var matrix: List<Float>? = null
  var clips = false
}

class FakeViews : CellViews<FakeView> {
  override val root = FakeView(0)
  val created = mutableListOf<FakeView>()
  var removeAllCalls = 0

  override fun create(kind: Int): FakeView = FakeView(kind).also { created += it }
  override fun add(parent: FakeView, child: FakeView, index: Int) { parent.children.add(min(index, parent.children.size), child) }
  override fun remove(parent: FakeView, child: FakeView) { parent.children.remove(child) }
  override fun move(parent: FakeView, child: FakeView, index: Int) {
    parent.children.remove(child)
    parent.children.add(min(index, parent.children.size), child)
  }
  override fun removeAll() { root.children.clear(); removeAllCalls++ }
  override fun viewStyle(view: FakeView, backgroundColor: Int, borderColor: Int, opacity: Float, radiiPx: FloatArray, borderWidthPx: Float, elevationPx: Float) = Unit
  override fun text(view: FakeView, spec: TextSpec, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float) {
    view.text = spec
    view.insetPx = listOf(insetLeftPx, insetTopPx, insetRightPx)
  }
  override fun image(view: FakeView, spec: ImageSpec) = Unit
  override fun imageInsets(view: FakeView, leftPx: Float, topPx: Float, rightPx: Float, bottomPx: Float) {
    view.imageInsetsPx = listOf(leftPx, topPx, rightPx, bottomPx)
  }
  override fun sides(view: FakeView, colors: IntArray, widthsPx: FloatArray, radiiPx: FloatArray) {
    view.sides = Triple(colors.toList(), widthsPx.toList(), radiiPx.toList())
  }
  override fun transform(view: FakeView, matrix: FloatArray) { view.matrix = matrix.toList() }
  override fun clip(view: FakeView, clips: Boolean) { view.clips = clips }
  var place: Pair<Int, Float>? = null

  override fun textPlace(view: FakeView, place: Int, insetBottomPx: Float) { this.place = place to insetBottomPx }
  var ripple: Pair<Float, CellRipple?>? = null
  var takesLong: Boolean? = null
  var silent: Boolean? = null

  override fun pressable(view: FakeView, id: String, pressedOpacity: Float, slop: Rect, ripple: CellRipple?, takesLong: Boolean, silent: Boolean) {
    this.takesLong = takesLong
    this.silent = silent
    view.pressId = id
    this.ripple = pressedOpacity to ripple
  }

  override fun native(view: FakeView, name: String, props: ReadableMap) { view.native = name to props }
  override fun part(view: FakeView, part: Int) { view.part = part }
  var said: Pair<String?, CellAccess>? = null

  override fun accessibility(view: FakeView, label: String?, access: CellAccess) {
    said = label to access
  }

  var placed: Pair<String, List<Float>>? = null

  var links: List<TextLink>? = null

  override fun textLinks(view: FakeView, links: List<TextLink>) {
    this.links = links
  }

  var rules: Triple<Int, List<Float>, List<Int>>? = null

  override fun pressRules(view: FakeView, link: Int, rules: PressRules) {
    this.rules = Triple(link, rules.retention.toList(), rules.delays.toList())
  }

  var told: Pair<String, List<Float>>? = null

  override fun textLines(id: String, lines: FloatArray) {
    told = id to lines.toList()
  }

  override fun layout(id: String, frame: FloatArray) {
    placed = id to frame.toList()
  }
}

private fun batch(ints: IntArray, floats: FloatArray = FloatArray(0), first: Boolean = false, strings: Array<String> = emptyArray(), values: Array<ReadableMap>? = null) =
  FlumeBatch(ints, floats, strings, values, 0f, 0f, 0f, 0f, first, null)

class CellTreeTest {
  private val views = FakeViews()
  private val tree = CellTree(views, 2f)

  @Test
  fun aTransformBringsItsMatrixAndWhatFollowsStaysInPlace() {
    val views = FakeViews()
    val matrix = List(16) { it.toFloat() }
    val ints = intArrayOf(1, 1, 0, 0, 0, 14, 1, 15, 1, 1, 12, 1, 5)
    CellTree(views, 2f).apply(batch(ints, matrix.toFloatArray(), first = true))
    assertEquals(matrix, views.created[0].matrix)
    assertEquals(true, views.created[0].clips)
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun aRoleAHintAndAStateReachTheirViewAndTheOpAfterThemStillApplies() {
    // Disabled false, selected true, checked mixed and expanded true, as Access packs them.
    val state = 1 or (2 shl 2) or (3 shl 4) or (2 shl 8)
    tree.apply(
      batch(
        intArrayOf(1, 1, 3, 0, 0, 8, 1, 0, -1, 1, 2, state, -1, 7, 1, 3, 0, 0),
        floatArrayOf(0.5f, 0f, 0f, 0f, 0f, -1f),
        first = true,
        strings = arrayOf("All", "checkbox", "Picks every row", "all"),
      ),
    )
    val (label, access) = views.said!!
    assertEquals("All", label)
    assertEquals(CellAccess(null, "checkbox", "Picks every row", state, -1), access)
    assertEquals(listOf(false, true, false), listOf(access.disabled, access.selected, access.busy))
    assertEquals(null, access.checked)
    assertEquals(true, access.mixed)
    assertEquals(true, access.expanded)
    assertEquals("all", views.created[0].pressId)
  }

  @Test
  fun aPressableSaysWhetherItTakesALongPressAndPlaysASound() {
    val slop = floatArrayOf(0.7f, 0f, 0f, 0f, 0f, -1f)
    tree.apply(batch(intArrayOf(1, 1, 3, 0, 0, 7, 1, 0, 32 or 64, 0), slop, first = true, strings = arrayOf("like")))
    assertEquals(false to true, views.takesLong to views.silent)
    tree.apply(batch(intArrayOf(7, 1, 0, 0, 0), slop, strings = arrayOf("like")))
    assertEquals(true to false, views.takesLong to views.silent)
  }

  @Test
  fun thePressRulesOfALinkReachItsTextInPixelsAndTheOpAfterThemStillApplies() {
    val ints = intArrayOf(1, 1, 1, 0, 0, 20, 1, 2, 50, 60, -1, 0, 12, 1, 5)
    tree.apply(batch(ints, floatArrayOf(1f, 2f, 3f, 4f), first = true))
    assertEquals(Triple(2, listOf(2f, 4f, 6f, 8f), listOf(50, 60, -1, 0)), views.rules)
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun theFrameOfANodeIsToldInDpAndTheOpAfterItStillApplies() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 17, 1, 0, 12, 1, 5), floatArrayOf(1f, 2f, 30f, 40f), first = true, strings = arrayOf("7")))
    assertEquals("7" to listOf(1f, 2f, 30f, 40f), views.placed)
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun theLinesOfATextAreToldAndTheOpAfterThemStillApplies() {
    val lines = FloatArray(20) { it.toFloat() }
    tree.apply(batch(intArrayOf(1, 1, 1, 0, 0, 18, 1, 0, 2, 12, 1, 5), lines, first = true, strings = arrayOf("7")))
    assertEquals("7" to lines.toList(), views.told)
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun aHiddenViewSaysSoNextToItsState() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 8, 1, -1, -1, -1, -1, 2 or (1 shl 16) or (1 shl 17), -1), floatArrayOf(), first = true))
    assertEquals(CellAccess(null, null, null, 2, -1, hidden = true), views.said!!.second)
  }

  @Test
  fun theLinksOfATextReachItAndTheInnermostOneIsPressed() {
    val ints = intArrayOf(1, 1, 1, 0, 0, 19, 1, 3, 0, 0, 0, 8, 4, 12, 1, 1, 6, 8, 2, 2, 12, 1, 5)
    tree.apply(batch(ints, floatArrayOf(), first = true, strings = arrayOf("post", "user", "tag")))
    val post = TextLink(0, 0, "post", takesLong = true, silent = false, wholeBox = true)
    val user = TextLink(4, 12, "user", takesLong = false, silent = false, wholeBox = false)
    val tag = TextLink(6, 8, "tag", takesLong = true, silent = true, wholeBox = false)
    val links = views.links!!
    assertEquals(listOf(post, user, tag), links)
    assertEquals(listOf(post, user, tag, user, post, post), listOf(3, 4, 7, 8, 12, null).map { TextLink.over(links, it) })
    assertEquals(null, TextLink.over(listOf(user), 12))
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun aTextGetsItsPlaceAndTheOpAfterItStillApplies() {
    tree.apply(batch(intArrayOf(1, 1, 1, 0, 0, 16, 1, 1, 12, 1, 5), floatArrayOf(4f), first = true))
    assertEquals(1 to 8f, views.place)
    assertEquals(5, views.created[0].part)
  }

  @Test
  fun aRippleReachesItsPressableAndTakesThePlaceOfTheOpacity() {
    val ints = intArrayOf(1, 1, 3, 0, 0, 7, 1, 0, 1 or 2 or 8 or 16, 0x33ff0000, 12, 1, 5)
    tree.apply(batch(ints, floatArrayOf(0.7f, 0f, 0f, 0f, 0f, 20f), first = true, strings = arrayOf("like")))
    val red = CellRipple(color = 0x33ff0000, borderless = true, foreground = false, radiusPx = 40)
    assertEquals(1f to red, views.ripple)
    assertEquals(5, views.created[0].part)
    tree.apply(batch(intArrayOf(7, 1, 0, 1, 0), floatArrayOf(0.7f, 0f, 0f, 0f, 0f, -1f), strings = arrayOf("like")))
    assertEquals(0.7f to CellRipple(color = null, borderless = false, foreground = false, radiusPx = null), views.ripple)
    tree.apply(batch(intArrayOf(7, 1, 0, 0, 0), floatArrayOf(0.7f, 0f, 0f, 0f, 0f, -1f), strings = arrayOf("like")))
    assertEquals(0.7f to null, views.ripple)
  }

  @Test
  fun aNativeViewGetsItsNameAndPropsAndTheOpAfterItStillApplies() {
    val props = JavaOnlyMap.of("loop", true)
    tree.apply(
      batch(
        intArrayOf(1, 1, 4, 0, 0, 11, 1, 0, 0, 1, 2, 3, 0, 1, 7, 2, 1, 0, 0),
        floatArrayOf(0.5f, 0f, 0f, 0f, 0f, -1f),
        first = true,
        strings = arrayOf("Lottie", "after"),
        values = arrayOf(props),
      ),
    )
    assertEquals(4, views.created[0].kind)
    assertEquals("Lottie", views.created[0].native?.first)
    assertSame(props, views.created[0].native?.second)
    assertEquals("after", views.created[1].pressId)
  }

  @Test
  fun aReactPartReachesItsPlaceAndTheOpAfterItStillApplies() {
    tree.apply(
      batch(
        intArrayOf(1, 1, 5, 0, 0, 12, 1, 3, 1, 2, 3, 0, 1, 7, 2, 0, 0, 0),
        floatArrayOf(0.5f, 0f, 0f, 0f, 0f, -1f),
        first = true,
        strings = arrayOf("after"),
      ),
    )
    assertEquals(5, views.created[0].kind)
    assertEquals(3, views.created[0].part)
    assertEquals("after", views.created[1].pressId)
  }

  @Test
  fun aBorderThatDiffersBySideArrivesInPixelsAndTheOpAfterItStillApplies() {
    tree.apply(
      batch(
        intArrayOf(1, 1, 3, 0, 0, 13, 1, 11, 12, 13, 14, 7, 1, 0, 0, 0),
        floatArrayOf(0f, 1f, 2f, 3f, 4f, 5f, 6f, 7f, 0.5f, 0f, 0f, 0f, 0f, -1f),
        first = true,
        strings = arrayOf("after"),
      ),
    )
    val (colors, widths, radii) = views.created[0].sides!!
    assertEquals(listOf(11, 12, 13, 14), colors)
    assertEquals(listOf(0f, 2f, 4f, 6f), widths)
    assertEquals(listOf(8f, 10f, 12f, 14f), radii)
    assertEquals("after", views.created[0].pressId)
  }

  @Test
  fun imageInsetsArriveInPixelsAndTheOpAfterThemStillApplies() {
    tree.apply(
      batch(
        intArrayOf(1, 1, 2, 0, 0, 10, 1, 7, 1, 0, 0, 0),
        floatArrayOf(7f, 5f, 4f, 3f, 0.5f, 0f, 0f, 0f, 0f, -1f),
        first = true,
        strings = arrayOf("after"),
      ),
    )
    assertEquals(listOf(14f, 10f, 8f, 6f), views.created[0].imageInsetsPx)
    assertEquals("after", views.created[0].pressId)
  }

  @Test
  fun buildsATreeFromCreateOps() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 1, 2, 1, 1, 0), first = true))
    assertEquals(1, views.root.children.size)
    assertSame(views.created[1], views.root.children[0].children[0])
    assertEquals(1, views.root.children[0].children[0].kind)
  }

  @Test
  fun aFirstBindClearsThePreviousTree() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0), first = true))
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0), first = true))
    assertEquals(1, views.root.children.size)
    assertEquals(2, views.removeAllCalls)
  }

  @Test
  fun removeDetachesTheView() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 1, 2, 1, 1, 0), first = true))
    tree.apply(batch(intArrayOf(2, 2)))
    assertEquals(0, views.root.children[0].children.size)
    tree.apply(batch(intArrayOf(3, 2), floatArrayOf(1f, 2f, 3f, 4f)))
    var seen = 0
    tree.frames { _, _, _, _, _ -> seen++ }
    assertEquals(0, seen)
  }

  @Test
  fun moveReordersAChild() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 1, 2, 0, 0, 1, 1, 3, 0, 0, 2), first = true))
    tree.apply(batch(intArrayOf(9, 3, 0)))
    assertEquals(listOf(views.created[2], views.created[0], views.created[1]), views.root.children)
  }

  @Test
  fun framesArePerViewInPixels() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 3, 1), floatArrayOf(10f, 5f, 100f, 20f), first = true))
    var frame: List<Int>? = null
    tree.frames { view, left, top, width, height -> if (view === views.created[0]) frame = listOf(left, top, width, height) }
    assertEquals(listOf(20, 10, 200, 40), frame)
  }

  @Test
  fun aViewStyleWithAShadowLeavesTheNextOpIntact() {
    val style = intArrayOf(4, 1, 0, 0xFF000000.toInt(), 0xFF000000.toInt())
    val styleFloats = floatArrayOf(1f, 0f, 0f, 0f, 0f, 0f, 0f, 0.5f, 3f, 0f, -3f)
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0) + style + intArrayOf(3, 1), styleFloats + floatArrayOf(10f, 5f, 100f, 20f), first = true))
    var frame: List<Int>? = null
    tree.frames { view, left, top, width, height -> if (view === views.created[0]) frame = listOf(left, top, width, height) }
    assertEquals(listOf(20, 10, 200, 40), frame)
  }

  @Test
  fun theRootFrameSetsTheCellHeight() {
    assertEquals(128, tree.apply(batch(intArrayOf(3, 0), floatArrayOf(0f, 0f, 360f, 64f), first = true)))
    assertNull(views.root.text)
  }
}

class CellTreeTextTest {
  private val views = FakeViews()
  private val tree = CellTree(views, 2f)

  @Test
  fun aTextOpCarriesAllowFontScaling() {
    val ints = intArrayOf(1, 1, 1, 0, 0, 5, 1, 0, 0xff000000.toInt(), 400, 0, -1, 0, 0, 0, 0, 1)
    tree.apply(batch(ints, floatArrayOf(14f, 100f, 0f, 0f, 0f, 0f, 0f), first = true, strings = arrayOf("hello", "runs")))
    val spec = views.created[0].text
    assertEquals("hello", spec?.text)
    assertEquals("runs", spec?.runs)
    assertEquals(0, spec?.fontScaling)
  }

  @Test
  fun aTextOpCarriesItsInsetsInPx() {
    val ints = intArrayOf(1, 1, 1, 0, 0, 5, 1, 0, 0xff000000.toInt(), 400, 0, -1, 0, 0, 0, 1, -1)
    tree.apply(batch(ints, floatArrayOf(14f, 100f, 0f, 0f, 13f, 5f, 7f), first = true, strings = arrayOf("hello")))
    assertEquals(listOf(26f, 10f, 14f), views.created[0].insetPx)
  }
  @Test
  fun theRootFrameSetsBothSizes() {
    tree.apply(batch(intArrayOf(1, 1, 0, 0, 0, 3, 0), floatArrayOf(0f, 0f, 120f, 48f), first = true))
    assertEquals(240, tree.rootWidthPx)
    assertEquals(96, tree.rootHeightPx)
  }
}
