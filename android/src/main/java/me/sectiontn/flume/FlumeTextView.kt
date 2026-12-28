package me.sectiontn.flume

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.text.Layout
import android.text.StaticLayout
import android.view.MotionEvent
import android.view.SoundEffectConstants
import android.view.View
import android.view.ViewConfiguration
import androidx.core.view.ViewCompat
import kotlin.math.floor
import kotlin.math.max

class FlumeTextView(context: Context) : View(context) {
  // A drawn text says nothing by itself. It reads as the cell's label, or as its words without one, and its state.
  var words: String? = null
    set(value) {
      field = value
      describe()
    }
  private var label: String? = null
  private var access: CellAccess? = null

  fun say(label: String?, access: CellAccess) {
    this.label = label
    this.access = access
    describe()
  }

  private fun describe() {
    val said = label ?: words
    contentDescription = access?.described(said, context) ?: said
    val more = access?.takeIf { it.saysMore }?.let { CellAccessDelegate(it) }
    if (links.none { !it.wholeBox }) {
      stops = null
      accessibilityDelegate = more
      return
    }
    // The same one as long as there are links, as it knows which of them has the focus.
    val current = stops ?: LinkStops(this).also {
      stops = it
      ViewCompat.setAccessibilityDelegate(this, it)
      // The helper made it focusable, and TalkBack would read the text a second time after its row.
      isFocusable = false
    }
    current.said = more
    current.invalidateRoot()
  }

  // The places in links of those that are not the text itself.
  val linksInside: List<Int> get() = links.indices.filter { !links[it].wholeBox }
  private var stops: LinkStops? = null

  // Not for a text that a screen reader skips, itself or with what is around it.
  override fun dispatchHoverEvent(event: MotionEvent): Boolean =
    (isImportantForAccessibility && stops?.dispatchHoverEvent(event) == true) || super.dispatchHoverEvent(event)

  fun linkInsideAt(x: Float, y: Float): Int? = linkAt(x, y)?.takeIf { !it.wholeBox }?.let { links.indexOf(it) }

  fun wordsOf(link: Int): CharSequence {
    val text = layout?.text ?: return ""
    val start = links[link].start.coerceAtMost(text.length)
    return text.subSequence(start, links[link].end.coerceIn(start, text.length))
  }

  // Of its first line.
  fun boundsOf(link: Int): Rect {
    val current = layout ?: return Rect(0, 0, 1, 1)
    val (start, end) = links[link]
    val line = current.getLineForOffset(start)
    val from = current.getPrimaryHorizontal(start)
    val to = when {
      end < current.getLineEnd(line) -> current.getPrimaryHorizontal(end)
      current.getParagraphDirection(line) == Layout.DIR_RIGHT_TO_LEFT -> current.getLineLeft(line)
      else -> current.getLineRight(line)
    }
    val left = insetLeft + (width - insetLeft - insetRight - current.width) * side
    val top = insetTop + floor(max(0f, height - insetTop - insetBottom - current.height) * place / 2)
    val bounds = Rect((left + minOf(from, to)).toInt(), (top + current.getLineTop(line)).toInt(), (left + maxOf(from, to)).toInt(), (top + current.getLineBottom(line)).toInt())
    // Android wants a place even for a link that has no words.
    if (bounds.isEmpty) bounds.set(0, 0, 1, 1)
    return bounds
  }

  fun pressLink(link: Int) {
    onPress?.invoke(links[link].id, PressKind.PRESS)
  }

  private var layout: StaticLayout? = null
  private var color = Color.BLACK
  private var insetLeft = 0f
  private var insetTop = 0f
  private var insetRight = 0f
  private var side = 0f

  // The insets are the text node's padding plus border, in whole pixels as in <Text>. Yoga's frame is the border box.
  fun set(layout: StaticLayout, side: Float, color: Int, insetLeftPx: Float, insetTopPx: Float, insetRightPx: Float) {
    this.layout = layout
    this.side = side
    this.color = color
    insetLeft = floor(insetLeftPx)
    insetTop = floor(insetTopPx)
    insetRight = floor(insetRightPx)
    invalidate()
  }

