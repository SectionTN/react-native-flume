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
