package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BoxMovesTest {
  private class Row : BoxMoves.Boxes<String> {
    val drawn = LinkedHashMap<String, IntArray>()
    val placed = LinkedHashMap<String, IntArray>()

    override fun placed(block: (view: String, edges: IntArray) -> Unit) = placed.forEach { block(it.key, it.value) }

    override fun draw(view: String, edges: IntArray) {
      drawn[view] = edges
    }

    override fun leads(side: Int) = side % 2 == 1

    // A layout draws every box at its new place.
    fun layOut(vararg boxes: Pair<String, IntArray>) {
      placed.clear()
      placed.putAll(boxes)
      drawn.clear()
      drawn.putAll(boxes)
    }
  }

  private val row = Row().apply { layOut("bubble" to intArrayOf(0, 0, 40, 20)) }
  private val moves = BoxMoves(row)

  private fun change(vararg boxes: Pair<String, IntArray>, moved: Boolean = false): Int {
    moves.note()
    moves.bound()
    row.layOut(*boxes)
    moves.afterLayout()
    return moves.hold(moved)
  }

  private fun bubble() = row.drawn["bubble"]

  @Test
  fun `a box goes from its old place to its new one`() {
    val ride = change("bubble" to intArrayOf(0, 0, 200, 100))
    assertNotEquals(0, ride)
    assertArrayEquals(intArrayOf(0, 0, 40, 20), bubble())
    moves.step(ride, 0.5f)
    assertArrayEquals(intArrayOf(0, 0, 180, 60), bubble())
    assertArrayEquals(intArrayOf(0, 0, 200, 100), moves.placeOf("bubble"))
    moves.end(ride)
    assertArrayEquals(intArrayOf(0, 0, 200, 100), bubble())
    assertEquals(null, moves.placeOf("bubble"))
  }

  @Test
  fun `an edge that keeps its place goes on in its own time when another one gets a new place`() {
    val taller = change("bubble" to intArrayOf(0, 0, 40, 120))
    moves.step(taller, 0.5f)
    val wider = change("bubble" to intArrayOf(0, 0, 80, 120))
    assertArrayEquals(intArrayOf(0, 0, 40, 70), bubble())
    moves.step(wider, 0.25f)
    moves.step(taller, 0.9f)
    assertArrayEquals(intArrayOf(0, 0, 63, 118), bubble())
    moves.end(taller)
    assertArrayEquals(intArrayOf(0, 0, 63, 120), bubble())
    moves.end(wider)
    assertArrayEquals(intArrayOf(0, 0, 80, 120), bubble())
  }

  @Test
  fun `new words that change no place leave the row on its way`() {
    val ride = change("bubble" to intArrayOf(0, 0, 200, 100))
    moves.step(ride, 0.5f)
    assertEquals(0, change("bubble" to intArrayOf(0, 0, 200, 100)))
    assertArrayEquals(intArrayOf(0, 0, 180, 60), bubble())
    moves.step(ride, 0.75f)
    assertArrayEquals(intArrayOf(0, 0, 198, 88), bubble())
  }

  @Test
  fun `a row that is moved itself starts its edges again with the rows after it`() {
    val first = change("bubble" to intArrayOf(0, 0, 40, 120))
    moves.step(first, 0.5f)
    val second = change("bubble" to intArrayOf(0, 0, 40, 120), moved = true)
    assertNotEquals(0, second)
    moves.end(first)
    assertArrayEquals(intArrayOf(0, 0, 40, 70), bubble())
    moves.step(second, 0.5f)
    assertArrayEquals(intArrayOf(0, 0, 40, 95), bubble())
  }

  @Test
  fun `a change back in the middle of the way turns there`() {
    val out = change("bubble" to intArrayOf(0, 0, 200, 100))
    moves.step(out, 0.5f)
    val back = change("bubble" to intArrayOf(0, 0, 40, 20))
    assertArrayEquals(intArrayOf(0, 0, 180, 60), bubble())
    moves.step(back, 0.5f)
    assertArrayEquals(intArrayOf(0, 0, 58, 40), bubble())
  }

  @Test
  fun `a new box stands at its place, and nothing sets off without a change of place`() {
    change("bubble" to intArrayOf(0, 0, 200, 100), "time" to intArrayOf(150, 80, 190, 95))
    assertArrayEquals(intArrayOf(150, 80, 190, 95), row.drawn["time"])
    moves.end()
    assertEquals(0, change("bubble" to intArrayOf(0, 0, 200, 100), "time" to intArrayOf(150, 80, 190, 95)))
  }

  @Test
  fun `a layout on the way keeps the boxes there, and another row ends it`() {
    val ride = change("bubble" to intArrayOf(0, 0, 200, 100))
    moves.step(ride, 0.5f)
    row.layOut("bubble" to intArrayOf(0, 0, 200, 100))
    moves.afterLayout()
    assertArrayEquals(intArrayOf(0, 0, 180, 60), bubble())
    moves.bound()
    row.layOut("bubble" to intArrayOf(0, 0, 90, 30))
    moves.afterLayout()
    moves.step(ride, 0.75f)
    assertArrayEquals(intArrayOf(0, 0, 90, 30), bubble())
  }

  @Test
  fun `a message that gets a word every 60 ms stays less than a word behind`() {
    var right = 40
    val rides = ArrayList<Pair<Int, Int>>()
    for (word in 0 until 12) {
      for ((ride, since) in rides) moves.step(ride, ((word - since) * 60 / 250f).coerceAtMost(1f))
      right += 30
      rides.add(change("bubble" to intArrayOf(0, 0, right, 20)) to word)
    }
    for ((ride, since) in rides) moves.step(ride, ((12 - since) * 60 / 250f).coerceAtMost(1f))
    assertTrue(right - bubble()!![2] < 30)
  }
}
