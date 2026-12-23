package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FocusHoldTest {
  private var input: FocusSpan? = null
  private val hold = FocusHold { input }

  private fun focus(startPx: Int, endPx: Int, id: Int = 1, listPx: Int = 600) {
    input = FocusSpan(id, startPx, endPx)
    hold.passBegan(listPx)
  }

  @Test
  fun anInputUnderTheNewEndScrollsUntilItsEndShows() {
    focus(500, 550)
    assertEquals(250, hold.showPx(0, 300))
  }

  @Test
  fun anInputPushedPastTheStartScrollsBackToItsStart() {
    focus(40, 90)
    input = FocusSpan(1, -260, -210)
    assertEquals(-260, hold.showPx(0, 300))
  }

  @Test
  fun anInputThatShowsMovesNothing() {
    focus(100, 150)
    assertEquals(0, hold.showPx(0, 300))
  }

  @Test
  fun thePaddingOfTheListIsNotAPlaceForTheInput() {
    focus(500, 550)
    assertEquals(290, hold.showPx(20, 260))
  }

  @Test
  fun anInputTheUserScrolledAwayStaysAway() {
    focus(650, 700)
    assertEquals(0, hold.showPx(0, 300))
    focus(-80, -30)
    assertEquals(0, hold.showPx(0, 300))
  }

  @Test
  fun aListWithoutAnInputMovesAsThePinsAsk() {
    hold.passBegan(600)
    assertEquals(0, hold.showPx(0, 300))
    assertEquals(-120, hold.allow(-120, 0, 300, resized = true))
    assertFalse(hold.held)
  }

  @Test
  fun anInputLongerThanTheListShowsFromItsStartUnlessItFillsIt() {
    focus(200, 900)
    assertEquals(200, hold.showPx(0, 300))
    focus(-100, 500)
    assertEquals(0, hold.showPx(0, 300))
  }

  @Test
  fun aPinGivesWayOnlyAsFarAsTheInputNeeds() {
    focus(250, 300)
    // Back on its card the input would end at 550 in a list of 300.
    assertEquals(0, hold.allow(-250, 0, 300, resized = true))
    assertTrue(hold.held)
    // The list gets longer again, and half of the way back is free.
    assertEquals(-150, hold.allow(-250, 0, 450, resized = true))
    assertTrue(hold.held)
    assertEquals(-250, hold.allow(-250, 0, 600, resized = true))
    assertFalse(hold.held)
  }

  @Test
  fun aPinThatLeavesTheInputInViewMovesInFull() {
    focus(100, 150)
    assertEquals(-100, hold.allow(-100, 0, 300, resized = false))
    assertFalse(hold.held)
  }

  @Test
  fun onlyANewSizeShowsMoreOfAnInputThatWasCut() {
    focus(280, 330, listPx = 300)
    assertEquals(0, hold.allow(0, 0, 300, resized = false))
    assertFalse(hold.held)
    assertEquals(50, hold.allow(50, 0, 300, resized = false))
    assertEquals(0, hold.allow(-40, 0, 300, resized = false))
    assertEquals(30, hold.allow(0, 0, 300, resized = true))
  }

  @Test
  fun aListTellsWhetherItsInputStillHasTheFocus() {
    assertFalse(hold.holds)
    assertFalse(hold.left)
    focus(250, 300)
    hold.allow(-250, 0, 300, resized = true)
    assertTrue(hold.holds)
    assertFalse(hold.left)
    focus(20, 70, id = 2, listPx = 300)
    assertFalse(hold.holds)
    assertTrue(hold.left)
    input = null
    assertTrue(hold.left)
    hold.release()
    assertFalse(hold.left)
  }

  @Test
  fun aListWhoseInputLostTheFocusGoesBackInFull() {
    focus(250, 300)
    hold.allow(-250, 0, 300, resized = true)
    input = null
    hold.passBegan(300)
    assertEquals(-250, hold.allow(-250, 0, 300, resized = false))
    assertFalse(hold.held)
  }
}
