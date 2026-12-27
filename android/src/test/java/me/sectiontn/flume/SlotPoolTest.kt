package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SlotPoolTest {
  private val list = SlotGroup(viewType = 1)
  private val cards = SlotGroup(viewType = 3)

  @Test
  fun aKeyComesBackToItsSlot() {
    val pool = SlotPool()
    val a = pool.acquire(owner = 1, list, SlotKinds.ROW, "a", index = 0)
    pool.release(1, a)
    assertEquals(a, pool.acquire(owner = 2, list, SlotKinds.ROW, "a", index = 4))
    assertEquals(SlotEntry(a, SlotKinds.ROW, "a", 4, bound = true), pool.entry(a))
  }

  @Test
  fun aSlotNeverShowsAnotherItemOrGroup() {
    val pool = SlotPool()
    val a = pool.acquire(1, list, SlotKinds.ROW, "a", 0)
    pool.release(1, a)
    assertNotEquals(a, pool.acquire(2, list, SlotKinds.ROW, "b", 1))
    assertNotEquals(a, pool.acquire(3, cards, SlotKinds.ROW, "a", 0))
    assertNotEquals(pool.acquire(4, list, SlotKinds.ROW, "c", 2), pool.acquire(5, list, SlotKinds.ROW, "c", 2))
  }

  @Test
  fun theOldestReleasedSlotLeavesPastTheCap() {
    val pool = SlotPool(maxFree = 2)
    val ids = listOf("a", "b", "c").mapIndexed { i, key ->
      pool.acquire(i + 1, list, SlotKinds.ROW, key, i).also { pool.release(i + 1, it) }
    }
    assertEquals(ids.drop(1), pool.snapshot().map { it.slot })
    assertTrue(pool.acquire(9, list, SlotKinds.ROW, "a", 0) > ids.last())
  }

  @Test
  fun onlyTheOwnerReleases() {
    val pool = SlotPool()
    val a = pool.acquire(1, list, SlotKinds.ROW, "a", 0)
    pool.release(2, a)
    assertEquals(1, pool.ownerOf(a))
  }

  @Test
  fun theSnapshotListsBoundAndReleasedSlotsAndTracksChanges() {
    val pool = SlotPool()
    val a = pool.acquire(1, list, SlotKinds.ROW, "a", 0)
    val b = pool.acquire(2, list, SlotKinds.ROW, "b", 1)
    pool.release(1, a)
    assertTrue(pool.dirty)
    assertEquals(listOf(false, true), pool.snapshot().map { it.bound })
    assertFalse(pool.dirty)
    pool.setIndex(b, 1)
    assertFalse(pool.dirty)
    pool.setIndex(b, 2)
    assertTrue(pool.dirty)
  }

  @Test
  fun aBindAdoptsAPreRenderedSlotForItsKey() {
    val pool = SlotPool()
    pool.register(-1, SlotKinds.ROW, "a")
    assertEquals(-1, pool.acquire(1, list, SlotKinds.ROW, "a", 0))
    assertEquals(-1, pool.jsSeen)
    assertNotEquals(-1, pool.acquire(2, cards, SlotKinds.ROW, "a", 0))
  }

  @Test
  fun aReleaseNeverEvictsAPreRenderedSlot() {
    val pool = SlotPool(maxFree = 2)
    pool.register(-1, SlotKinds.ROW, "a")
    listOf("x", "y", "z").forEachIndexed { i, key -> pool.release(i + 1, pool.acquire(i + 1, list, SlotKinds.ROW, key, i)) }
    assertEquals(-1, pool.acquire(9, list, SlotKinds.ROW, "a", 0))
  }

  @Test
  fun aMountBatchOfPreRenderedSlotsPastTheCapWaitsForItsBinds() {
    val pool = SlotPool(maxFree = 2)
    val keys = listOf("a", "b", "c", "d", "e")
    keys.forEachIndexed { i, key -> pool.register(-1 - i, SlotKinds.ROW, key) }
    keys.forEachIndexed { i, key -> assertEquals(-1 - i, pool.acquire(i + 1, list, SlotKinds.ROW, key, i)) }
  }

  @Test
  fun olderPreRenderedSlotsPastTheCapLeaveAsTheNextBatchRegisters() {
    val pool = SlotPool(maxFree = 2)
    listOf("a", "b", "c").forEachIndexed { i, key -> pool.register(-1 - i, SlotKinds.ROW, key) }
    assertEquals(listOf(-3, -2, -1), pool.snapshot().map { it.slot })
    pool.endBatch()
    pool.register(-4, SlotKinds.ROW, "d")
    assertEquals(listOf(-4, -3, -2), pool.snapshot().map { it.slot })
  }

  @Test
  fun aPreRenderedSlotReplacesOneStillWaiting() {
    val pool = SlotPool()
    val waiting = pool.acquire(1, list, SlotKinds.ROW, "a", 3)
    pool.register(-2, SlotKinds.ROW, "a")
    pool.replace(owner = 1, waiting = waiting, prerendered = -2)
    assertEquals(listOf(SlotEntry(-2, SlotKinds.ROW, "a", 3, bound = true)), pool.snapshot())
  }

  @Test
  fun aBindAdoptsALentSlotForItsKeyAndGroup() {
    val pool = SlotPool()
    val a = pool.acquire(owner = 7, list, SlotKinds.ROW, "a", index = 50)
    pool.lend(7)
    assertEquals(a, pool.acquire(owner = 3, list, SlotKinds.ROW, "a", index = 50))
    assertEquals(3, pool.ownerOf(a))
  }

  @Test
  fun aLentSlotNeverGoesToAnotherKeyOrGroup() {
    val pool = SlotPool()
    val a = pool.acquire(7, list, SlotKinds.ROW, "a", 50)
    pool.lend(7)
    assertNotEquals(a, pool.acquire(3, list, SlotKinds.ROW, "b", 51))
    assertNotEquals(a, pool.acquire(4, cards, SlotKinds.ROW, "a", 50))
  }

  @Test
  fun reclaimCachesTheLentSlotsNoBindTook() {
    val pool = SlotPool()
    val lent = (0 until 25).map { pool.acquire(7, list, SlotKinds.ROW, "k$it", it) }
    pool.lend(7)
    pool.acquire(3, list, SlotKinds.ROW, "k0", 0)
    pool.acquire(4, list, SlotKinds.ROW, "k1", 1)
    pool.reclaim()
    val snapshot = pool.snapshot()
    assertEquals(lent.take(2), snapshot.filter { it.bound }.map { it.slot })
    assertEquals(lent.drop(5), snapshot.filter { !it.bound }.map { it.slot })
  }

  @Test
  fun aHolderBorrowsTheSlotAWaitingJumpReservedAndGivesItBack() {
    val pool = SlotPool()
    val a = pool.reserve(7, list, SlotKinds.ROW, "a", 50)
    assertEquals(a, pool.acquire(3, list, SlotKinds.ROW, "a", 50))
    assertEquals(3, pool.ownerOf(a))
    pool.release(3, a)
    assertEquals(7, pool.ownerOf(a))
    pool.lend(7)
    assertEquals(a, pool.acquire(4, list, SlotKinds.ROW, "a", 50))
  }

  @Test
  fun aJumpReservesTheSlotAHolderHasAndGetsItOnceTheHolderLetsGo() {
    val pool = SlotPool()
    val a = pool.acquire(3, list, SlotKinds.ROW, "a", 50)
    assertEquals(a, pool.reserve(7, list, SlotKinds.ROW, "a", 50))
    assertEquals(3, pool.ownerOf(a))
    pool.release(3, a)
    assertEquals(7, pool.ownerOf(a))
  }

  @Test
  fun aSecondHolderNeverTakesASlotAnotherHolderBorrowed() {
    val pool = SlotPool()
    val a = pool.reserve(7, list, SlotKinds.ROW, "a", 50)
    pool.acquire(3, list, SlotKinds.ROW, "a", 50)
    assertNotEquals(a, pool.acquire(4, list, SlotKinds.ROW, "a", 50))
  }

  @Test
  fun aJumpThatEndsLeavesABorrowedSlotToItsHolder() {
    val pool = SlotPool()
    val a = pool.reserve(7, list, SlotKinds.ROW, "a", 50)
    pool.acquire(3, list, SlotKinds.ROW, "a", 50)
    pool.lend(7)
    assertEquals(3, pool.ownerOf(a))
    pool.release(3, a)
    assertEquals(null, pool.ownerOf(a))
    assertEquals(a, pool.acquire(4, list, SlotKinds.ROW, "a", 50))
  }

  @Test
  fun aBorrowedSlotGivenBackOutlivesTheFreeCap() {
    val pool = SlotPool(maxFree = 0)
    val a = pool.reserve(7, list, SlotKinds.ROW, "a", 50)
    pool.acquire(3, list, SlotKinds.ROW, "a", 50)
    pool.release(3, a)
    assertEquals(7, pool.ownerOf(a))
    pool.lend(7)
    pool.reclaim()
    assertEquals(null, pool.entry(a))
  }

  @Test
  fun aPreRenderedSlotThatReplacesABorrowedOneStaysReserved() {
    val pool = SlotPool()
    val a = pool.reserve(7, list, SlotKinds.ROW, "a", 50)
    pool.acquire(3, list, SlotKinds.ROW, "a", 50)
    pool.register(-1, SlotKinds.ROW, "a")
    assertTrue(pool.replace(3, a, -1))
    pool.release(3, -1)
    assertEquals(7, pool.ownerOf(-1))
  }

  @Test
  fun slotsForListsEverySlotOfAKey() {
    val pool = SlotPool()
    val owned = pool.acquire(1, list, SlotKinds.ROW, "a", 0)
    val released = pool.acquire(2, cards, SlotKinds.ROW, "a", 0).also { pool.release(2, it) }
    pool.register(-1, SlotKinds.ROW, "a")
    pool.acquire(3, list, SlotKinds.ROW, "b", 1)
    assertEquals(setOf(owned, released, -1), pool.slotsFor(SlotKinds.ROW, "a").toSet())
  }

  @Test
  fun aShownHeaderAndFooterOutliveTrafficPastTheCap() {
    val pool = SlotPool(maxFree = 2)
    val header = pool.acquire(1, list, SlotKinds.HEADER, "header", -1).also { pool.release(1, it) }
    val footer = pool.acquire(2, list, SlotKinds.FOOTER, "footer", -1).also { pool.release(2, it) }
    val rows = (0 until 5).map { i -> pool.acquire(10 + i, list, SlotKinds.ROW, "r$i", i).also { pool.release(10 + i, it) } }
    assertEquals(listOf(header, footer) + rows.takeLast(2), pool.snapshot().map { it.slot })
    assertEquals(header, pool.acquire(20, list, SlotKinds.HEADER, "header", -1))
    assertEquals(footer, pool.acquire(21, list, SlotKinds.FOOTER, "footer", -1))
  }

  @Test
  fun aSecondHeaderSlotStaysUnderTheCap() {
    val pool = SlotPool(maxFree = 1)
    val shown = pool.acquire(1, list, SlotKinds.HEADER, "header", -1)
    pool.acquire(2, list, SlotKinds.HEADER, "header", -1).also { pool.release(2, it) }
    val row = pool.acquire(3, list, SlotKinds.ROW, "a", 0).also { pool.release(3, it) }
    assertEquals(listOf(shown, row), pool.snapshot().map { it.slot })
  }

  @Test
  fun ofTwoPreRenderedHeadersPastTheCapTheNewerOneStays() {
    val pool = SlotPool(maxFree = 0)
    pool.register(-1, SlotKinds.HEADER, "header")
    pool.register(-2, SlotKinds.HEADER, "header")
    pool.endBatch()
    pool.register(-3, SlotKinds.ROW, "a")
    assertEquals(listOf(-3, -2), pool.snapshot().map { it.slot })
  }

  @Test
  fun thePartsOfTheLastRowsWaitWhateverTheirNumber() {
    val pool = SlotPool(maxFree = 1)
    val parts = SlotGroup(-2)
    fun wait(owner: Int, group: SlotGroup, kind: Int, key: String) = pool.acquire(owner, group, kind, key, 0).also { pool.release(owner, it) }
    val row = wait(1, list, SlotKinds.ROW, "a")
    val like = wait(2, parts, SlotKinds.PART, "a")
    val share = wait(3, parts, SlotKinds.PART + 1, "a")
    assertEquals(listOf(row, like, share), pool.snapshot().map { it.slot })
    val next = wait(4, parts, SlotKinds.PART + 2, "b")
    assertEquals(listOf(row, next), pool.snapshot().map { it.slot })
  }

  @Test
  fun aPartItsRowNoLongerHasIsGoneAtOnce() {
    val pool = SlotPool()
    val slot = pool.acquire(1, SlotGroup(-2), SlotKinds.PART, "a", 0)
    pool.drop(2, slot)
    assertEquals(listOf(slot), pool.snapshot().map { it.slot })
    pool.drop(1, slot)
    assertEquals(emptyList<Int>(), pool.snapshot().map { it.slot })
  }
}
