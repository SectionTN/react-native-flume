package me.sectiontn.flume

object SlotKinds {
  const val ROW = 0
  const val HEADER = 1
  const val FOOTER = 2
  const val EMPTY = 3
  const val STICKY = 4
  // And up: a React part of a worklet row, by the number cellPart gave it.
  const val PART = 5
}

// The holders a slot may move between: one view type, in the list or pinned.
data class SlotGroup(val viewType: Int, val pinned: Boolean = false)

data class SlotEntry(
  val slot: Int,
  val kind: Int,
  val key: String,
  val index: Int,
  val bound: Boolean,
  val minMainDp: Float = 0f,
  // The place of a part in its row, 0 for the other kinds.
  val placeWidthDp: Float = 0f,
  val placeHeightDp: Float = 0f,
)

// The slot a React row asks for when it binds: its holders' group, its kind, its key and its data index.
data class SlotRequest(val group: SlotGroup, val kind: Int, val key: String, val index: Int)

// Which slot each holder shows: a slot belongs to one key for life, and a released one waits for its key to come back.
// A pre-rendered slot (a negative id from JS) waits the same way, in no group until a bind for its key adopts it.
class SlotPool(private val maxFree: Int = MAX_FREE) {
  private class Slot(val id: Int, var group: SlotGroup?, val kind: Int, val key: String) {
    var index = -1
    var owner = 0
    var reservedBy = 0
    var minMainDp = 0f
    var placeWidthDp = 0f
    var placeHeightDp = 0f
  }

  private val slots = HashMap<Int, Slot>()
  private val free = LinkedHashSet<Int>()
  private val lent = LinkedHashSet<Int>()
  private val unadopted = LinkedHashSet<Int>()
  private var nextId = 1
  private var batchOpen = false

  var dirty = false
    private set

  // The lowest pre-rendered id registered; JS drops a pending slot once this reaches it.
  var jsSeen = 0
    private set

  // Every pre-rendered slot of one mount batch waits for the binds its data brings; older ones past the cap leave as the
  // next batch registers.
  fun register(slot: Int, kind: Int, key: String) {
    if (slots.containsKey(slot)) return
    if (!batchOpen) {
      batchOpen = true
      trim(unadopted, SlotKinds.ROW)
    }
    slots[slot] = Slot(slot, null, kind, key)
    jsSeen = minOf(jsSeen, slot)
    unadopted.add(slot)
    dirty = true
  }

  fun endBatch() {
    batchOpen = false
  }

  fun acquire(owner: Int, group: SlotGroup, kind: Int, key: String, index: Int): Int {
    val slot = slots.values.firstOrNull { it.owner == owner && it.matches(group, kind, key) }
      ?: free.firstNotNullOfOrNull { id -> slots[id]?.takeIf { it.matches(group, kind, key) } }
      ?: lent.firstNotNullOfOrNull { id -> slots[id]?.takeIf { it.matches(group, kind, key) } }
      ?: unadopted.firstNotNullOfOrNull { id -> slots[id]?.takeIf { it.matches(null, kind, key) } }
      ?: slots.values.firstOrNull { it.reservedBy != 0 && it.owner == it.reservedBy && it.matches(group, kind, key) }
      ?: Slot(nextId++, group, kind, key).also { slots[it.id] = it }
    if (slot.owner != owner) {
      free.remove(slot.id)
      lent.remove(slot.id)
      unadopted.remove(slot.id)
      slot.group = group
      slot.owner = owner
      dirty = true
    }
    setIndex(slot.id, index)
    return slot.id
  }

  // A waiting jump keeps the slot of a row it will show. A holder that shows the row meanwhile borrows it and gives it back.
  fun reserve(jump: Int, group: SlotGroup, kind: Int, key: String, index: Int): Int {
    val held = slots.values.firstOrNull { it.owner != 0 && it.matches(group, kind, key) }
    held?.let { setIndex(it.id, index) }
    val id = held?.id ?: acquire(jump, group, kind, key, index)
    slots.getValue(id).reservedBy = jump
    return id
  }

  // The owner's waiting slot leaves the pool and the pre-rendered one for the same key takes its place.
  fun replace(owner: Int, waiting: Int, prerendered: Int): Boolean {
    val old = slots[waiting]?.takeIf { it.owner == owner } ?: return false
    val next = slots[prerendered]?.takeIf { it.matches(null, old.kind, old.key) } ?: return false
    slots.remove(waiting)
    unadopted.remove(prerendered)
    next.group = old.group
    next.owner = owner
    next.reservedBy = old.reservedBy
    next.index = old.index
    next.minMainDp = old.minMainDp
    next.placeWidthDp = old.placeWidthDp
    next.placeHeightDp = old.placeHeightDp
    dirty = true
    return true
  }

