package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

class TextRunTest {
  private val text = TextSpec("Ada liked it", 14f, 400, null, false, 20f, 0f, 0, 0, 100f, 1)

  @Test
  fun aRunHasItsOwnLookAndTheRestOfTheText() {
    val field = "\u001f"
    val runs = listOf("0", "3", "16.5", "700", "1", "0.5", "1", "4294901760", "4278255360", "30", "0", "Inter").joinToString("") { it + field } + "\u001e" +
      listOf("4", "9", "14", "400", "0", "0", "0", "4278190080", "0", "20", "1", "").joinToString("") { it + field } + "\u001e"
    val (first, second) = TextRun.of(text.copy(runs = runs))
    assertEquals(0 to 3, first.start to first.end)
    assertEquals(0xffff0000.toInt(), first.color)
    assertEquals(0xff00ff00.toInt(), first.background)
    assertEquals(text.copy(fontSizeDp = 16.5f, fontWeight = 700, italic = true, letterSpacingDp = 0.5f, decoration = 1, lineHeightDp = 30f, allowFontScaling = false, fontFamily = "Inter"), first.spec)
    assertEquals(4 to 9, second.start to second.end)
    assertEquals(text, second.spec)
  }

  @Test
  fun aTextWithoutRunsHasNone() = assertEquals(emptyList<TextRun>(), TextRun.of(text))
}
