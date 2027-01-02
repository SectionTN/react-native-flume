package me.sectiontn.flume

// Whether a layout pass put other rows in place of all the ones on the screen. RecyclerView shows new rows once the old ones are
// gone, so the list would be empty in between.
class Turnover {
  private var stays = false
  private var comes = false
  private var goes = false

  // A reload lets go of its old rows without an animation for them.
  fun reloaded() {
    goes = true
  }

  // A row that was on the screen before the pass, or is on it after. One that was there next to the screen slides in.
  fun row(before: Boolean, after: Boolean, near: Boolean = false) {
    when {
      before && after -> stays = true
      after -> if (!near) comes = true
      before -> goes = true
    }
  }

  // Asked once for each pass.
  fun take(): Boolean {
    val whole = comes && goes && !stays
    stays = false
    comes = false
    goes = false
    return whole
  }
}
