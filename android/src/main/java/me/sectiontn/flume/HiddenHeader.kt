package me.sectiontn.flume

import kotlin.math.abs

// How far the pinned headers are out of view, in px. They leave with the rows as the list scrolls down and come back as it
// scrolls up, as FlatList's do.
class HiddenHeader {
  var hiddenPx = 0
    private set

  // The user's scroll, down when positive. fromStartPx is how far the list is from its start now, and lengthPx is what the
  // pinned headers cover when all of them show.
  fun scrolled(deltaPx: Int, fromStartPx: Int, lengthPx: Int) = set(hiddenPx + deltaPx, fromStartPx, lengthPx)

  // A scroll the app asked for, which lands its row under the headers, so they come back on the way.
  fun moved(deltaPx: Int, fromStartPx: Int, lengthPx: Int) = set(hiddenPx - abs(deltaPx), fromStartPx, lengthPx)

  fun show() {
    hiddenPx = 0
  }

  // In its place at the start of the list, a header is never hidden.
  private fun set(px: Int, fromStartPx: Int, lengthPx: Int) {
    hiddenPx = px.coerceIn(0, minOf(lengthPx, fromStartPx).coerceAtLeast(0))
  }
}
