package me.sectiontn.flume

import android.view.View
import com.facebook.react.bridge.UIManager
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.ViewManagerRegistry
import com.facebook.react.uimanager.common.UIManagerType
import java.lang.ref.WeakReference
import java.lang.reflect.Field

// The view managers of the app's libraries. React Native has no public way to them, so this reads its private field.
object ViewManagers {
  // A reload makes another UIManager, with managers of its own.
  private var source = WeakReference<UIManager>(null)
  private var registry: ViewManagerRegistry? = null
  private val found = HashMap<String, ViewManager<View, *>>()

  // Once per message until a reload, or every row and every bind would repeat it.
  val reported = HashSet<String>()

  // Names whose view a wrong prop broke while it was made.
  val startsBare = HashSet<String>()

  // Throws when no library registered a view under the name. Expo Modules registers its views under a prefix.
  @Suppress("UNCHECKED_CAST")
  fun get(context: ThemedReactContext, name: String): ViewManager<View, *> {
    val registry = registryOf(context)
    return found.getOrPut(name) {
      try {
        registry.get(name)
      } catch (e: IllegalViewOperationException) {
        registry.get("ViewManagerAdapter_$name")
      } as ViewManager<View, *>
    }
  }

  private fun registryOf(context: ThemedReactContext): ViewManagerRegistry {
    val manager = checkNotNull(UIManagerHelper.getUIManager(context, UIManagerType.FABRIC)) { "React Native has no UIManager" }
    registry?.let { if (source.get() === manager) return it }
    val field = checkNotNull(fieldOf(manager.javaClass, ViewManagerRegistry::class.java)) { "this version of React Native keeps its view managers elsewhere" }
    field.isAccessible = true
    val current = field.get(manager) as ViewManagerRegistry
    source = WeakReference(manager)
    registry = current
    found.clear()
    reported.clear()
    startsBare.clear()
    return current
  }

  // By its type, since a private field can get another name in any release.
  fun fieldOf(owner: Class<*>, type: Class<*>): Field? =
    generateSequence(owner) { it.superclass }.flatMap { it.declaredFields.asSequence() }.firstOrNull { it.type == type }
}
