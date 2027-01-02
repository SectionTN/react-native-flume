package me.sectiontn.flume

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnoverTest {
  private val turnover = Turnover()

  @Test
  fun `other rows in place of all the ones on the screen`() {
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = true)
    assertTrue(turnover.take())
  }

  @Test
  fun `one row that stays on the screen keeps the animations`() {
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = true)
    turnover.row(before = true, after = true)
    assertFalse(turnover.take())
  }

  @Test
  fun `rows that only come or only go keep them too`() {
    turnover.row(before = false, after = true)
    assertFalse(turnover.take())
    turnover.row(before = true, after = false)
    assertFalse(turnover.take())
  }

  @Test
  fun `rows from next to the screen slide into the place of the ones that go`() {
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = true, near = true)
    assertFalse(turnover.take())
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = true, near = true)
    turnover.row(before = false, after = true)
    assertTrue(turnover.take())
  }

  @Test
  fun `a row outside the screen does not count`() {
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = false)
    assertFalse(turnover.take())
  }

  @Test
  fun `a reload says nothing about the rows it lets go of`() {
    turnover.reloaded()
    turnover.row(before = false, after = true)
    assertTrue(turnover.take())
    turnover.reloaded()
    turnover.row(before = true, after = true)
    assertFalse(turnover.take())
  }

  @Test
  fun `each layout pass starts anew`() {
    turnover.row(before = true, after = true)
    turnover.take()
    turnover.row(before = true, after = false)
    turnover.row(before = false, after = true)
    assertTrue(turnover.take())
  }
}