  private var place = 0
  private var insetBottom = 0f

  // Where the text sits in a box taller than it: the top, the middle or the bottom.
  fun place(place: Int, insetBottomPx: Float) {
    this.place = place
    insetBottom = floor(insetBottomPx)
    invalidate()
  }

  // Its links are pressed by themselves, and a touch anywhere else goes to what is around the text.
  var links: List<TextLink> = emptyList()
    set(value) {
      // The words before a pressed link can change under the finger. Without that link the touch is over.
      val same = value.firstOrNull { it.id == pressed?.id }
      if (same == null) letGo()
      field = value
      if (same != null) pressed = same
      describe()
    }
  var onPress: ((id: String, kind: PressKind) -> Unit)? = null
  var takesLongPress: () -> Boolean = { false }
  private var pressed: TextLink? = null
  private var on = false
  private var held = false
  private val hold = Runnable {
    val link = pressed ?: return@Runnable
    held = true
    onPress?.invoke(link.id, PressKind.LONG)
  }

  private fun linkAt(x: Float, y: Float): TextLink? = if (links.isEmpty()) null else TextLink.over(links, letterAt(x, y))

  // Whether a finger is still on a link, also over another one inside it.
  private fun TextLink.holds(x: Float, y: Float): Boolean {
    if (wholeBox) return x >= 0 && x < width && y >= 0 && y < height
    val letter = letterAt(x, y) ?: return false
    return letter >= start && letter < end
  }

  // The letter under a point, null past the end of its line. Its place is the one onDraw gives the text.
  private fun letterAt(x: Float, y: Float): Int? {
    val current = layout ?: return null
    val atX = x - insetLeft - (width - insetLeft - insetRight - current.width) * side
    val atY = y - insetTop - floor(max(0f, height - insetTop - insetBottom - current.height) * place / 2)
    if (atY < 0 || atY >= current.height) return null
    val line = current.getLineForVertical(atY.toInt())
    if (atX < current.getLineLeft(line) || atX > current.getLineRight(line)) return null
    // The nearest place for a cursor, which can be on the other side of the letter.
    val near = current.getOffsetForHorizontal(line, atX)
    val before = near > current.getLineStart(line) && (atX < current.getPrimaryHorizontal(near)) != current.isRtlCharAt(near - 1)
    return if (before) near - 1 else near
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        val link = linkAt(event.x, event.y) ?: return super.onTouchEvent(event)
        pressed = link
        held = false
        tell(true)
        if (link.takesLong && takesLongPress()) postDelayed(hold, ViewConfiguration.getLongPressTimeout().toLong())
      }
      MotionEvent.ACTION_MOVE -> {
        val link = pressed ?: return super.onTouchEvent(event)
        tell(link.holds(event.x, event.y))
        if (!on) removeCallbacks(hold)
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
        val link = pressed ?: return super.onTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_UP && on && !held) {
          if (!link.silent) playSoundEffect(SoundEffectConstants.CLICK)
          onPress?.invoke(link.id, PressKind.PRESS)
        }
        // The press before its Out, as a pressable tells it.
        letGo()
      }
    }
    return true
  }

  private fun tell(now: Boolean) {
    val link = pressed ?: return
    if (on == now) return
    on = now
    onPress?.invoke(link.id, if (now) PressKind.IN else PressKind.OUT)
  }

  private fun letGo() {
    removeCallbacks(hold)
    tell(false)
    pressed = null
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    letGo()
  }

  fun hasLinkAt(x: Float, y: Float): Boolean = linkAt(x, y) != null

  override fun onDraw(canvas: Canvas) {
    // Its box cuts a text, as React Native's does, and the box around it does not.
    canvas.clipRect(0, 0, width, height)
    val current = layout ?: return
    current.paint.color = color
    canvas.save()
    // The text is laid out in the width its row offered, and this view is only as wide as the text.
    val unused = width - insetLeft - insetRight - current.width
    val below = max(0f, height - insetTop - insetBottom - current.height)
    canvas.translate(insetLeft + unused * side, insetTop + floor(below * place / 2))
    current.draw(canvas)
    canvas.restore()
  }
}
