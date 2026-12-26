package me.sectiontn.flume

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StickyPlacementTest {
  @Test
  fun theCopyPinsAtTheViewportEdgeInsideTheCrossPadding() {
    assertArrayEquals(intArrayOf(16, 0, 8, 4), StickyPlacement.margins(horizontal = false, left = 16, top = 32, right = 8, bottom = 4))
    assertArrayEquals(intArrayOf(0, 32, 8, 4), StickyPlacement.margins(horizontal = true, left = 16, top = 32, right = 8, bottom = 4))
  }

  @Test
  fun framesCountFromTheViewportEdge() {
    assertEquals(listOf(ChildFrame(3, 6, 46), ChildFrame(4, 46, 86)), StickyPlacement.fromViewportEdge(listOf(ChildFrame(3, -10, 30), ChildFrame(4, 30, 70)), 16))
  }

  @Test
  fun theListHeaderFollowsItsRowUntilTheListPassesIt() {
    val rows = listOf(ChildFrame(0, 16, 116), ChildFrame(1, 116, 216))
    assertEquals(16, ListHeaderPlacement.startPx(rows))
    assertEquals(0, ListHeaderPlacement.startPx(rows.map { it.copy(start = it.start - 40, end = it.end - 40) }))
    // Its row is far above the ones laid out.
    assertEquals(0, ListHeaderPlacement.startPx(listOf(ChildFrame(80, -20, 80))))
    assertNull(ListHeaderPlacement.startPx(emptyList()))
  }

  @Test
  fun anOffsetMovesTheLineWhereTheListHeaderPins() {
    val rows = listOf(ChildFrame(0, 60, 160), ChildFrame(1, 160, 260))
    assertEquals(60, ListHeaderPlacement.startPx(rows, offsetPx = 44))
    assertEquals(0, ListHeaderPlacement.coverPx(startPx = 60, lengthPx = 100, offsetPx = 44))
    val scrolled = rows.map { it.copy(start = it.start - 30, end = it.end - 30) }
    assertEquals(44, ListHeaderPlacement.startPx(scrolled, offsetPx = 44))
    assertEquals(144, ListHeaderPlacement.coverPx(startPx = 44, lengthPx = 100, offsetPx = 44))
    assertEquals(44, ListHeaderPlacement.startPx(listOf(ChildFrame(80, -20, 80)), offsetPx = 44))
  }

  @Test
  fun stickyRowsPinAtTheEndOfAPinnedListHeader() {
    assertEquals(0, ListHeaderPlacement.coverPx(startPx = 16, lengthPx = 100))
    val cover = ListHeaderPlacement.coverPx(startPx = 0, lengthPx = 100)
    val frames = StickyPlacement.fromViewportEdge(listOf(ChildFrame(4, 10, 60), ChildFrame(5, 60, 160), ChildFrame(9, 160, 260)), -cover)
    // Row 9 is 60 from the header's end. 30 further it pushes row 4, which is 40 long.
    assertEquals(Pinned(4, 0), StickyResolver.resolve(intArrayOf(4, 9), frames, 20, false, 40))
    val further = frames.map { it.copy(start = it.start - 30, end = it.end - 30) }
    assertEquals(Pinned(4, -10), StickyResolver.resolve(intArrayOf(4, 9), further, 20, false, 40))
  }
}