  fun release(owner: Int, slot: Int) {
    val entry = slots[slot] ?: return
    if (owner == 0 || entry.owner != owner) return
    if (entry.reservedBy != 0 && entry.reservedBy != owner) {
      entry.owner = entry.reservedBy
      return
    }
    entry.owner = 0
    entry.reservedBy = 0
    cache(free, slot)
  }

  // The owner's slots wait, ownerless, for the next binds of their key and group, as a jump's rows rendered ahead do.
  // A borrowed one goes back to its jump instead, and stays with its holder when the jump is the owner that lends.
  fun lend(owner: Int) {
    for (slot in slots.values) if (slot.reservedBy == owner) slot.reservedBy = 0
    for (slot in slots.values.filter { it.owner == owner }.sortedBy { it.id }) {
      slot.owner = slot.reservedBy
      if (slot.owner != 0) continue
      lent.add(slot.id)
      dirty = true
    }
  }

  // Lent slots no bind took become released slots, so the cap applies to them.
  fun reclaim() {
    val waiting = lent.toList()
    lent.clear()
    for (slot in waiting) cache(free, slot)
  }

  // A row that stays on screen without the part it had: React unmounts it, as it does for an element that is gone.
  fun drop(owner: Int, slot: Int) {
    if (owner == 0 || slots[slot]?.owner != owner) return
    slots.remove(slot)
    dirty = true
  }

  fun slotsFor(kind: Int, key: String): List<Int> = slots.values.filter { it.kind == kind && it.key == key }.map { it.id }

  fun setIndex(slot: Int, index: Int) {
    val entry = slots[slot] ?: return
    if (entry.index == index) return
    entry.index = index
    dirty = true
  }

  fun setMinMain(slot: Int, dp: Float) {
    val entry = slots[slot] ?: return
    if (entry.minMainDp == dp) return
    entry.minMainDp = dp
    dirty = true
  }

  fun setPlace(slot: Int, widthDp: Float, heightDp: Float) {
    val entry = slots[slot] ?: return
    if (entry.placeWidthDp == widthDp && entry.placeHeightDp == heightDp) return
    entry.placeWidthDp = widthDp
    entry.placeHeightDp = heightDp
    dirty = true
  }

  fun ownerOf(slot: Int): Int? = slots[slot]?.owner?.takeIf { it != 0 }

  // Null for a pre-rendered slot no bind has adopted, which any group may take.
  fun groupOf(slot: Int): SlotGroup? = slots[slot]?.group

  fun entry(slot: Int): SlotEntry? = slots[slot]?.toEntry()

  fun snapshot(): List<SlotEntry> {
    dirty = false
    return slots.keys.sorted().map { slots.getValue(it).toEntry() }
  }

  // Released and pre-rendered slots wait in separate queues, so a release never evicts a slot a bind is about to adopt.
  private fun cache(queue: LinkedHashSet<Int>, slot: Int) {
    queue.add(slot)
    dirty = true
    trim(queue, slots.getValue(slot).kind)
  }

  private fun trim(queue: LinkedHashSet<Int>, added: Int) {
    if (added >= SlotKinds.PART) return trimParts(queue)
    var headers = slots.values.count { it.kind == SlotKinds.HEADER }
    var footers = slots.values.count { it.kind == SlotKinds.FOOTER }
    while (queue.count { counted(it, headers, footers) } > maxFree) {
      val oldest = queue.first { counted(it, headers, footers) }
      when (slots.getValue(oldest).kind) {
        SlotKinds.HEADER -> headers--
        SlotKinds.FOOTER -> footers--
      }
      queue.remove(oldest)
      slots.remove(oldest)
      dirty = true
    }
  }

  // The cap counts rows here, so a row with three parts waits as long as a row with one.
  private fun trimParts(queue: LinkedHashSet<Int>) {
    val parts = queue.filter { slots.getValue(it).kind >= SlotKinds.PART }
    val keys = parts.map { slots.getValue(it).key }.distinct()
    val gone = keys.dropLast(maxFree).toSet()
    for (id in parts) {
      if (slots.getValue(id).key !in gone) continue
      queue.remove(id)
      slots.remove(id)
      dirty = true
    }
  }

  // A shown header or footer stays mounted, as FlatList keeps it, while it is its kind's only slot.
  private fun counted(id: Int, headers: Int, footers: Int) =
    when (slots.getValue(id).kind) {
      SlotKinds.HEADER -> headers > 1
      SlotKinds.FOOTER -> footers > 1
      else -> slots.getValue(id).kind < SlotKinds.PART
    }

  private fun Slot.matches(group: SlotGroup?, kind: Int, key: String) =
    this.group == group && this.kind == kind && this.key == key

  private fun Slot.toEntry() = SlotEntry(id, kind, key, index, bound = owner != 0, minMainDp, placeWidthDp, placeHeightDp)

  companion object {
    const val MAX_FREE = 20
  }
}
