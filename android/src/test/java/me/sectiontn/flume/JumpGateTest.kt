package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class JumpGateTest {
  @Test
  fun runsOnceTheLastSlotRenders() {
    val gate = JumpGate<String>()
    assertNull(gate.request("a", setOf(1, 2), nowMs = 0))
    assertNull(gate.rendered(1))
    assertEquals("a", gate.rendered(2))
    assertNull(gate.pending)
  }

  @Test
  fun aWaitingJumpKeepsItsSlotsWhenItsTargetMoves() {
    val gate = JumpGate<String>()
    gate.amend { "none" }
    assertNull(gate.pending)
    gate.request("a", setOf(1), nowMs = 0)
    gate.amend { it + "b" }
    assertEquals("ab", gate.rendered(1))
  }

  @Test
  fun aNewerJumpReplacesTheWaitingOne() {
    val gate = JumpGate<String>()
    gate.request("a", setOf(1), nowMs = 0)
    assertEquals("a", gate.request("b", setOf(2), nowMs = 10))
    assertNull(gate.rendered(1))
    assertEquals("b", gate.rendered(2))
  }

  @Test
  fun aDragCancelsTheWaitingJump() {
    val gate = JumpGate<String>()
    gate.request("a", setOf(1), nowMs = 0)
    assertEquals("a", gate.cancel())
    assertNull(gate.rendered(1))
  }

  @Test
  fun itRunsAnywayAfterTheWait() {
    val gate = JumpGate<String>(waitMs = 1000)
    gate.request("a", setOf(1), nowMs = 0)
    assertNull(gate.due(nowMs = 999))
    assertEquals("a", gate.due(nowMs = 1000))
    assertNull(gate.pending)
  }

  @Test
  fun aRenderedSlotOfNoJumpIsIgnored() {
    val gate = JumpGate<String>()
    assertNull(gate.rendered(5))
    gate.request("a", setOf(1), nowMs = 0)
    assertNull(gate.rendered(5))
    assertEquals("a", gate.pending)
  }

  @Test
  fun aRetargetKeepsTheFirstDeadline() {
    val gate = JumpGate<String>(waitMs = 1000)
    gate.request("a", setOf(1), nowMs = 0)
    assertEquals("a", gate.retarget("b", setOf(2)))
    assertNull(gate.due(nowMs = 999))
    assertEquals("b", gate.due(nowMs = 1000))
  }

  @Test
  fun aReadyJumpWaitsAgainUntilItsFirstDeadline() {
    val gate = JumpGate<String>(waitMs = 1000)
    gate.request("a", setOf(1), nowMs = 0)
    val ready = gate.rendered(1)!!
    assertTrue(gate.rewait(ready, setOf(2), nowMs = 500))
    assertNull(gate.due(nowMs = 999))
    assertEquals("a", gate.rendered(2))
    assertFalse(gate.rewait(ready, setOf(3), nowMs = 1000))
    assertNull(gate.pending)
  }

  @Test
  fun aRetargetWaitsForItsOwnSlots() {
    val gate = JumpGate<String>()
    gate.request("a", setOf(1), nowMs = 0)
    gate.retarget("b", setOf(2))
    assertNull(gate.rendered(1))
    assertEquals("b", gate.rendered(2))
  }

  @Test
  fun aRetargetWithNoJumpWaitingDoesNothing() {
    val gate = JumpGate<String>()
    assertNull(gate.retarget("b", setOf(2)))
    assertNull(gate.pending)
  }

  @Test
  fun aJumpWithNoSlotsWaitsForItsDeadline() {
    val gate = JumpGate<String>(waitMs = 1000)
    gate.request("a", emptySet(), nowMs = 0)
    assertNull(gate.rendered(1))
    assertEquals("a", gate.due(nowMs = 1000))
  }

  @Test
  fun aJumpPastTheDataDoesNotRunWhenItsSlotsRender() {
    val gate = JumpGate<String>(waitMs = 1000)
    gate.request("a", setOf(1), nowMs = 0, waitsForData = true)
    assertNull(gate.rendered(1))
    gate.retarget("b", setOf(2), waitsForData = true)
    assertNull(gate.rendered(2))
    assertEquals("b", gate.due(nowMs = 1000))
  }

  @Test
  fun aJumpRetargetedOntoDataThatArrivedRunsWhenItsSlotsRender() {
    val gate = JumpGate<String>()
    gate.request("a", setOf(1), nowMs = 0, waitsForData = true)
    gate.retarget("b", setOf(2))
    assertEquals("b", gate.rendered(2))
  }
}
