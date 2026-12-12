package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ScrollCommandsTest {
  private val rest = ScrollCommands.Rest(moving = false, dragging = false, jumpWaiting = false, realignPending = false)

  @Test
  fun endsTheCommandInFlightOnce() {
    val commands = ScrollCommands()
    commands.begin(3)
    assertEquals(3, commands.pending)
    assertEquals(3, commands.end())
    assertEquals(0, commands.pending)
    assertEquals(0, commands.end())
  }

  @Test
  fun reportsNothingWithNoCommand() {
    val commands = ScrollCommands()
    assertEquals(0, commands.end())
    assertEquals(0, commands.settle(rest))
  }

  @Test
  fun aNewerCommandIsTheOneReported() {
    val commands = ScrollCommands()
    commands.begin(3)
    commands.begin(4)
    assertEquals(4, commands.end())
  }

  @Test
  fun resetForgetsTheCommand() {
    val commands = ScrollCommands()
    commands.begin(3)
    commands.land()
    commands.reset()
    assertEquals(0, commands.end())
    assertEquals(0, commands.settle(rest))
  }

  @Test
  fun anEndAfterResetAndANewCommandReportsTheNewOne() {
    val commands = ScrollCommands()
    commands.begin(3)
    commands.reset()
    commands.begin(1)
    assertEquals(1, commands.end())
  }

  @Test
  fun settlesOnlyAtRest() {
    val commands = ScrollCommands()
    commands.begin(3)
    commands.land()
    assertEquals(0, commands.settle(rest.copy(moving = true)))
    assertEquals(0, commands.settle(rest.copy(dragging = true)))
    assertEquals(0, commands.settle(rest.copy(jumpWaiting = true)))
    assertEquals(0, commands.settle(rest.copy(realignPending = true)))
    assertEquals(3, commands.settle(rest))
    assertEquals(0, commands.settle(rest))
  }

  @Test
  fun doesNotSettleBeforeItLands() {
    val commands = ScrollCommands()
    commands.begin(3)
    assertEquals(0, commands.settle(rest))
    commands.land()
    assertEquals(3, commands.settle(rest))
  }

  @Test
  fun aNewerCommandClearsTheLandedMark() {
    val commands = ScrollCommands()
    commands.begin(3)
    commands.land()
    commands.begin(4)
    assertEquals(0, commands.settle(rest))
  }

  @Test
  fun intoViewEndsAtOnceForARowFullyInView() {
    assertNull(IntoView.target(5, 3, 8))
    assertNull(IntoView.target(3, 3, 8))
    assertNull(IntoView.target(8, 3, 8))
  }

  @Test
  fun intoViewCountsTheRowsInThePaddingAsInView() {
    // Rows of 72 px from 100 px above the padded edge, in a 637 px list with 100 px of padding at the top.
    val frames = (0..9).map { ChildFrame(it, -100 + 72 * it, -28 + 72 * it) }
    assertNull(IntoView.target(0, frames, -100, 537))
    assertNull(IntoView.target(7, frames, -100, 537))
    assertEquals(1f, IntoView.target(8, frames, -100, 537))
  }

  @Test
  fun intoViewScrollsWithViewPosition0BeforeTheVisibleRowsAnd1AfterThem() {
    assertEquals(0f, IntoView.target(2, 3, 8))
    assertEquals(1f, IntoView.target(9, 3, 8))
  }

  @Test
  fun intoViewPutsTheRowAtTheStartWhenNoRowIsFullyInView() {
    assertEquals(0f, IntoView.target(4, -1, -1))
  }

  @Test
  fun intoViewAlignsTheEndOfARowBelowTheRowsPartlyInViewWhenNoneIsFullyInView() {
    assertEquals(1f, IntoView.target(1, -1, -1, 0))
    assertEquals(0f, IntoView.target(0, -1, -1, 0))
    assertEquals(0f, IntoView.target(4, -1, -1, -1))
  }
}
