package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

class HiddenHeaderTest {
  private val header = HiddenHeader()

  @Test
  fun leavesOnTheWayDownAndComesBackOnTheWayUp() {
    header.scrolled(20, 20, 50)
    assertEquals(20, header.hiddenPx)
    header.scrolled(500, 520, 50)
    assertEquals(50, header.hiddenPx)
    header.scrolled(-10, 510, 50)
    assertEquals(40, header.hiddenPx)
    header.scrolled(-300, 210, 50)
    assertEquals(0, header.hiddenPx)
  }

  @Test
  fun isNeverHiddenAtTheStart() {
    header.scrolled(400, 400, 50)
    header.scrolled(-10, 5, 50)
    assertEquals(5, header.hiddenPx)
    header.scrolled(-5, 0, 50)
    assertEquals(0, header.hiddenPx)
  }

  @Test
  fun aScrollOfTheAppShowsItInEitherDirection() {
    header.scrolled(400, 400, 50)
    header.moved(20, 420, 50)
    assertEquals(30, header.hiddenPx)
    header.moved(-900, 100, 50)
    assertEquals(0, header.hiddenPx)
  }

  @Test
  fun aShorterHeaderIsHiddenByItsNewLength() {
    header.scrolled(400, 400, 80)
    header.scrolled(0, 400, 50)
    assertEquals(50, header.hiddenPx)
    header.show()
    assertEquals(0, header.hiddenPx)
  }
}
