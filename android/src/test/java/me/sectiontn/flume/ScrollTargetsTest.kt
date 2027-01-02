package me.sectiontn.flume

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScrollTargetsTest {
  @Test
  fun theOffsetPlacesTheItemByViewPosition() {
    assertEquals(0, ScrollTargets.offsetPx(0f, 0, 1000, 100))
    assertEquals(900, ScrollTargets.offsetPx(1f, 0, 1000, 100))
    assertEquals(460, ScrollTargets.offsetPx(0.5f, 10, 1000, 100))
  }

  @Test
  fun anIndexSmoothScrollAimsInTheWholeViewport() {
    // A 1000 px list with 100 px of padding at the top and 40 at the bottom, so the box RecyclerView passes is 100 to 960.
    assertEquals(-200, ScrollTargets.smoothDt(200, 300, 100, 960, 0f, -100, reverse = false, viewportPx = 1000))
    assertEquals(700, ScrollTargets.smoothDt(200, 300, 100, 960, 1f, -100, reverse = false, viewportPx = 1000))
    assertEquals(700, ScrollTargets.smoothDt(200, 300, 100, 960, 0f, -40, reverse = true, viewportPx = 1000))
    assertEquals(-200, ScrollTargets.smoothDt(200, 300, 100, 960, 1f, -40, reverse = true, viewportPx = 1000))
  }

  @Test
  fun anIndexLandsOnTheViewportEdgeAndTheEndKeepsThePadding() {
    // A 1934 px list with 262 px of padding at the top and 105 at the bottom, rows of 189 px, as at 2.625 with 100 and 40 dp.
    val top = 262
    fun startPx(target: JumpTarget, viewPosition: Float, spreadPx: Int): Int {
      val padded = ScrollTargets.padded(target)
      return top + ScrollTargets.offsetPx(viewPosition, ScrollTargets.targetViewOffsetPx(0, padded, top), spreadPx, 189)
    }
    assertEquals(0, startPx(JumpTarget.Index(50), 0f, 1934))
    assertEquals(1934 - 189, startPx(JumpTarget.Index(50), 1f, 1934))
    assertEquals(1934 - 105 - 189, startPx(JumpTarget.End, 1f, 1934 - 262 - 105))
    assertEquals(top, startPx(JumpTarget.Position(0), 0f, 1934 - 262 - 105))
  }

  @Test
  fun theSmoothDeltaAimsAtTheSameSpot() {
    assertEquals(-200, ScrollTargets.smoothDt(200, 300, 0, 1000, 0f, 0, reverse = false))
    assertEquals(700, ScrollTargets.smoothDt(200, 300, 0, 1000, 1f, 0, reverse = false))
    assertEquals(700, ScrollTargets.smoothDt(200, 300, 0, 1000, 0f, 0, reverse = true))
    assertEquals(-200, ScrollTargets.smoothDt(200, 300, 0, 1000, 1f, 0, reverse = true))
  }

  @Test
  fun theHeaderOverATargetIsTheOneItsSectionPins() {
    val sticky = intArrayOf(0, 5, 9)
    assertEquals(5, ScrollTargets.headerOver(sticky, 7, inverted = false))
    assertEquals(0, ScrollTargets.headerOver(sticky, 5, inverted = false))
    assertNull(ScrollTargets.headerOver(sticky, 0, inverted = false))
    assertEquals(9, ScrollTargets.headerOver(sticky, 7, inverted = true))
    assertNull(ScrollTargets.headerOver(sticky, 9, inverted = true))
  }

  @Test
  fun aTargetBelowAHeaderTakesItsPlaceInTheAreaTheHeaderLeaves() {
    fun startPx(viewPosition: Float) =
      ScrollTargets.offsetPx(viewPosition, ScrollTargets.headerLeadPx(40, viewPosition, inverted = false), 600, 50)
    assertEquals(40, startPx(0f))
    assertEquals(40 + (600 - 40 - 50) / 2, startPx(0.5f))
    assertEquals(600 - 50, startPx(1f))
    assertEquals(0, ScrollTargets.headerLeadPx(40, 0f, inverted = true))
    assertEquals(-40, ScrollTargets.headerLeadPx(40, 1f, inverted = true))
  }

  @Test
  fun theHeaderThatPinsAtALandingIsTheOneOverItsFirstRowOnScreen() {
    val sticky = intArrayOf(0, 20, 40)
    assertEquals(listOf(20), ScrollTargets.pinnedOver(sticky, listOf(30..39), inverted = false))
    // A header that lands at the top pins itself.
    assertEquals(listOf(40), ScrollTargets.pinnedOver(sticky, listOf(40..49), inverted = false))
    assertEquals(listOf(0), ScrollTargets.pinnedOver(sticky, listOf(1..10), inverted = false))
    assertEquals(listOf(40), ScrollTargets.pinnedOver(sticky, listOf(30..39), inverted = true))
    assertEquals(emptyList<Int>(), ScrollTargets.pinnedOver(intArrayOf(), listOf(30..39), inverted = false))
    assertEquals(emptyList<Int>(), ScrollTargets.pinnedOver(sticky, listOf(IntRange.EMPTY), inverted = false))
  }

  @Test
  fun aGlideAlsoPinsTheHeadersItPasses() {
    val sticky = intArrayOf(5, 10, 15, 20, 25)
    assertEquals(listOf(10, 15, 20), ScrollTargets.pinnedOver(sticky, listOf(12..19, 21..28), inverted = false).sorted())
    assertEquals(listOf(10, 15, 20), ScrollTargets.pinnedOver(sticky, listOf(21..28, 12..19), inverted = false).sorted())
    // Nothing pins above the first header.
    assertEquals(listOf(5, 10), ScrollTargets.pinnedOver(sticky, listOf(1..9, 11..19), inverted = false).sorted())
    assertEquals(listOf(20, 25), ScrollTargets.pinnedOver(sticky, listOf(12..19, 15..23), inverted = true).sorted())
  }

  @Test
  fun aLandingUnderAHeaderCoversTheRowsTheHeaderHides() {
    // 250 of header hides three rows of 100.
    assertEquals(47..57, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, beforePx = 250))
    // Inverted the header is at the far end, so the rows it hides come after the target.
    assertEquals(43..53, ScrollTargets.landedRows(50, 1f, 1000, 100, { 100 }, beforePx = -250))
  }

  @Test
  fun aLandingCoversTheRowsAViewOffsetBringsIn() {
    assertEquals(47..56, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, beforePx = 300))
    assertEquals(50..62, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, beforePx = -300))
    // However large the offset is, no more than a screen on each side.
    assertEquals(40, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, beforePx = 5000).first)
    assertEquals(69, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, beforePx = -5000).last)
  }

  @Test
  fun aLandingAtAnEndOfTheListCoversTheWholeScreenThere() {
    // Row 97 asked for at the top, but the list stops at its end.
    assertEquals(90..99, ScrollTargets.landedRows(97, 0f, 1000, 100, { 100 }))
    assertEquals(0..9, ScrollTargets.landedRows(2, 1f, 1000, 100, { 100 }))
    assertEquals(0..3, ScrollTargets.landedRows(1, 0f, 1000, 4, { 100 }))
    // The padding at that end takes its part of the screen.
    assertEquals(92..99, ScrollTargets.landedRows(97, 0f, 1000, 100, { 100 }, endPaddingPx = 200))
    assertEquals(0..7, ScrollTargets.landedRows(2, 1f, 1000, 100, { 100 }, startPaddingPx = 200))
  }

  @Test
  fun aListShorterThanItsPaddingStillLands() {
    assertEquals(99..99, ScrollTargets.landedRows(99, 1f, 100, 100, { 100 }, startPaddingPx = 120, endPaddingPx = 120, padded = true))
    assertEquals(99..99, ScrollTargets.landedRows(99, 1f, 0, 100, { 100 }, startPaddingPx = 120, endPaddingPx = 120, padded = true))
  }

  @Test
  fun aTargetInsideThePaddingAlsoCoversTheRowsUnderIt() {
    // Row 99 ends at 800, so rows 92 and 93 show under the padding at the top.
    assertEquals(92..99, ScrollTargets.landedRows(99, 1f, 1000, 100, { 100 }, startPaddingPx = 200, endPaddingPx = 200, padded = true))
    assertEquals(48..57, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, startPaddingPx = 200, endPaddingPx = 200, padded = true))
  }

  @Test
  fun aTargetOfAnInvertedListLandsAboveTheKeyboard() {
    // The row starts at 300, so three rows show behind the keyboard.
    assertEquals(47..56, ScrollTargets.landedRows(50, 0f, 1000, 100, { 100 }, startPaddingPx = 300, startRoomPx = 300))
    // At the far end it touches the edge of the list, 600 from the keyboard.
    assertEquals(41..50, ScrollTargets.landedRows(50, 1f, 1000, 100, { 100 }, startPaddingPx = 300, startRoomPx = 300))
  }

  @Test
  fun aScrollOfTheFrameThatClosesTheKeyboardGoesWithItsRoom() {
    val asked = JumpTarget.Offset(336.0)
    assertEquals(JumpTarget.Offset(0.0), ScrollTargets.withRoom(asked, -336, inverted = true))
    // As the room opens the scroll is meant for it, and an upright list has the room past its end.
    assertEquals(asked, ScrollTargets.withRoom(asked, 336, inverted = true))
    assertEquals(asked, ScrollTargets.withRoom(asked, -336, inverted = false))
  }

  @Test
  fun aTargetWithoutALengthTakesNoRoomFromTheRowsAfterIt() {
    val lengths = { at: Int -> if (at == 50) 0 else if (at == 49) 900 else 100 }
    assertEquals(50..60, ScrollTargets.landedRows(50, 0f, 1000, 100, lengths))
  }

  @Test
  fun aGridLandingAtTheEndStartsOnAWholeRow() {
    assertEquals(80..99, ScrollTargets.landedRows(96, 0f, 1000, 100, { if (it % 2 == 0) 100 else 0 }))
  }

  @Test
  fun aCorrectionFollowsItsRowWhenRowsComeAndGo() {
    val pending = PendingAlign(12, 0f, 0, 40, headers = listOf(10), headerPx = 30)
    val moved = AlignCorrection.follow(pending) { it + 5 }
    assertEquals(17, moved?.position)
    assertEquals(listOf(15), moved?.headers)
    assertNull(AlignCorrection.follow(pending) { if (it == 12) null else it })
    assertNull(AlignCorrection.follow(pending) { if (it == 10) null else it })
    assertEquals(9, AlignCorrection.follow(PendingAlign(12, 0f, 0, 40)) { it - 3 }?.position)
  }

  @Test
  fun aHeaderThatMeasuresLateMovesTheTargetWithIt() {
    val pending = PendingAlign(50, 0f, 100, 40, overPadding = true, headers = listOf(40), headerPx = 100)
    val measured = AlignCorrection.underHeader(pending, 40, inverted = false)
    assertEquals(40, measured.viewOffsetPx)
    assertEquals(40, AlignCorrection.offsetPx(measured, targetReady = true, targetLengthPx = 40, targetStartPx = 100, viewportPx = 600))
    assertEquals(measured, AlignCorrection.underHeader(measured, 40, inverted = false))
    // At the end of the viewport the header takes nothing from the target.
    val atEnd = PendingAlign(50, 1f, 0, 40, headers = listOf(40), headerPx = 100)
    assertEquals(0, AlignCorrection.underHeader(atEnd, 40, inverted = false).viewOffsetPx)
  }

  @Test
  fun indicesAreClampedToTheList() {
    assertEquals(9, ScrollTargets.clampIndex(12, 10))
    assertEquals(0, ScrollTargets.clampIndex(-1, 10))
    assertNull(ScrollTargets.clampIndex(0, 0))
  }

  private fun speed(distancePx: Int, laidOutPx: Int) = ScrollTargets.speedMsPerPx(0.06f, distancePx, laidOutPx, minMs = 250, budgetMs = 400)

  @Test
  fun aLongJumpSpeedsUpToFitTheBudget() {
    assertEquals(0.06f, speed(6000, 200), 0.0001f)
    assertEquals(0.004f, speed(100000, 200), 0.0001f)
    assertEquals(0.06f, speed(0, 200), 0.0001f)
  }

  @Test
  fun aShortScrollLastsAsLongAsAScrollViews() {
    // The whole way is laid out, so RecyclerView slows down over all of it: px * speed / 0.3356.
    assertEquals(250f, 171 * speed(171, 1000) / 0.3356f, 0.5f)
    assertEquals(250f, 1000 * speed(1000, 1000) / 0.3356f, 0.5f)
    // 800 px at full speed, then the last 200 slowing down.
    assertEquals(250f, 800 * speed(1000, 200) + 200 * speed(1000, 200) / 0.3356f, 0.5f)
  }

  @Test
  fun landingAtTheTopKeepsRowZeroAtThePadding() {
    assertEquals(0, ScrollTargets.landingViewOffsetPx(OffsetLanding(0, -16.0), 16))
  }

  @Test
  fun landingMidRow() {
    assertEquals(-50, ScrollTargets.landingViewOffsetPx(OffsetLanding(2, 34.0), 16))
  }

  @Test
  fun anOffsetGlideKeepsGoingWhenNewDataLeavesItsLanding() {
    val aimed = JumpLanding(40, -28, 12)
    assertFalse(ScrollTargets.resendsOnData(false, JumpTarget.Offset(3000.0), aimed, JumpLanding(40, -28, 12)))
  }

  @Test
  fun anOffsetGlideStartsAgainWhenNewDataMovesItsLanding() {
    val aimed = JumpLanding(40, -28, 12)
    assertTrue(ScrollTargets.resendsOnData(false, JumpTarget.Offset(3000.0), aimed, JumpLanding(43, -28, 12)))
    assertTrue(ScrollTargets.resendsOnData(false, JumpTarget.Offset(3000.0), aimed, JumpLanding(40, -50, 34)))
    assertTrue(ScrollTargets.resendsOnData(false, JumpTarget.Offset(3000.0), aimed, null))
  }

  @Test
  fun anOffsetGlideAimsAtTheRowsItMeasuredOnTheWay() {
    val aimed = JumpLanding(54, -87, 87)
    val measured = JumpLanding(41, -134, 134)
    assertEquals(measured, ScrollTargets.glideRetarget(JumpTarget.Offset(7875.0), aimed, measured))
    assertNull(ScrollTargets.glideRetarget(JumpTarget.Offset(7875.0), aimed, aimed))
  }

  @Test
  fun anOffsetAtOrPastTheEndLandsAsTheEnd() {
    assertTrue(ScrollTargets.landsAtEnd(10000.0, 6200.0, 500))
    assertTrue(ScrollTargets.landsAtEnd(5700.0, 6200.0, 500))
    assertFalse(ScrollTargets.landsAtEnd(3000.0, 6200.0, 500))
    assertFalse(ScrollTargets.landsAtEnd(300.0, 200.0, 500))
  }

  @Test
  fun anOffsetPastTheEndLandsAtTheEndAsItStandsThen() {
    assertEquals(5700.0, ScrollTargets.landingOffsetPx(10000.0, 6200.0, 500), 0.0)
    assertEquals(3000.0, ScrollTargets.landingOffsetPx(3000.0, 6200.0, 500), 0.0)
    assertEquals(0.0, ScrollTargets.landingOffsetPx(300.0, 200.0, 500), 0.0)
  }

  @Test
  fun slowingDownTakesThreeTimesTheTimeOfFullSpeed() {
    assertEquals(31, ScrollTargets.decelerationMs(0.06f, 171))
    assertEquals(0, ScrollTargets.decelerationMs(0.06f, 0))
  }

  @Test
  fun aScrollThatTakesOverAnotherEndsWhenItWouldHave() {
    val clock = GlideClock(250)
    assertEquals(250, clock.leftMs(1000L))
    assertEquals(170, clock.leftMs(1080L))
    assertEquals(0, clock.leftMs(1400L))
    clock.restart()
    assertEquals(250, clock.leftMs(1500L))
  }

  @Test
  fun aGlideTailLeavesTheDistanceItsCurveHasNotRun() {
    val decelerate = { t: Float -> 1f - (1f - t) * (1f - t) }
    val up = GlideTail(-1000, 100, 50L, decelerate)
    assertEquals(-1000, up.remainingPx(50L))
    assertEquals(-250, up.remainingPx(100L))
    assertEquals(0, up.remainingPx(400L))
    assertEquals(50, up.remainingMs(100L))
    assertEquals(0, up.remainingMs(400L))
  }

  @Test
  fun anOffsetGlideNeedsTheDistanceLeftToItsOffset() {
    assertEquals(-63, ScrollTargets.neededPx(3675.0, 3738.0, inverted = false))
    assertEquals(63, ScrollTargets.neededPx(3675.0, 3738.0, inverted = true))
  }

  @Test
  fun theLastSegmentTurnsOnlyWhenRowsMeasuredUnderItMovedItsEnd() {
    assertEquals(-313, ScrollTargets.steeredTail(-313, -250))
    assertNull(ScrollTargets.steeredTail(-251, -250))
    assertNull(ScrollTargets.steeredTail(-250, -250))
  }

  @Test
  fun aNaNOffsetScrollsToTheStart() {
    assertEquals(0.0, ScrollTargets.commandOffsetDp(Double.NaN), 0.0)
    assertEquals(120.0, ScrollTargets.commandOffsetDp(120.0), 0.0)
  }

  @Test
  fun onlyAnOffsetGlideWithALandingIsAimedAgain() {
    val aimed = JumpLanding(54, -87, 87)
    assertNull(ScrollTargets.glideRetarget(JumpTarget.Index(54), aimed, JumpLanding(41, 0, 0)))
    assertNull(ScrollTargets.glideRetarget(JumpTarget.Offset(7875.0), aimed, null))
  }

  @Test
  fun aResetOrAnIndexSendsTheCommandAgain() {
    val aimed = JumpLanding(40, -28, 12)
    assertTrue(ScrollTargets.resendsOnData(true, JumpTarget.Offset(3000.0), aimed, aimed))
    assertTrue(ScrollTargets.resendsOnData(false, JumpTarget.Index(39), aimed, aimed))
  }

  @Test
  fun theInitialIndexCountsDataAndClampsToTheEnd() {
    val rows = ListRows(header = true, dataCount = 10, footer = true)
    assertEquals(4, ScrollTargets.initialPosition(3, rows))
    assertEquals(11, ScrollTargets.initialPosition(40, rows))
  }

  @Test
  fun alignmentAtTheStartNeedsNoLength() {
    assertFalse(ScrollTargets.needsLength(0f))
    assertTrue(ScrollTargets.needsLength(0.5f))
  }

  @Test
  fun aFarTargetJumpsToOneScreenBeforeItFirst() {
    assertEquals(507, ScrollTargets.preJump(first = 993, target = 500, perScreen = 7, itemCount = 1000))
    assertEquals(493, ScrollTargets.preJump(first = 10, target = 500, perScreen = 7, itemCount = 1000))
    assertNull(ScrollTargets.preJump(first = 512, target = 500, perScreen = 7, itemCount = 1000))
    assertNull(ScrollTargets.preJump(first = 500, target = 500, perScreen = 0, itemCount = 1000))
  }

  @Test
  fun aReactTargetRealignsUnlessTheAnchorKeepsIt() {
    assertFalse(ScrollTargets.realigns(reactTarget = true, viewPosition = 0f, stacksFromEnd = false))
    assertTrue(ScrollTargets.realigns(reactTarget = true, viewPosition = 0f, stacksFromEnd = true))
    assertTrue(ScrollTargets.realigns(reactTarget = true, viewPosition = 0.5f, stacksFromEnd = false))
    assertFalse(ScrollTargets.realigns(reactTarget = false, viewPosition = 1f, stacksFromEnd = true))
  }

  @Test
  fun aStartAlignedTargetOverThePaddingRealigns() {
    // RecyclerView anchors a relayout on a row inside the padded box, so a row resting over the padding can move.
    assertTrue(ScrollTargets.realigns(reactTarget = true, viewPosition = 0f, stacksFromEnd = false, overPadding = true))
    val pending = PendingAlign(0, 0f, -262, 189, overPadding = true)
    assertEquals(-262, AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 189, targetStartPx = -191, viewportPx = 1934))
    assertNull(AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 189, targetStartPx = -262, viewportPx = 1934))
  }

  @Test
  fun onlyAnIndexStartingBeforeThePaddedEdgeRestsOverThePadding() {
    assertTrue(ScrollTargets.overPadding(JumpTarget.Index(50), -262, 262))
    assertFalse(ScrollTargets.overPadding(JumpTarget.Index(50), 0, 262))
    assertFalse(ScrollTargets.overPadding(JumpTarget.Index(50), -20, 0))
    assertFalse(ScrollTargets.overPadding(JumpTarget.Offset(4000.0), -362, 262))
  }

  @Test
  fun aStartAlignedTargetRealignsWhenTheListStacksFromTheEnd() {
    val pending = PendingAlign(12, 0f, 0, 150, anchoredAtEnd = true)
    assertEquals(0, AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 240, targetStartPx = 230, viewportPx = 1000))
    assertNull(AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 240, targetStartPx = 0, viewportPx = 1000))
  }

  @Test
  fun aTargetThatMeasuresLongerRealigns() {
    val pending = PendingAlign(position = 12, viewPosition = 1f, viewOffsetPx = 0, assumedLengthPx = 150)
    assertEquals(760, AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 240, targetStartPx = 850, viewportPx = 1000))
  }

  @Test
  fun aTargetPushedByRowsAboveItRealigns() {
    val pending = PendingAlign(12, 1f, 0, 150)
    assertEquals(850, AlignCorrection.offsetPx(pending, targetReady = false, targetLengthPx = 0, targetStartPx = 922, viewportPx = 1000))
    assertEquals(850, AlignCorrection.offsetPx(pending, targetReady = false, targetLengthPx = 0, targetStartPx = null, viewportPx = 1000))
  }

  @Test
  fun nothingMovesWhileTheTargetWaitsMatchesOrAlignsAtTheStart() {
    val pending = PendingAlign(12, 1f, 0, 150)
    assertNull(AlignCorrection.offsetPx(pending, targetReady = false, targetLengthPx = 0, targetStartPx = 850, viewportPx = 1000))
    assertNull(AlignCorrection.offsetPx(pending, targetReady = true, targetLengthPx = 150, targetStartPx = 850, viewportPx = 1000))
    assertNull(AlignCorrection.offsetPx(pending.copy(viewPosition = 0f), targetReady = true, targetLengthPx = 240, targetStartPx = 0, viewportPx = 1000))
  }

  private val rows100 = { _: Int -> 100 }

  @Test
  fun anInstantJumpCoversOneScreenAndTheMargins() {
    assertEquals(50..59, ScrollTargets.landedRows(50, 0f, 1000, 100, rows100))
    assertEquals(48..61, ScrollTargets.withMargin(50..59, 100))
    assertEquals(0..5, ScrollTargets.withMargin(0..3, 100))
    assertEquals(94..99, ScrollTargets.withMargin(96..98, 100))
  }

  @Test
  fun anEndAlignedJumpCoversTheScreenAboveTheTarget() {
    assertEquals(41..50, ScrollTargets.landedRows(50, 1f, 1000, 100, rows100))
  }

  @Test
  fun theWindowStaysInsideTheList() {
    assertEquals(0, ScrollTargets.landedRows(0, 0f, 1000, 100, rows100).first)
    assertEquals(99, ScrollTargets.landedRows(99, 0f, 1000, 100, rows100).last)
  }

  @Test
  fun aGridRowsLaterPositionsAddNoLength() {
    assertEquals(50..69, ScrollTargets.landedRows(50, 0f, 1000, 100, { if (it % 2 == 0) 100 else 0 }))
  }

  @Test
  fun aGridRowIsCoveredWithAllItsColumns() {
    assertEquals(48..87, ScrollTargets.landedRows(48, 0f, 1000, 100, { if (it % 4 == 0) 100 else 0 }))
  }

  @Test
  fun anOffsetJumpAlsoHoldsTheRowsLaidOutAheadBeforeItsWindow() {
    assertEquals(16, ScrollTargets.leadFirst(20, 350) { 100 })
    assertEquals(0, ScrollTargets.leadFirst(2, 1000) { 100 })
    assertEquals(20, ScrollTargets.leadFirst(20, 0) { 100 })
  }

  @Test
  fun aGlideKeepsTheRowsNearestTheTarget() {
    assertEquals(464..511, ScrollTargets.glideWindow(0..11, 500..511))
    assertEquals(500..547, ScrollTargets.glideWindow(600..611, 500..511))
    assertEquals(0..30, ScrollTargets.glideWindow(0..11, 19..30))
  }

  @Test
  fun aGlideHasEveryRowOfTwoScreensOfSmallRows() {
    assertEquals(98..167, ScrollTargets.glideWindow(132..167, 98..135))
    assertEquals(98..167, ScrollTargets.glideWindow(98..135, 132..167))
    // The rows on the screen now are there already, so those between them and the target come first.
    assertEquals(102..177, ScrollTargets.glideWindow(70..105, 138..177))
  }

  @Test
  fun theRowsBeforeAMasonryLandingTakeNothingFromItsGlide() {
    // Up, from rows 120 to 143 to rows 100 to 123, with those from 80 on just above the screen.
    assertEquals(80..143, ScrollTargets.glideWindow(120..143, 100..123, lead = 80..123))
    assertEquals(452..511, ScrollTargets.glideWindow(0..11, 488..511, lead = 452..511))
    assertEquals(464..511, ScrollTargets.glideWindow(0..11, 488..511, lead = 480..511))
  }
}
