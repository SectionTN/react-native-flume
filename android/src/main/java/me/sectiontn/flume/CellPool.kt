package me.sectiontn.flume

import androidx.recyclerview.widget.RecyclerView

// RecyclerView forgets a row its pool has no room for, and the native views in it still have to be dropped.
class CellPool : RecyclerView.RecycledViewPool() {
  override fun putRecycledView(scrap: RecyclerView.ViewHolder) {
    val type = scrap.itemViewType
    val before = getRecycledViewCount(type)
    super.putRecycledView(scrap)
    if (getRecycledViewCount(type) == before) (scrap as? FlumeAdapter.Holder)?.cell?.dropNativeViews()
  }
}
