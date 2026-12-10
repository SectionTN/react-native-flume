package me.sectiontn.flume

import android.content.Context
import com.facebook.proguard.annotations.DoNotStrip

// Makes text measurers for rows measured on the JS thread, since a list's own stays on the UI thread.
@DoNotStrip
class FlumeMeasurers(private val context: Context) {
  @DoNotStrip fun create(): FlumeTextMeasurer = FlumeTextMeasurer(context)

  @DoNotStrip fun density(): Float = context.resources.displayMetrics.density
}
