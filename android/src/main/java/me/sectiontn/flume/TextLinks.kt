package me.sectiontn.flume

// A part of a text that takes a press of its own, from start to end, or the whole box of the text.
data class TextLink(val start: Int, val end: Int, val id: String, val takesLong: Boolean, val silent: Boolean, val wholeBox: Boolean) {
  companion object {
    const val INTS = 4

    // From an op of cpp/core/OpBatch.h. The highlight is iOS'.
    fun read(ints: IntArray, at: Int, count: Int, strings: Array<String>): List<TextLink> = List(count) {
      val i = at + it * INTS
      val flags = ints[i + 3]
      TextLink(ints[i], ints[i + 1], strings[ints[i + 2]], flags and 1 == 0, flags and 2 != 0, flags and 8 != 0)
    }

    // The innermost link over a letter, null for no letter. One inside another comes after it.
    fun over(links: List<TextLink>, letter: Int?): TextLink? =
      links.lastOrNull { it.wholeBox || (letter != null && letter >= it.start && letter < it.end) }
  }
}
