package me.sectiontn.flume

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.roundToInt

// The boxes of a row on their way to new places, edge by edge. An edge with a new place starts from where it is drawn, and one that
// keeps its place goes on as it was, as RecyclerView does with its rows. So a row and the rows after it stay together.
class BoxMoves<V : Any>(private val boxes: Boxes<V>) {
  // Edges are left, top, right and bottom in the parent's pixels.
  interface Boxes<V : Any> {
    // Each box at the place of the last layout.
    fun placed(block: (view: V, edges: IntArray) -> Unit)

    fun draw(view: V, edges: IntArray)

    // Whether the rows after this one move with that edge, so it needs the curve RecyclerView gives them.
    fun leads(side: Int): Boolean
  }

  // Ride 0 is an edge at its place.
  private class Way(val to: IntArray) {
    val from = FloatArray(4) { to[it].toFloat() }
    val rides = IntArray(4)
  }

  private var ways = HashMap<V, Way>()
  private val parts = HashMap<Int, Float>()
  private var lastRide = 0
  private var noted = false

  // Before a layout that can change the row.
  fun note() {
    val now = HashMap<V, Way>()
    boxes.placed { view, edges -> now[view] = ways[view] ?: Way(edges) }
    ways = now
    noted = true
  }

  // After it: the ride of the edges that set off, or 0. A row that moved takes the edges on their way along, as RecyclerView
  // starts it again with the rows after it.
  fun hold(moved: Boolean): Int {
    if (!noted) return 0
    noted = false
    val ride = ++lastRide
    var goes = false
    val now = HashMap<V, Way>()
    boxes.placed { view, edges ->
      val was = ways[view] ?: return@placed
      val way = Way(edges)
      for (side in 0..3) {
        if (edges[side] == was.to[side] && (was.rides[side] == 0 || !moved)) {
          way.from[side] = was.from[side]
          way.rides[side] = was.rides[side]
          continue
        }
        way.from[side] = drawn(was, side)
        if (way.from[side] != edges[side].toFloat()) {
          way.rides[side] = ride
          goes = true
        }
      }
      if (way.rides.any { it != 0 }) now[view] = way
    }
    ways = now
    if (goes) parts[ride] = 0f
    drawAll()
    return if (goes) ride else 0
  }

  // At is the time that went by, from 0 to 1.
  fun step(ride: Int, at: Float) {
    // A note that no answer followed.
    if (noted) end()
    if (ride !in parts) return
    parts[ride] = at
    for ((view, way) in ways) if (ride in way.rides) draw(view, way)
  }

  fun end(ride: Int) {
    if (parts.remove(ride) == null) return
    for ((view, way) in ways.entries.toList()) {
      if (ride !in way.rides) continue
      for (side in 0..3) if (way.rides[side] == ride) way.rides[side] = 0
      draw(view, way)
      if (way.rides.all { it == 0 }) ways.remove(view)
    }
  }

  fun end() {
    noted = false
    if (parts.isEmpty()) return ways.clear()
    parts.clear()
    for ((view, way) in ways) boxes.draw(view, way.to)
    ways.clear()
  }

  // A bind that no note announced is another row.
  fun bound() {
    if (!noted) end()
  }

  // A layout puts every box at its place, also in the middle of the way.
  fun afterLayout() {
    if (!noted && parts.isNotEmpty()) drawAll()
  }

  // Where a box is once it has arrived, or null for one that is there.
  fun placeOf(view: V): IntArray? = ways[view]?.to

  private fun drawAll() {
    for ((view, way) in ways) draw(view, way)
  }

  private fun draw(view: V, way: Way) = boxes.draw(view, IntArray(4) { drawn(way, it).roundToInt() })

  private fun drawn(way: Way, side: Int): Float {
    val at = parts[way.rides[side]] ?: return way.to[side].toFloat()
    return way.from[side] + (way.to[side] - way.from[side]) * (if (boxes.leads(side)) slowBothEnds(at) else fastStart(at))
  }

  // Android's default curve.
  private fun slowBothEnds(at: Float) = (cos((at + 1) * PI) / 2 + 0.5).toFloat()

  // A message that gets a word many times a second starts again with each, and has to keep up with its words.
  private fun fastStart(at: Float) = 1 - (1 - at) * (1 - at) * (1 - at)
}
