package me.sectiontn.flume

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Outline
import android.graphics.Point
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.view.MotionEvent
import android.view.TouchDelegate
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.accessibility.AccessibilityEvent
import androidx.core.view.ViewCompat
import com.facebook.react.R
import com.facebook.react.bridge.ReadableMap
import java.util.WeakHashMap
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

// One holder's view tree, kept across binds and updated from the engine's op batches through CellTree.
class FlumeCellView(
  context: Context,
  private val measurer: FlumeTextMeasurer,
  private val natives: NativeViews,
  private val parts: RowParts,
  private val pinned: Boolean = false,
) : PressGroup(context), CellViews<View> {
  private val density = context.resources.displayMetrics.density
  private val tree = CellTree(this, density)
  private val transforms = CellTransform(density)
  var cellId = 0
  var horizontal = false

  var onImage: ((key: String, news: ImageNews) -> Unit)? = null
  var onNodeLayout: ((key: String, id: String, frame: FloatArray) -> Unit)? = null
  var onTextLines: ((key: String, id: String, lines: FloatArray) -> Unit)? = null

  // Rows are clickable only when the list has a press handler, so TalkBack and the keyboard see them right.
  var rowsPressable = false
    set(value) {
      field = value
      updateClickable()
    }

  // Without it, a finger that stays down on the cell or a pressable in it still gives a click when it lets go.
  var takesLongPress = false
    set(value) {
      field = value
      updateClickable()
    }
  var pressesById = false

  private var rowTakesLong = true

  private fun updateClickable() {
    val takes = rowsPressable && (!pressesById || rowPressId != null)
    isClickable = takes
    isLongClickable = takes && rowTakesLong && takesLongPress
  }

  // The root's box, background and border: drawn in its Yoga frame, which can be smaller than the cell.
  private var rootPaint: Drawable? = null

  init {
    outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: Outline) {
        val paint = rootPaint
        if (paint != null) {
          paint.getOutline(outline)
        } else {
          outline.setRect(0, 0, view.width, view.height)
          outline.alpha = 0f
        }
      }
    }
    // The listeners of a press made the cell clickable, and rowsPressable decides that.
    isClickable = false
    isLongClickable = false
  }

  override val root: View
    get() = this

  val rootWidthPx: Int get() = tree.rootWidthPx
  val rootHeightPx: Int get() = tree.rootHeightPx

  // A list's own cell, which can stretch to its grid row. The pinned copy and the measuring holder keep 0.
  var storeId = 0
    private set
  private var rowIndex = -1
  private var rowKey: String? = null

  // Before the batch of the row, during which an image from the memory is there already.
  fun showRow(storeId: Int, index: Int) {
    this.storeId = storeId
    rowIndex = index
    rowKey = null
    frames.clear()
  }

  // Asked for only by a row that something listens to, while its index is the bound one.
  private fun keyOfRow(): String = rowKey ?: FlumeJni.keyAt(storeId, rowIndex).also { rowKey = it }
  private var naturalHeightPx = 0
  private var naturalHeightDp = 0f
  private var stretchedPx = 0

  // Its own length along the axis, not the grid row's it stretches to, which is what the offset model holds.
  fun naturalLengthPx(horizontal: Boolean): Int = if (horizontal) tree.rootWidthPx else naturalHeightPx

  fun exactLengthPx(horizontal: Boolean): Float =
    LengthFeed.exactPx(if (horizontal) tree.rawWidthDp else naturalHeightDp, density, naturalLengthPx(horizontal))

  // A bind lays the root out at its own height, so the next measure stretches it again.
  fun apply(batch: FlumeBatch) {
    moves.bound()
    tree.apply(batch)
    naturalHeightPx = tree.rootHeightPx
    naturalHeightDp = tree.rawHeightDp
    stretchedPx = 0
    requestLayout()
  }

  // The row's own box is this view's, whose size is the list's to set, so only what it draws moves.
  private val moves = BoxMoves(object : BoxMoves.Boxes<View> {
    override fun placed(block: (view: View, edges: IntArray) -> Unit) {
      tree.frames { view, left, top, width, height -> block(view, intArrayOf(left, top, left + width, top + height)) }
      block(this@FlumeCellView, intArrayOf(0, 0, tree.rootWidthPx, tree.rootHeightPx))
    }

    override fun leads(side: Int) = (side % 2 == 0) == horizontal

    override fun draw(view: View, edges: IntArray) {
      if (view === this@FlumeCellView) return drawRootAt(edges[2], edges[3])
      // A layout, so an image, a native view and a React part fill the box on the way too.
      view.layout(edges[0], edges[1], edges[2], edges[3])
      transforms.place(view)
      if (view is FlumePartBox) cutOnTheWay(view, edges)
    }
  })

  // React has drawn a part at its new size already, which would cover the rows after it.
  private fun cutOnTheWay(part: FlumePartBox, edges: IntArray) {
    val arrived = moves.placeOf(part)?.contentEquals(edges) != false
    part.clipBounds = if (arrived) null else Rect(0, 0, part.width, part.height)
  }

  // Around a layout that can change the row: noted before it, held after it. A ride of 0 is a row with nothing to move.
  fun noteBoxes() {
    if (isLaidOut) moves.note()
  }

  fun holdBoxes(moved: Boolean): Int = moves.hold(moved)

  fun moveBoxes(ride: Int, at: Float) = moves.step(ride, at)

  fun endBoxes(ride: Int) = moves.end(ride)

  fun endBoxes() = moves.end()

  // Where a view in the row is once its boxes have arrived.
  fun placeIn(view: View): Point {
    val place = Point()
    var at = view
    while (at !== this) {
      val edges = moves.placeOf(at)
      place.offset(edges?.get(0) ?: at.left, edges?.get(1) ?: at.top)
      at = at.parent as? View ?: break
    }
    return place
  }

  private fun stretchTo(targetPx: Int) {
    if (storeId == 0 || targetPx == stretchedPx) return
    val batch = FlumeJni.relayout(storeId, cellId, if (targetPx > 0) targetPx / density else Float.NaN) ?: return
    tree.apply(batch)
    stretchedPx = targetPx
    showParts()
  }

  private var boxes = 0
  private var partKey: String? = null
  private var partIndex = -1
  val hasParts: Boolean get() = boxes > 0

  // After a bind, with the row it shows now.
  fun bindParts(key: String, index: Int) {
    partKey = key
    partIndex = index
    showParts()
  }

  private fun showParts() {
    val key = partKey ?: return
    if (hasParts) tree.frames { view, _, _, width, height -> (view as? FlumePartBox)?.let { parts.show(it, key, partIndex, width / density, height / density, pinned) } }
  }

  fun moveParts(index: Int) {
    if (!hasParts || index < 0) return
    partIndex = index
    showParts()
  }

  // Out of the list, so React can let go of them. The next bind asks again.
  fun releaseParts() {
    partKey = null
    if (hasParts) eachPart { parts.release(it) }
  }

  // JS presses a control of a part past the part's box too, by its hitSlop, and the row must not take that press as well.
  private var pastBox = false

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      pastBox = hasParts && touchesPartPastItsBox(event.x, event.y)
      touchDelegate = if (pastBox) null else nearPressable(event.x.toInt(), event.y.toInt())
    }
    return pastBox || touchDelegate != null || super.onInterceptTouchEvent(event)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean = pastBox || super.onTouchEvent(event)

  private fun touchesPartPastItsBox(x: Float, y: Float): Boolean {
    var hit = false
    val place = Rect()
    eachPart { box ->
      place.set(0, 0, box.width, box.height)
      offsetDescendantRectToMyCoords(box, place)
      if (!place.contains(x.toInt(), y.toInt()) && box.touchesPart(x - place.left, y - place.top)) hit = true
    }
    return hit
  }

  fun eachPart(run: (FlumePartBox) -> Unit) = tree.frames { view, _, _, _, _ -> (view as? FlumePartBox)?.let(run) }

  override fun create(kind: Int): View = when (kind) {
    1 -> FlumeTextView(context).also { text ->
      text.onPress = { onPress?.invoke(it) }
      text.placeOf = { id -> placeOf?.invoke(id, text) }
      text.takesLongPress = { takesLongPress }
    }
    2 -> FlumeImages.create(context)
    3 -> FlumePressable(context).also { pressable ->
      pressable.onPress = { onPress?.invoke(it) }
      pressable.placeOf = { id, pressed -> placeOf?.invoke(id, pressed) }
      pressable.listTakesLong = { takesLongPress }
    }
    4 -> natives.create(context)
    5 -> parts.create(context).also { boxes++ }
    else -> FlumeGroup(context)
  }

  override fun add(parent: View, child: View, index: Int) {
    val group = parent as? ViewGroup ?: return
    if (group is FlumePartBox) group.addStandIn(child, index) else group.addView(child, min(index, group.childCount))
  }

  override fun remove(parent: View, child: View) {
    (parent as? ViewGroup)?.removeView(child)
    transforms.forget(child)
    (child as? FlumeNativeView)?.let { natives.drop(it) }
    (child as? FlumePartBox)?.let { dropPart(it) }
  }

  private fun dropPart(box: FlumePartBox) {
    parts.drop(box)
    boxes--
  }

  override fun move(parent: View, child: View, index: Int) {
    val group = parent as? ViewGroup ?: return
    group.removeView(child)
    if (group is FlumePartBox) group.addStandIn(child, index) else group.addView(child, min(index, group.childCount))
  }

  // The row's own view stays, so it lets go of the last row's look and words too.
  override fun removeAll() {
    dropNativeViews()
    removeAllViews()
    transforms.forgetAll()
    viewStyle(this, 0, 0, 1f, FloatArray(4), 0f, 0f)
    clips = false
    accessibility(this, null, CellAccess(null, null, null, 0, -1))
  }

  fun dropNativeViews() = dropIn(this)

  private fun dropIn(group: ViewGroup) {
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i)
      if (child is FlumePartBox) dropPart(child)
      if (child is FlumeNativeView) natives.drop(child) else if (child is FlumeGroup) dropIn(child)
    }
  }

  override fun viewStyle(view: View, backgroundColor: Int, borderColor: Int, opacity: Float, radiiPx: FloatArray, borderWidthPx: Float, elevationPx: Float) {
    val drawn = backgroundColor != 0 || borderWidthPx > 0f || radiiPx.any { it > 0f }
    val paint = if (drawn) shape(radiiPx, borderWidthPx, borderColor).apply { setColor(backgroundColor) } else null
    if (view === this) {
      rootPaint = paint
      placeRootPaint()
      invalidate()
    } else {
      view.background = paint
      if (view is FlumeNativeView) {
        view.clipTo(radiiPx)
        // Over the native view, which fills the box, as a layer's border is on iOS. A stroke's radius is its middle's.
        val middles = FloatArray(4) { max(0f, radiiPx[it] - borderWidthPx / 2) }
        view.foreground = if (borderWidthPx > 0f) shape(middles, borderWidthPx, borderColor) else null
      }
    }
    (view as? FlumeGroup)?.edge(radiiPx, FloatArray(4) { borderWidthPx.roundToInt().toFloat() })
    view.elevation = elevationPx
    view.alpha = opacity
    if (view === this) rowOpacity = opacity
    (view as? FlumePressable)?.baseOpacity = opacity
  }

  override fun clip(view: View, clips: Boolean) {
    (view as? FlumeGroup)?.clips = clips
  }

  override fun transform(view: View, matrix: FloatArray) = transforms.apply(view, matrix)

  override fun sides(view: View, colors: IntArray, widthsPx: FloatArray, radiiPx: FloatArray) {
    (view as? FlumeGroup)?.edge(radiiPx, SideBorders.whole(widthsPx))
    if (view === this) {
      rootPaint = SideBorders(rootPaint, colors, widthsPx, radiiPx)
      placeRootPaint()
      invalidate()
    } else if (view is FlumeNativeView) {
      view.foreground = SideBorders(null, colors, widthsPx, radiiPx)
    } else {
      view.background = SideBorders(view.background, colors, widthsPx, radiiPx)
    }
  }

  private fun shape(radiiPx: FloatArray, borderWidthPx: Float, borderColor: Int) = GradientDrawable().apply {
    // Before Android 13 a view can clip to the outline of one radius, and not to that of a list, even of equal ones.
    if (radiiPx.all { it == radiiPx[0] }) cornerRadius = radiiPx[0] else cornerRadii = cornersOf(radiiPx)
    if (borderWidthPx > 0f) setStroke(borderWidthPx.roundToInt(), borderColor)
  }

  override fun text(view: View, spec: TextSpec, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float) {
    (view as? FlumeTextView)?.let {
      it.set(measurer.layoutFor(spec), spec.side, color, insetLeftPx, insetTopPx, insetRightPx)
      it.words = spec.text
    }
  }

  override fun textPlace(view: View, place: Int, insetBottomPx: Float) {
    (view as? FlumeTextView)?.place(place, insetBottomPx)
  }

  override fun image(view: View, spec: ImageSpec) {
    val tell = onImage.takeIf { spec.id != null }
    val key = if (tell == null) "" else keyOfRow()
    (view as? FlumeImageView)?.let { image -> FlumeImages.bind(image, spec) { tell?.invoke(key, it) } }
  }

  // The frames of the views in the row that something listens to. A grid stretches the row after its bind, so they wait for that.
  private val frames = LinkedHashMap<String, FloatArray>()

  override fun layout(id: String, frame: FloatArray) {
    if (onNodeLayout == null) return
    keyOfRow()
    frames[id] = frame
  }

  private fun tellFrames() {
    if (frames.isEmpty()) return
    val key = keyOfRow()
    frames.forEach { (id, frame) -> onNodeLayout?.invoke(key, id, frame) }
    frames.clear()
  }

  override fun textLinks(view: View, links: List<TextLink>) {
    (view as? FlumeTextView)?.links = links
  }

  override fun textLines(id: String, lines: FloatArray) {
    onTextLines?.invoke(keyOfRow(), id, lines)
  }

  override fun imageInsets(view: View, leftPx: Float, topPx: Float, rightPx: Float, bottomPx: Float) {
    (view as? FlumeImageView)?.setInsets(leftPx.roundToInt(), topPx.roundToInt(), rightPx.roundToInt(), bottomPx.roundToInt())
  }

  // Of a cell.pressable that is the row itself, whose presses this view takes.
  private var rowPressId: String? = null
  private var rowPressedOpacity = 1f
  private var rowOpacity = 1f

  override val pressedId: String? get() = rowPressId
  override val takesLongNow: Boolean get() = isLongClickable

  override fun drawableStateChanged() {
    super.drawableStateChanged()
    if (rowPressId != null) alpha = if (isPressed) rowOpacity * rowPressedOpacity else rowOpacity
  }

  override fun pressable(view: View, id: String, pressedOpacity: Float, slop: Rect, ripple: CellRipple?, takesLong: Boolean, silent: Boolean) {
    (view as? PressGroup)?.let {
      // The finger is on what it showed before.
      if (id != (if (it === this) rowPressId.orEmpty() else (it as FlumePressable).pressId)) it.endPress()
      it.ripple(ripple)
      it.rules = PressRules.usual(density)
    }
    view.isSoundEffectsEnabled = !silent
    if (view === this) {
      rowPressId = id.ifEmpty { null }
      rowTakesLong = takesLong
      updateClickable()
      rowPressedOpacity = pressedOpacity
    }
    (view as? FlumePressable)?.let {
      it.pressId = id
      it.pressedOpacity = pressedOpacity
      it.slop = slop
      it.isLongClickable = takesLong
    }
  }

  override fun pressRules(view: View, link: Int, rules: PressRules) {
    if (view is FlumeTextView) view.linkRules[link] = rules else (view as? PressGroup)?.rules = rules
  }

  override fun native(view: View, name: String, props: ReadableMap) {
    (view as? FlumeNativeView)?.show(name, props)
  }

  override fun part(view: View, part: Int) {
    (view as? FlumePartBox)?.part = part
  }

  override fun accessibility(view: View, label: String?, access: CellAccess) {
    if (view is FlumeTextView) view.say(label, access) else view.contentDescription = access.described(label, context)
    view.importantForAccessibility = if (access.hidden) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else when (access.accessible) {
      1 -> View.IMPORTANT_FOR_ACCESSIBILITY_YES
      0 -> View.IMPORTANT_FOR_ACCESSIBILITY_NO
      // Android leaves out a view inside the row that says something and takes no touch, unless it is told.
      else -> if (view !== this && (access.saysMore || view.contentDescription != null)) View.IMPORTANT_FOR_ACCESSIBILITY_YES
      else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    }
    // As one stop with what is inside it, as accessible means in React Native. RecyclerView makes a row one, and a pinned copy is outside it.
    ViewCompat.setScreenReaderFocusable(view, access.accessible == 1 || (pinned && view === this && access.accessible == -1))
    // RecyclerView goes on asking the last delegate a row's own view had, so that one is replaced and never taken away.
    // A text sets its own, as its links can be stops too.
    if (view !is FlumeTextView) view.accessibilityDelegate = if (access.saysMore || view === this) CellAccessDelegate(access) else null
    announce(view, access)
  }

  // The state of each view that has one.
  private val states = WeakHashMap<View, CellAccess>()

  // TalkBack says the new state of the view it is on after an event, which React Native sends too.
  @Suppress("DEPRECATION")
  private fun announce(view: View, access: CellAccess) {
    val before = if (access.state == 0) states.remove(view) else states.put(view, access)
    if (before == null || before.state == access.state || !view.isAccessibilityFocused) return
    if (before.selected && !access.selected) {
      view.announceForAccessibility(context.getString(R.string.state_unselected_description))
    }
    view.sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_CLICKED)
  }

  // The row behind a pinned copy would answer a finger that explores the screen.
  override fun onHoverEvent(event: MotionEvent): Boolean = super.onHoverEvent(event) || pinned

  // Before it shows another row, or none.
  fun endPresses() {
    endPress()
    tree.frames { view, _, _, _, _ ->
      (view as? PressGroup)?.endPress()
      (view as? FlumeTextView)?.endPress()
    }
  }

  fun hasPressableAt(x: Int, y: Int): Boolean = findPressable(this, x, y) || nearPressable(x, y) != null

  // Hands the touch to a pressable that takes it by its hitSlop or is drawn past the box it is in, where Android stops looking.
  // The last drawn comes first.
  private fun nearPressable(x: Int, y: Int): TouchDelegate? {
    var near: TouchDelegate? = null
    if (findPressable(this, x, y)) return null
    tree.frames { view, _, _, _, _ ->
      val slop = (view as? FlumePressable)?.slop ?: return@frames
      val at = pointIn(view, x, y) ?: return@frames
      if (at[0] < -slop.left || at[0] >= view.width + slop.right || at[1] < -slop.top || at[1] >= view.height + slop.bottom) return@frames
      val reach = RectF(-slop.left.toFloat(), -slop.top.toFloat(), (view.width + slop.right).toFloat(), (view.height + slop.bottom).toFloat())
      CellTransform.toAncestor(view, this, reach)
      near = NearTouch(Rect().also { reach.roundOut(it) }, view, this)
    }
    return near
  }

  // Android's own puts the finger in the middle of the view.
  private class NearTouch(reach: Rect, private val view: View, private val cell: View) : TouchDelegate(reach, view) {
    override fun onTouchEvent(event: MotionEvent): Boolean {
      val at = floatArrayOf(event.x, event.y)
      if (!CellTransform.into(view, cell, at)) return false
      val own = MotionEvent.obtain(event)
      own.setLocation(at[0], at[1])
      return view.dispatchTouchEvent(own).also { own.recycle() }
    }
  }

  // A point of this cell in the space of a view in it, or null when a view on the way is drawn at no size or cuts it off.
  private fun pointIn(view: View, x: Int, y: Int): FloatArray? {
    val parent = view.parent as? View ?: return null
    val at = if (parent === this) floatArrayOf(x.toFloat(), y.toFloat()) else pointIn(parent, x, y) ?: return null
    if (parent is FlumeGroup && parent.clips && (at[0] < 0 || at[0] >= parent.width || at[1] < 0 || at[1] >= parent.height)) return null
    return at.takeIf { CellTransform.into(view, it) }
  }

  private fun findPressable(group: ViewGroup, x: Int, y: Int): Boolean {
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i)
      val at = floatArrayOf(x.toFloat(), y.toFloat())
      if (!CellTransform.into(child, at)) continue
      if (at[0] < 0 || at[0] >= child.width || at[1] < 0 || at[1] >= child.height) continue
      if (child is FlumePressable) return true
      if (child is FlumeTextView && child.hasLinkAt(at[0], at[1])) return true
      if (child is FlumePartBox && child.touchesPart(at[0], at[1])) return true
      if (child is ViewGroup && findPressable(child, at[0].toInt(), at[1].toInt())) return true
    }
    return false
  }

  // GridLayoutManager measures a row's shorter cells again at the row's height, exactly, and they stretch to it.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    if (horizontal) {
      setMeasuredDimension(tree.rootWidthPx, MeasureSpec.getSize(heightMeasureSpec))
      return
    }
    val exact = MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY
    stretchTo(CellStretch.target(exact, MeasureSpec.getSize(heightMeasureSpec), naturalHeightPx))
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), if (stretchedPx > 0) stretchedPx else naturalHeightPx)
  }

  // Every descendant is placed here from its Yoga frame; FlumeGroup containers do no layout of their own.
  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    // The tallest cell of a row skips the exact pass, so its final height decides whether it stays stretched.
    if (!horizontal) stretchTo(CellStretch.target(true, b - t, naturalHeightPx))
    tree.frames { view, left, top, width, height ->
      view.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
      view.layout(left, top, left + width, top + height)
      transforms.place(view)
      (view as? FlumeNativeView)?.placeIfDue()
    }
    placeRootPaint()
    moves.afterLayout()
    tellFrames()
  }

  // A grid tile with its own height or width paints that box inside a longer row or a wider column, as React Native.
  private fun placeRootPaint() = drawRootAt(tree.rootWidthPx, tree.rootHeightPx)

  private var drawnWidthPx = 0
  private var drawnHeightPx = 0
  private var turnsElsewhere = false

  private fun drawRootAt(widthPx: Int, heightPx: Int) {
    if (drawnWidthPx != widthPx || drawnHeightPx != heightPx) invalidate()
    drawnWidthPx = widthPx
    drawnHeightPx = heightPx
    val bounds = rootPaint?.bounds
    if (bounds != null && (bounds.right != widthPx || bounds.bottom != heightPx)) rootPaint?.setBounds(0, 0, widthPx, heightPx)
    invalidateOutline()
    turnAt(widthPx - tree.rootWidthPx)
  }

  // A row of a mirrored list is turned around its middle, which is the middle of what it draws while its width changes.
  private fun turnAt(widerPx: Int) {
    if (scaleX >= 0 || (widerPx == 0 && !turnsElsewhere)) return
    turnsElsewhere = true
    pivotX = (width + widerPx) / 2f
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    // A pivot that was set once no longer follows the size.
    if (turnsElsewhere) pivotX = w / 2f
  }

  override fun box() = RectF(0f, 0f, drawnWidthPx.toFloat(), drawnHeightPx.toFloat())

  override fun dispatchDraw(canvas: Canvas) {
    rootPaint?.draw(canvas)
    super.dispatchDraw(canvas)
  }
}

// The radii as Android takes them, x and y of each corner.
fun cornersOf(radiiPx: FloatArray): FloatArray = FloatArray(8) { radiiPx[it / 2] }

// The length a cell's root is laid out at: a longer exact spec stretches it, anything else gives its own, as 0.
object CellStretch {
  fun target(exact: Boolean, specPx: Int, naturalPx: Int): Int = if (exact && specPx > naturalPx) specPx else 0
}
