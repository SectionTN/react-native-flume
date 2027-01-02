package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WallPlaceTest {
  private fun tile(position: Int, top: Int, height: Int, left: Int = 0) = Tile(position, left, top, 100, height)

  @Test
  fun `a scroll puts the top of an item under the top padding, or its bottom over the bottom one`() {
    assertEquals(30, WallPlace.askedEdgePx(10, reversed = false, heightPx = 800, paddingTopPx = 20, paddingBottomPx = 50))
    assertEquals(740, WallPlace.askedEdgePx(10, reversed = true, heightPx = 800, paddingTopPx = 20, paddingBottomPx = 50))
  }

  @Test
  fun `only a reversed list moves with its bottom`() {
    assertEquals(300, WallPlace.keptEdgePx(300, reversed = false, laidEndPx = 800, endPx = 500))
    assertEquals(500, WallPlace.keptEdgePx(800, reversed = true, laidEndPx = 800, endPx = 500))
  }

  @Test
  fun `the room for the keyboard leaves the items where they are`() {
    assertEquals(800, WallPlace.keptEdgePx(800, reversed = true, laidEndPx = 800, endPx = 500, roomGrownPx = 300))
    assertEquals(800, WallPlace.keptEdgePx(800, reversed = true, laidEndPx = 500, endPx = 800, roomGrownPx = -300))
  }

  // Two columns, the left one 300 further than the right.
  private val uneven = object : Wall {
    val all = listOf(tile(0, 0, 500), tile(1, 0, 100, 100), tile(2, 100, 100, 100), tile(3, 200, 400, 100), tile(4, 500, 400), tile(5, 600, 100, 100), tile(6, 700, 300, 100))
    override fun tiles(fromPx: Int, toPx: Int) = all.filter { it.top < toPx && it.bottom > fromPx }
    override fun tile(position: Int) = all[position]
    override fun contentPx() = 1000
    override fun measured() = Unit
    override fun measureBefore(position: Int) = Unit
    override fun shown(first: Int, last: Int) = Unit
    override fun seen(fromPx: Int, toPx: Int) = Unit
    override fun stays(position: Int) = true
    override fun ahead(position: Int, most: Int) = IntArray(0)
  }

  @Test
  fun `a landing has the items of every column on the screen`() {
    // With item 3 at the top, item 0 still shows next to it, three places before it.
    assertEquals(0..3, WallPlace.landed(uneven, 3, 0, reversed = false, heightPx = 300))
    assertEquals(0..4, WallPlace.landed(uneven, 3, 0, reversed = false, heightPx = 301))
  }

  @Test
  fun `a landing has the items before the screen up to the lead`() {
    assertEquals(4..6, WallPlace.landed(uneven, 6, 0, reversed = false, heightPx = 400))
    assertEquals(3..6, WallPlace.landed(uneven, 6, 0, reversed = false, heightPx = 400, leadPx = 100))
    // The items before are below the screen there, where the content starts.
    assertEquals(0..3, WallPlace.landed(uneven, 1, 100, reversed = true, heightPx = 300))
    assertEquals(0..4, WallPlace.landed(uneven, 1, 100, reversed = true, heightPx = 300, leadPx = 201))
  }

  @Test
  fun `a landing stops at the ends of a masonry list`() {
    // Item 6 at the top would leave the list past its end, which shows the last 400 of it.
    assertEquals(4..6, WallPlace.landed(uneven, 6, 0, reversed = false, heightPx = 400))
    assertEquals(0..3, WallPlace.landed(uneven, 1, 300, reversed = false, heightPx = 400))
  }

  @Test
  fun `a landing far from its item has only the items on the screen`() {
    assertEquals(4..6, WallPlace.landed(uneven, 0, -700, reversed = false, heightPx = 400))
  }

  @Test
  fun `a landing in a reversed masonry list counts from the bottom of its item`() {
    // Item 5 ends at 700, so the screen shows 400 to 700.
    assertEquals(0..5, WallPlace.landed(uneven, 5, 300, reversed = true, heightPx = 300))
  }

  @Test
  fun `the content ends with the item that reaches furthest`() {
    val tiles = listOf(tile(7, 5000, 300), tile(8, 4900, 100), tile(9, 4900, 200))
    assertEquals(7, WallPlace.lastOf(tiles, reversed = false))
    assertEquals(8, WallPlace.lastOf(tiles.map { it.copy(top = 5300 - it.top - it.height) }.map { if (it.position == 8) it.copy(top = -1) else it }, reversed = true))
    assertNull(WallPlace.lastOf(emptyList(), reversed = false))
  }

  @Test
  fun `the sides of a tile round on their own`() {
    val tiles = Tile.listOf(doubleArrayOf(3.0, 10.4, 20.0, 33.3, 50.0, 4.0, 43.7, 20.0, 33.3, 40.0))
    assertEquals(listOf(Tile(3, 10, 20, 34, 50), Tile(4, 44, 20, 33, 40)), tiles)
  }
}
