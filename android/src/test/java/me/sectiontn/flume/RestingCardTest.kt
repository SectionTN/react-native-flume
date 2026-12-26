package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Test

class RestingCardTest {
  // Cards of one length, each a point at its own start.
  private class Cards(var lengthPx: Int) : SnapModel {
    var asked = 0

    override fun snap(config: SnapConfig, offsetPx: Double, landingPx: Double, velocity: Double, viewportPx: Int, measure: RowMeasure) = null

    override fun snapDistancePx(position: Int, align: SnapAlign, offsetPx: Double, viewportPx: Int) = 0.0

    override fun snapPoint(config: SnapConfig, offsetPx: Double, viewportPx: Int): SnapPoint {
      asked++
      return SnapPoint((offsetPx / lengthPx).toInt())
    }

    override fun snapPointOffsetPx(point: SnapPoint, config: SnapConfig, offsetPx: Double, viewportPx: Int): Double? =
      if (point.position < 10) point.position.toDouble() * lengthPx else null
  }

  private val config = SnapProps(paging = true).config(1f, ListRows(dataCount = 10))

  @Test
  fun aListGoesBackToItsCardAtTheNewLength() {
    val cards = Cards(300)
    val card = RestingCard(cards)
    card.take(config, 1200.0, 400)
    cards.lengthPx = 600
    assertEquals(1200, card.neededPx(config, 1200.0, 800, inverted = false))
    assertEquals(-1200, card.neededPx(config, 1200.0, 800, inverted = true))
    assertEquals(0, card.neededPx(config, 2400.0, 800, inverted = false))
  }

  @Test
  fun theCardStaysTheOneItTookFirst() {
    val cards = Cards(300)
    val card = RestingCard(cards)
    card.take(config, 1200.0, 400)
    card.take(config, 900.0, 400)
    assertEquals(1, cards.asked)
    assertEquals(300, card.neededPx(config, 900.0, 400, inverted = false))
  }

  @Test
  fun aPixelOffTheCardIsOnIt() {
    val card = RestingCard(Cards(300))
    card.take(config, 1200.0, 400)
    assertEquals(0, card.neededPx(config, 1199.0, 400, inverted = false))
  }

  @Test
  fun aListThatScrolledHasNoCardUntilItRestsAgain() {
    val card = RestingCard(Cards(300))
    card.take(config, 1200.0, 400)
    card.forget()
    assertEquals(0, card.neededPx(config, 700.0, 400, inverted = false))
    card.take(config, 600.0, 400)
    assertEquals(-100, card.neededPx(config, 700.0, 400, inverted = false))
  }

  @Test
  fun aCardThatIsGoneMovesNothing() {
    val card = RestingCard(Cards(100))
    card.take(config, 1200.0, 400)
    assertEquals(0, card.neededPx(config, 300.0, 400, inverted = false))
  }
}
