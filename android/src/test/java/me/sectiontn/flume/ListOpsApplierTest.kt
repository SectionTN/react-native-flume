package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

class ListOpsApplierTest {
  private val log = mutableListOf<String>()
  private val notifier = object : ListNotifier {
    override fun reset() { log += "reset" }
    override fun removed(index: Int, count: Int) { log += "removed $index $count" }
    override fun inserted(index: Int, count: Int) { log += "inserted $index $count" }
    override fun moved(from: Int, to: Int) { log += "moved $from $to" }
    override fun changed(index: Int) { log += "changed $index" }
  }

  @Test
  fun appliesRemovesInsertsMovesThenChanges() {
    ListOpsApplier.apply(false, intArrayOf(3, 1, 0, 2), intArrayOf(1, 1), intArrayOf(2, 0), intArrayOf(1), notifier)
    assertEquals(listOf("removed 3 1", "removed 0 2", "inserted 1 1", "moved 2 0", "changed 1"), log)
  }

  @Test
  fun resetShortCircuits() {
    ListOpsApplier.apply(true, intArrayOf(0, 1), intArrayOf(), intArrayOf(), intArrayOf(), notifier)
    assertEquals(listOf("reset"), log)
  }

  @Test
  fun aRowIsFollowedThroughTheOperations() {
    val none = intArrayOf()
    // Rows 6 and 7, then row 1, go away.
    val removed = intArrayOf(6, 2, 1, 1)
    assertEquals(listOf(0, null, 1, 2, 3, 4, null, null, 5), (0..8).map { ListOpsApplier.indexAfter(it, removed, none, none) })
    // Two rows come in front, one behind row 2.
    assertEquals(listOf(2, 3, 5), (0..2).map { ListOpsApplier.indexAfter(it, none, intArrayOf(0, 2, 4, 1), none) })
    assertEquals(listOf(1, 2, 3, 0, 4), (0..4).map { ListOpsApplier.indexAfter(it, none, none, intArrayOf(3, 0)) })
    assertEquals(listOf(3, 0, 1, 2, 4), (0..4).map { ListOpsApplier.indexAfter(it, none, none, intArrayOf(0, 3)) })
  }
}
