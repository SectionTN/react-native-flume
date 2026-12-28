package me.sectiontn.flume

import android.content.Context
import android.os.Bundle
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import com.facebook.react.R
import com.facebook.react.uimanager.ReactAccessibilityDelegate.AccessibilityRole
import com.facebook.react.uimanager.ReactAccessibilityDelegate.Companion.setRole

// What a cell tells a screen reader and a test about a view, besides its label. The state is packed as in cpp/core/Node.h.
data class CellAccess(val testId: String?, val role: String?, val hint: String?, val state: Int, val accessible: Int, val hidden: Boolean = false) {
  val saysMore get() = testId != null || role != null || hint != null || state != 0
  val disabled get() = isTrue(0)
  val selected get() = isTrue(1)
  // Null without one, and for a mixed one, which is said in words.
  val checked: Boolean? get() = if (at(2) == 0 || mixed) null else at(2) == 2
  val mixed get() = at(2) == 3
  val busy get() = isTrue(3)
  val expanded: Boolean? get() = if (at(4) == 0) null else at(4) == 2

  private fun at(index: Int) = state shr (2 * index) and 3

  private fun isTrue(index: Int) = at(index) == 2

  // The states Android has no field for are words after the label, as React Native says them.
  fun described(label: String?, context: Context): String? {
    if (!mixed && !busy) return label
    return listOfNotNull(
      label,
      if (mixed) context.getString(R.string.state_mixed_description) else null,
      if (busy) context.getString(R.string.state_busy_description) else null,
    ).joinToString(", ")
  }
}

// Tells Android what React Native would tell it for the same props.
class CellAccessDelegate(private val access: CellAccess) : View.AccessibilityDelegate() {
  // A role nobody knows says nothing.
  private val role = access.role?.let { runCatching { AccessibilityRole.fromValue(it) }.getOrNull() }

  override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(host, info)
    // UiAutomator tools read a testID as the node's resource id, where React Native puts it too.
    access.testId?.let { info.viewIdResourceName = it }
    val node = AccessibilityNodeInfoCompat.wrap(info)
    if (role != null) setRole(node, role, host.context)
    access.hint?.let { node.tooltipText = it }
    if (access.selected) info.isSelected = true
    if (access.disabled) info.isEnabled = false
    access.checked?.let {
      info.isCheckable = true
      info.isChecked = it
    }
    access.expanded?.let {
      info.addAction(
        if (it) AccessibilityNodeInfo.AccessibilityAction.ACTION_COLLAPSE
        else AccessibilityNodeInfo.AccessibilityAction.ACTION_EXPAND,
      )
    }
  }

  // The app keeps the state, so both actions are a press.
  override fun performAccessibilityAction(host: View, action: Int, args: Bundle?): Boolean = when (action) {
    AccessibilityNodeInfo.ACTION_EXPAND, AccessibilityNodeInfo.ACTION_COLLAPSE -> host.performClick()
    else -> super.performAccessibilityAction(host, action, args)
  }
}
