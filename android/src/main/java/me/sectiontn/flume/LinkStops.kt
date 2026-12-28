package me.sectiontn.flume

import android.graphics.Rect
import android.os.Bundle
import android.view.View
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.customview.widget.ExploreByTouchHelper
import com.facebook.react.uimanager.ReactAccessibilityDelegate.AccessibilityRole
import com.facebook.react.uimanager.ReactAccessibilityDelegate.Companion.setRole

// Gives TalkBack the links inside a text as stops of their own, next to the text itself, as React Native's Text does.
class LinkStops(private val text: FlumeTextView) : ExploreByTouchHelper(text) {
  // What the text itself says.
  var said: CellAccessDelegate? = null

  override fun getVirtualViewAt(x: Float, y: Float): Int = text.linkInsideAt(x, y) ?: HOST_ID

  override fun getVisibleVirtualViews(ids: MutableList<Int>) {
    ids.addAll(text.linksInside)
  }

  override fun onPopulateNodeForVirtualView(id: Int, node: AccessibilityNodeInfoCompat) {
    // TalkBack can ask for the link it was on after the text has fewer. A node needs words and a place.
    if (id !in text.linksInside) {
      node.contentDescription = ""
      @Suppress("DEPRECATION")
      node.setBoundsInParent(Rect(0, 0, 1, 1))
      return
    }
    node.contentDescription = text.wordsOf(id)
    node.isClickable = true
    node.addAction(AccessibilityNodeInfoCompat.ACTION_CLICK)
    setRole(node, AccessibilityRole.LINK, text.context)
    @Suppress("DEPRECATION")
    node.setBoundsInParent(text.boundsOf(id))
  }

  override fun onPerformActionForVirtualView(id: Int, action: Int, arguments: Bundle?): Boolean {
    if (action != AccessibilityNodeInfoCompat.ACTION_CLICK || id !in text.linksInside) return false
    text.pressLink(id)
    return true
  }

  override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
    super.onInitializeAccessibilityNodeInfo(host, info)
    said?.onInitializeAccessibilityNodeInfo(host, info.unwrap())
  }
}
