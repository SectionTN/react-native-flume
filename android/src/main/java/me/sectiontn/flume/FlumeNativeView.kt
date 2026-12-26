package me.sectiontn.flume

import android.content.Context
import android.graphics.Canvas
import android.graphics.Path
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.ReactStylesDiffMap
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.util.RNLog
import java.util.Collections
import java.util.WeakHashMap

// The native views in one list's worklet rows, dropped together with the list.
class NativeViews {
  private val live: MutableSet<FlumeNativeView> = Collections.newSetFromMap(WeakHashMap())
  private var dropped = false

  // A list that still moves after React dropped it gets empty boxes, since nothing would drop their views.
  fun create(context: Context): FlumeNativeView = FlumeNativeView(context).also { if (dropped) it.drop() else live += it }

  fun drop(view: FlumeNativeView) {
    if (live.remove(view)) view.drop()
  }

  fun dropAll() {
    dropped = true
    live.toList().forEach { drop(it) }
  }
}

// The box of a cell.native: a view manager makes the view inside it, without React. The core gives a box one name for life.
class FlumeNativeView(context: Context) : FlumeGroup(context) {
  private var manager: ViewManager<View, *>? = null
  private var view: View? = null
  private var closed = false
  private var placed = false
  private var due = false
  private var corners: FloatArray? = null  // of a box whose corners differ
  private val clip = Path()
  private val placeAgain = Runnable {
    due = false
    place()
  }

  init {
    descendantFocusability = FOCUS_BLOCK_DESCENDANTS
  }

  fun show(name: String, props: ReadableMap) {
    if (closed) return
    val shown = view
    if (shown == null) create(name, props) else update(name, shown, props)
  }

  private fun create(name: String, props: ReadableMap) {
    try {
      val context = context as ThemedReactContext
      val found = try {
        ViewManagers.get(context, name)
      } catch (e: IllegalViewOperationException) {
        closed = true
        report("cell.native found no native view called \"$name\". Check the name, and that the library is installed.")
        return
      }
      manager = found
      val made = make(name, found, context, props)
      view = made
      // A manager that reuses its dropped views can hand back one that is still in its old box.
      (made.parent as? ViewGroup)?.removeView(made)
      addView(made)
    } catch (e: Exception) {
      closed = true
      report("cell.native could not show \"$name\": ${e.message}")
    }
  }

  // With its props, as React Native makes it. A bad one loses the view it was made for, so later ones start bare.
  private fun make(name: String, manager: ViewManager<View, *>, context: ThemedReactContext, props: ReadableMap): View {
    if (ViewManagers.startsBare.contains(name)) return ViewManagerCalls.create(manager, context, null).also { update(name, it, props) }
    return try {
      ViewManagerCalls.create(manager, context, ReactStylesDiffMap(props))
    } catch (e: Exception) {
      ViewManagers.startsBare += name
      make(name, manager, context, props)
    }
  }

  private fun update(name: String, view: View, props: ReadableMap) {
    if (refusal(view, props) != null) updateEach(name, view, props)
  }

  private fun refusal(view: View, props: ReadableMap): Exception? = try {
    manager?.updateProperties(view, ReactStylesDiffMap(props))
    null
  } catch (e: Exception) {
    e
  }

  // Twice, since a manager can refuse a good prop until another one is set. What it still refuses goes back to the default.
  private fun updateEach(name: String, view: View, props: ReadableMap) {
    val keys = ArrayList<String>()
    props.keySetIterator().let { while (it.hasNextKey()) keys += it.nextKey() }
    for (key in keys.filter { refusal(view, only(props, it)) != null }) {
      val reason = refusal(view, only(props, key)) ?: continue
      report("cell.native left out the prop \"$key\" of \"$name\": ${reason.message}")
      refusal(view, JavaOnlyMap().apply { putNull(key) })
    }
  }

  private fun only(props: ReadableMap, key: String) = JavaOnlyMap().apply {
    when (props.getType(key)) {
      ReadableType.Null -> putNull(key)
      ReadableType.Boolean -> putBoolean(key, props.getBoolean(key))
      ReadableType.Number -> putDouble(key, props.getDouble(key))
      ReadableType.String -> putString(key, props.getString(key))
      ReadableType.Map -> putMap(key, props.getMap(key))
      ReadableType.Array -> putArray(key, props.getArray(key))
    }
  }

  // The view stays on screen, since a list can still be animating away when React drops it.
  fun drop() {
    closed = true
    val shown = view ?: return
    removeCallbacks(placeAgain)
    manager?.onDropViewInstance(shown)
    view = null
    manager = null
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    placed = true
    place()
  }

  // A row that comes back at its old size skips onLayout, and the posted one would run a frame late.
  fun placeIfDue() {
    if (!due) return
    removeCallbacks(placeAgain)
    placeAgain.run()
  }

  private fun place() {
    val shown = view ?: return
    shown.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY))
    shown.layout(0, 0, width, height)
  }

  // The view inside does not know the style's radii, so the box rounds it.
  fun clipTo(radiiPx: FloatArray) {
    val equal = radiiPx.all { it == radiiPx[0] }
    clipToOutline = equal && radiiPx[0] > 0f
    corners = if (equal) null else cornersOf(radiiPx)
    invalidate()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val radii = corners ?: return super.dispatchDraw(canvas)
    clip.rewind()
    clip.addRoundRect(0f, 0f, width.toFloat(), height.toFloat(), radii, Path.Direction.CW)
    val saved = canvas.save()
    canvas.clipPath(clip)
    super.dispatchDraw(canvas)
    canvas.restoreToCount(saved)
  }

  // The style sizes the box, so a view that asks for a layout gets it here and the list does not lay out again.
  override fun requestLayout() {
    if (!placed) {
      super.requestLayout()
    } else if (!due) {
      due = true
      post(placeAgain)
    }
  }

  // It sends no events, so a switch turned by a finger would keep that state in the next row. The row gets the touch.
  override fun dispatchTouchEvent(event: MotionEvent): Boolean = false

  override fun addChildrenForAccessibility(children: ArrayList<View>) = Unit

  private fun report(message: String) {
    if (ViewManagers.reported.add(message)) RNLog.w((context as? ThemedReactContext)?.reactApplicationContext, message)
  }
}
