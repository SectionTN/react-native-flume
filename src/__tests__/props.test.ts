import { createElement } from 'react';
import type { RefreshControlProps } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { openingOf } from '../opening';
import {
  ascendingIndices,
  contentPadding,
  listStyle,
  nativeProps,
  refreshOf,
  resolvePadding,
  settleProps,
} from '../props';
import type { FlumeProps } from '../types';

// Stands in for React Native's RefreshControl.
const RefreshControlStub = (_props: RefreshControlProps) => null;

describe('numColumns', () => {
  it('counts as one column until it is a whole number of them', () => {
    const columns = (numColumns: unknown) =>
      settleProps({ data: [], numColumns: numColumns as number }).numColumns;
    // Math.floor(width / 120) before the width is known, and what plain JavaScript can pass.
    expect([0, -2, Number.NaN, null, undefined, 2.7, 3].map(columns)).toEqual([
      1,
      1,
      1,
      1,
      undefined,
      2,
      3,
    ]);
  });
});

describe('masonry', () => {
  const wall = (props: Partial<FlumeProps<object>>, warn = vi.fn()) => {
    const { masonry, masonryInTurn } = nativeProps({ data: [], masonry: true, ...props }, warn);
    return { masonry, masonryInTurn, warned: warn.mock.calls.flat() };
  };

  it('puts items under the shortest column, or in turn without optimizeItemArrangement', () => {
    const off = { masonry: true, masonryInTurn: false, warned: [] };
    expect(wall({ numColumns: 2 })).toEqual(off);
    expect(wall({ numColumns: 2, optimizeItemArrangement: true })).toEqual(off);
    expect(wall({ numColumns: 2, optimizeItemArrangement: false }).masonryInTurn).toBe(true);
    expect(wall({ numColumns: 2, masonry: false }).masonry).toBe(false);
  });

  it('spaces its items with one gap, which a grid gives to its columns alone', () => {
    const gaps = (masonry: boolean, columnWrapperStyle: object) =>
      nativeProps({ data: [], numColumns: 2, masonry, columnWrapperStyle }, vi.fn());
    expect(gaps(false, { gap: 8 })).toMatchObject({ crossGap: 8, gridRowGap: 0 });
    expect(gaps(true, { gap: 8 })).toMatchObject({ crossGap: 8, gridRowGap: 8 });
    expect(gaps(true, { gap: 8, rowGap: 2 })).toMatchObject({ crossGap: 8, gridRowGap: 2 });
  });

  it('needs columns, and has no separators and no rows to snap to', () => {
    const plain = wall({});
    expect(plain.masonry).toBe(false);
    expect(plain.warned).toEqual(['masonry needs numColumns above 1']);
    const warn = vi.fn();
    const native = nativeProps(
      {
        data: [],
        masonry: true,
        numColumns: 2,
        separator: { size: 1, color: 'red' },
        snapToIndices: [2],
        pagingEnabled: true,
        snapToAlignment: 'center',
      },
      warn,
    );
    expect(native).toMatchObject({ separatorSize: 0, snapToIndices: [], snapToAlignment: 'none' });
    expect(warn.mock.calls.flat()).toEqual([
      'a masonry list draws no separators, use gap in columnWrapperStyle to space its items',
      'snapToIndices does nothing in a masonry list',
    ]);
    // An interval has nothing to do with rows.
    const interval = { numColumns: 2, masonry: true, snapToInterval: 50 } as const;
    expect(
      nativeProps({ data: [], ...interval, snapToAlignment: 'center' }, warn).snapToAlignment,
    ).toBe('center');
  });
});

describe('stickyHeaderConfig', () => {
  it('pins the headers at its offset, never above the list', () => {
    const offsetOf = (stickyHeaderConfig?: object) =>
      nativeProps({ data: [], stickyHeaderConfig }, vi.fn()).pinOffset;
    expect(offsetOf({ offset: 44, useNativeDriver: true })).toBe(44);
    expect([offsetOf(), offsetOf({}), offsetOf({ offset: -10 })]).toEqual([0, 0, 0]);
  });
});

describe('stickyListHeader', () => {
  const pins = (props: Partial<FlumeProps<object>>, warn = vi.fn()) =>
    nativeProps({ data: [], stickyListHeader: true, ...props }, warn).pinsListHeader;

  it('stays the same while the header comes and goes', () => {
    expect(pins({ ListHeaderComponent: () => null })).toBe(true);
    // Android sets one prop at a time, so a header that comes with its own flag would land before it pins.
    expect(pins({})).toBe(true);
    expect(pins({ ListHeaderComponent: () => null, stickyListHeader: false })).toBe(false);
  });

  it('says why it does nothing in an inverted list', () => {
    const warn = vi.fn();
    expect(pins({ ListHeaderComponent: () => null, inverted: true }, warn)).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stickyListHeader'));
  });
});

describe('contentPadding', () => {
  it('resolves the padding shorthands like React Native', () => {
    expect(contentPadding({ padding: 4, paddingHorizontal: 8, paddingLeft: 12 })).toMatchObject({
      top: 4,
      left: 12,
      bottom: 4,
      right: 8,
    });
  });

  it('flattens style arrays and maps start and end', () => {
    expect(contentPadding([{ padding: 4 }, { paddingStart: 10, paddingEnd: 6 }])).toMatchObject({
      left: 10,
      right: 6,
    });
  });

  it('reports keys that are not padding, gaps or the background', () => {
    expect(contentPadding({ padding: 4, backgroundColor: 'red', margin: 2 }).unsupported).toEqual([
      'margin',
    ]);
  });
});

describe('listStyle', () => {
  it('fills the free space of its parent, as FlatList does', () => {
    expect(listStyle(undefined, null)).toEqual({ overflow: 'scroll', flexGrow: 1, flexShrink: 1 });
    expect(listStyle([{ margin: 4 }, { height: 'auto' }], null)).toEqual({
      overflow: 'scroll',
      flexGrow: 1,
      flexShrink: 1,
      margin: 4,
      height: 'auto',
    });
  });

  it('keeps the height and the flex it is given', () => {
    expect(listStyle({ height: 96 }, null)).toEqual({ overflow: 'scroll', height: 96 });
    expect(listStyle({ height: '50%' }, null)).toEqual({ overflow: 'scroll', height: '50%' });
    expect(listStyle({ flexGrow: 0 }, null)).toEqual({
      overflow: 'scroll',
      flexGrow: 0,
      flexShrink: 1,
    });
  });

  it('clips its rows, unless its style shows them past its edges', () => {
    expect(listStyle({ height: 96, overflow: 'visible' }, null)).toEqual({
      height: 96,
      overflow: 'visible',
    });
  });

  it('leaves its padding to the content', () => {
    expect(listStyle({ height: 96, padding: 8, paddingStart: 4 }, null)).toEqual({
      overflow: 'scroll',
      height: 96,
    });
  });
});

describe('nativeProps', () => {
  it('insets the content by the padding of style and contentContainerStyle together', () => {
    const warn = vi.fn();
    const props = nativeProps(
      {
        data: [],
        style: { flex: 1, margin: 4, paddingHorizontal: 16, paddingTop: '10%' },
        contentContainerStyle: { padding: 8 },
      },
      warn,
    );
    expect(props).toMatchObject({
      contentPaddingTop: 8,
      contentPaddingLeft: 24,
      contentPaddingBottom: 8,
      contentPaddingRight: 24,
      paddingPercentTop: 0.1,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('flips the padding along the axis of an inverted list, as FlatList flips the whole list', () => {
    const vertical = nativeProps(
      {
        data: [],
        inverted: true,
        style: { paddingTop: 4 },
        contentContainerStyle: { paddingTop: 100, paddingBottom: '10%', paddingLeft: 16 },
      },
      vi.fn(),
    );
    expect(vertical).toMatchObject({
      contentPaddingTop: 0,
      contentPaddingBottom: 104,
      contentPaddingLeft: 16,
      paddingPercentTop: 0.1,
      paddingPercentBottom: 0,
    });
    const horizontal = nativeProps(
      {
        data: [],
        horizontal: true,
        inverted: true,
        contentContainerStyle: { paddingLeft: 100, paddingRight: 40, paddingTop: 8 },
      },
      vi.fn(),
    );
    expect(horizontal).toMatchObject({
      contentPaddingLeft: 40,
      contentPaddingRight: 100,
      contentPaddingTop: 8,
    });
  });

  it('maps the layout props and warns on a horizontal grid', () => {
    const warn = vi.fn();
    const out = nativeProps(
      {
        data: [],
        horizontal: true,
        numColumns: 2,
        inverted: true,
        contentContainerStyle: { paddingTop: 8 },
        drawDistance: 500,
        initialScrollIndex: 3,
      },
      warn,
    );
    expect(out).toMatchObject({
      horizontal: true,
      numColumns: 1,
      inverted: true,
      contentPaddingTop: 8,
      drawDistance: 500,
      initialScrollIndex: 3,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('numColumns does not support horizontal'),
    );
  });

  it('warns once about non-padding keys in contentContainerStyle', () => {
    const warn = vi.fn();
    nativeProps({ data: [], contentContainerStyle: { padding: 4, borderWidth: 1 } }, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('borderWidth'));
  });

  it('names every contentContainerStyle key it lays out when it warns', () => {
    const warn = vi.fn();
    nativeProps(
      {
        data: [],
        contentContainerStyle: {
          padding: 4,
          flexGrow: 1,
          justifyContent: 'center',
          borderWidth: 1,
        },
      },
      warn,
    );
    expect(warn).toHaveBeenCalledWith(
      'contentContainerStyle supports padding, gaps, backgroundColor, flexGrow and justifyContent only; ignored: borderWidth',
    );
  });
});

describe('nativeProps separator', () => {
  it('maps separator to flat props', () => {
    const warn = vi.fn();
    expect(
      nativeProps({ data: [], separator: { size: 1, color: '#ddd', insetStart: 72 } }, warn),
    ).toMatchObject({
      separatorSize: 1,
      separatorColor: '#ddd',
      separatorInsetStart: 72,
      separatorInsetEnd: 0,
    });
  });
});

describe('ascendingIndices', () => {
  it('sorts and dedups sticky header indices', () => {
    expect(ascendingIndices([8, 0, 4, 4])).toEqual([0, 4, 8]);
  });

  it('drops negative sticky indices', () => {
    expect(ascendingIndices([-1, 2, 0])).toEqual([0, 2]);
  });
});

describe('nativeProps scroll events', () => {
  it('emitContentSize is on only with a handler', () => {
    expect(nativeProps({ data: [] }, vi.fn()).emitContentSize).toBe(false);
    expect(nativeProps({ data: [], onContentSizeChange: () => {} }, vi.fn()).emitContentSize).toBe(
      true,
    );
  });

  it('enables scroll events only with a handler', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [] }, warn).emitScrollEvents).toBe(false);
    expect(nativeProps({ data: [], onMomentumScrollEnd: () => {} }, warn)).toMatchObject({
      emitScrollEvents: true,
      scrollEventThrottle: 16,
    });
  });
});

describe('nativeProps viewability', () => {
  it('warns when both viewability thresholds are set', () => {
    const warn = vi.fn();
    expect(
      nativeProps(
        {
          data: [],
          onViewableItemsChanged: () => {},
          viewabilityConfig: {
            itemVisiblePercentThreshold: 50,
            viewAreaCoveragePercentThreshold: 10,
          },
        },
        warn,
      ),
    ).toMatchObject({
      viewabilityConfigs: [{ id: 0, itemVisiblePercentThreshold: 50 }],
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('exactly one'));
  });

  it('sends one config per callback, and none without one', () => {
    const seen = () => {};
    const configs = (props: object) =>
      nativeProps({ data: [], ...props }, vi.fn()).viewabilityConfigs;
    const pair = (percent: number) => ({
      viewabilityConfig: { itemVisiblePercentThreshold: percent },
      onViewableItemsChanged: seen,
    });
    expect(configs({ viewabilityConfig: { minimumViewTime: 5 } })).toEqual([]);
    expect(configs({ viewabilityConfigCallbackPairs: [pair(10), pair(90)] })).toEqual([
      { id: 1, itemVisiblePercentThreshold: 10 },
      { id: 2, itemVisiblePercentThreshold: 90 },
    ]);
    expect(
      configs({
        onViewableItemsChanged: seen,
        viewabilityConfigCallbackPairs: [
          { viewabilityConfig: { minimumViewTime: 5 }, onViewableItemsChanged: null },
          { onViewableItemsChanged: seen },
        ],
      }),
    ).toEqual([{ id: 0 }, { id: 1 }]);
  });
});

describe('nativeProps refresh', () => {
  it('treats null data and null callbacks as not given', () => {
    expect(nativeProps({ data: null, onRefresh: null, onScroll: null }, vi.fn())).toMatchObject({
      refreshEnabled: false,
      emitScrollEvents: false,
    });
  });

  it('reads refresh from a RefreshControl element, which wins over onRefresh', () => {
    const fromElement = () => {};
    const element = createElement(RefreshControlStub, {
      refreshing: true,
      onRefresh: fromElement,
      colors: ['red'],
      tintColor: 'blue',
      progressViewOffset: 20,
    });
    expect(refreshOf({ data: [], onRefresh: () => {}, refreshControl: element })).toEqual({
      onRefresh: fromElement,
      refreshing: true,
      colors: ['red'],
      tintColor: 'blue',
      progressViewOffset: 20,
      enabled: true,
    });
  });

  it('keeps refresh off when the RefreshControl element is disabled', () => {
    const element = createElement(RefreshControlStub, {
      refreshing: false,
      onRefresh: () => {},
      enabled: false,
    });
    expect(nativeProps({ data: [], refreshControl: element }, vi.fn()).refreshEnabled).toBe(false);
  });

  it('reads the config object of 0.1 with the top-level props', () => {
    const onRefresh = () => {};
    expect(
      refreshOf({ data: [], onRefresh, refreshing: false, refreshControl: { colors: ['red'] } }),
    ).toEqual({
      onRefresh,
      refreshing: false,
      colors: ['red'],
      progressViewOffset: 0,
      enabled: true,
    });
  });

  it('enables refresh only with onRefresh', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [], refreshing: true }, warn).refreshEnabled).toBe(false);
    expect(
      nativeProps(
        {
          data: [],
          onRefresh: () => {},
          refreshControl: { colors: ['#f00'], progressViewOffset: 20 },
        },
        warn,
      ),
    ).toMatchObject({
      refreshEnabled: true,
      refreshColors: ['#f00'],
      refreshProgressViewOffset: 20,
    });
  });
});

describe('nativeProps scroll props', () => {
  it('maps the scroll props', () => {
    const warn = vi.fn();
    expect(
      nativeProps(
        {
          data: [],
          decelerationRate: 'fast',
          keyboardShouldPersistTaps: 'handled',
          onPress: () => {},
        },
        warn,
      ),
    ).toMatchObject({
      decelerationRate: 0.99,
      keyboardShouldPersistTaps: 'handled',
      rowsPressable: true,
    });
    expect(nativeProps({ data: [], decelerationRate: 0.995 }, warn)).toMatchObject({
      decelerationRate: 0.995,
      rowsPressable: false,
    });
  });

  it('sends the snap points sorted, without the ones no list can reach', () => {
    const given = nativeProps(
      {
        data: [],
        snapToOffsets: [900, Number.NaN, 0, 350, Number.POSITIVE_INFINITY],
        snapToIndices: [6, -1, 3, 6],
        snapToAlignment: 'center',
        snapToStart: false,
      },
      () => {},
    );
    expect(given).toMatchObject({
      snapToOffsets: [0, 350, 900],
      snapToIndices: [3, 6],
      snapToAlignment: 'center',
      snapToStart: false,
      snapToEnd: true,
    });
  });

  it('snaps to no interval that is not a positive number', () => {
    const interval = (snapToInterval: number) =>
      nativeProps({ data: [], snapToInterval }, () => {}).snapToInterval;
    expect([260, 0, -5, Number.NaN, Number.POSITIVE_INFINITY].map(interval)).toEqual([
      260, 0, 0, 0, 0,
    ]);
  });

  it('keeps a horizontal list from bouncing vertically unless asked', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [], horizontal: true }, warn).alwaysBounceVertical).toBe(false);
    expect(nativeProps({ data: [] }, warn).alwaysBounceVertical).toBe(true);
    expect(nativeProps({ data: [], alwaysBounceVertical: false }, warn).alwaysBounceVertical).toBe(
      false,
    );
  });

  it('passes the interactive keyboard dismiss mode through', () => {
    const warn = vi.fn();
    expect(
      nativeProps({ data: [], keyboardDismissMode: 'interactive' }, warn).keyboardDismissMode,
    ).toBe('interactive');
  });
});

describe('nativeProps anchoring', () => {
  it('sends the anchoring config complete, so an unset threshold never reads as 0', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [] }, warn).maintainVisibleContentPosition).toEqual({
      disabled: false,
      autoscrollToTopThreshold: -1,
      autoscrollToBottomThreshold: -1,
      animateAutoScrollToBottom: true,
      startRenderingFromBottom: false,
    });
    expect(
      nativeProps(
        { data: [], maintainVisibleContentPosition: { autoscrollToBottomThreshold: 0 } },
        warn,
      ).maintainVisibleContentPosition?.autoscrollToBottomThreshold,
    ).toBe(0);
  });

  it('treats the nullable props of FlatList and FlashList as not given', () => {
    expect(
      nativeProps(
        {
          data: [],
          horizontal: null,
          inverted: null,
          viewabilityConfig: null,
          onEndReachedThreshold: null,
          onStartReachedThreshold: null,
          refreshing: null,
        },
        vi.fn(),
      ),
    ).toMatchObject({
      horizontal: false,
      inverted: false,
      viewabilityConfigs: [],
      endReachedThreshold: 2,
      startReachedThreshold: 2,
      refreshing: false,
    });
  });

  it('accepts the anchoring shapes of FlatList and LegendList', () => {
    const anchoring = (value: FlumeProps<unknown>['maintainVisibleContentPosition']) =>
      nativeProps({ data: [], maintainVisibleContentPosition: value }, vi.fn())
        .maintainVisibleContentPosition;
    expect(anchoring(false)?.disabled).toBe(true);
    expect(anchoring({ data: false, size: false })?.disabled).toBe(true);
    expect(anchoring({ data: true })?.disabled).toBe(false);
    expect(anchoring(true)).toEqual(anchoring(undefined));
    expect(anchoring(null)).toEqual(anchoring(undefined));
    expect(anchoring({ minIndexForVisible: 0, autoscrollToTopThreshold: 10 })).toMatchObject({
      disabled: false,
      autoscrollToTopThreshold: 10,
    });
    expect(
      anchoring({ minIndexForVisible: 0, autoscrollToTopThreshold: null })
        ?.autoscrollToTopThreshold,
    ).toBe(-1);
  });
});

describe('nativeProps end follow', () => {
  const follow = (props: Omit<FlumeProps<unknown>, 'data'>, warn = vi.fn()) =>
    nativeProps({ data: [], ...props }, warn).endFollow;
  const every = {
    onData: true,
    appendOnly: false,
    onItemLayout: true,
    onComponentLayout: true,
    onViewport: true,
  };

  it('sends the follow config complete, and off unless a list asks for it', () => {
    const off = {
      enabled: false,
      thresholdViewports: -1,
      thresholdPoints: -1,
      animateAppend: false,
      ...every,
    };
    expect(follow({})).toEqual(off);
    expect(follow({ maintainScrollAtEnd: false })).toEqual(off);
    expect(follow({ maintainScrollAtEndThreshold: 0.25 })).toEqual(off);
  });

  it('maintainScrollAtEnd true follows every trigger without animation', () => {
    expect(follow({ maintainScrollAtEnd: true })).toEqual({
      enabled: true,
      thresholdViewports: 0.1,
      thresholdPoints: -1,
      animateAppend: false,
      ...every,
    });
    expect(follow({ maintainScrollAtEnd: {} })).toEqual(follow({ maintainScrollAtEnd: true }));
  });

  it('maintainScrollAtEnd on picks its triggers', () => {
    expect(follow({ maintainScrollAtEnd: { on: { itemLayout: true } } })).toMatchObject({
      enabled: true,
      onData: false,
      appendOnly: false,
      onItemLayout: true,
      onComponentLayout: false,
      onViewport: false,
    });
    expect(
      follow({ maintainScrollAtEnd: { on: { footerLayout: true, layout: true } } }),
    ).toMatchObject({
      onData: false,
      onItemLayout: false,
      onComponentLayout: true,
      onViewport: true,
    });
    expect(follow({ maintainScrollAtEnd: { on: { dataAppend: true } } })).toMatchObject({
      onData: false,
      appendOnly: true,
    });
    expect(
      follow({ maintainScrollAtEnd: { on: { dataChange: true, dataAppend: true } } }),
    ).toMatchObject({ onData: true, appendOnly: false });
  });

  it('maintainScrollAtEnd animated animates appends only', () => {
    expect(follow({ maintainScrollAtEnd: { animated: true } })).toMatchObject({
      animateAppend: true,
      ...every,
    });
  });

  it('maintainScrollAtEndThreshold sets the viewport threshold', () => {
    expect(
      follow({ maintainScrollAtEnd: true, maintainScrollAtEndThreshold: 0.25 })?.thresholdViewports,
    ).toBe(0.25);
  });

  it('autoscrollToBottomThreshold follows every trigger', () => {
    expect(
      follow({ maintainVisibleContentPosition: { autoscrollToBottomThreshold: 0.2 } }),
    ).toEqual({
      enabled: true,
      thresholdViewports: 0.2,
      thresholdPoints: -1,
      animateAppend: true,
      ...every,
    });
    expect(
      follow({
        maintainVisibleContentPosition: {
          autoscrollToBottomThreshold: 0.2,
          animateAutoScrollToBottom: false,
        },
      })?.animateAppend,
    ).toBe(false);
  });

  // FlatList measures its top threshold from the content start, the visual bottom of an inverted list.
  it('inverted FlatList top threshold follows the visual bottom in points', () => {
    const flatList = { minIndexForVisible: 0, autoscrollToTopThreshold: 10 };
    const sent = nativeProps(
      { data: [], inverted: true, maintainVisibleContentPosition: flatList },
      vi.fn(),
    );
    expect(sent.endFollow).toEqual({
      enabled: true,
      thresholdViewports: -1,
      thresholdPoints: 10,
      animateAppend: true,
      ...every,
    });
    expect(sent.maintainVisibleContentPosition?.autoscrollToTopThreshold).toBe(-1);
    expect(follow({ maintainVisibleContentPosition: flatList })?.enabled).toBe(false);
    expect(
      follow({
        inverted: true,
        maintainVisibleContentPosition: { minIndexForVisible: 0, autoscrollToTopThreshold: null },
      })?.enabled,
    ).toBe(false);
  });

  // FlashList hands its top threshold to React Native's ScrollView, which counts it from the content start too.
  it('inverted FlashList top threshold follows the visual bottom in points', () => {
    const top = { autoscrollToTopThreshold: 10 };
    const sent = nativeProps(
      { data: [], inverted: true, maintainVisibleContentPosition: top },
      vi.fn(),
    );
    expect(sent.endFollow).toMatchObject({
      enabled: true,
      thresholdViewports: -1,
      thresholdPoints: 10,
      animateAppend: true,
    });
    expect(sent.maintainVisibleContentPosition?.autoscrollToTopThreshold).toBe(-1);
    expect(follow({ maintainVisibleContentPosition: top })?.enabled).toBe(false);
  });

  // React Native never autoscrolls when the offset cannot fall under the threshold.
  it('a negative or NaN inverted top threshold does not follow', () => {
    for (const threshold of [-1, Number.NaN]) {
      const warn = vi.fn();
      const anchoring = { minIndexForVisible: 0, autoscrollToTopThreshold: threshold };
      expect(
        follow({ inverted: true, maintainVisibleContentPosition: anchoring }, warn)?.enabled,
      ).toBe(false);
      follow(
        { inverted: true, maintainScrollAtEnd: true, maintainVisibleContentPosition: anchoring },
        warn,
      );
      expect(warn).not.toHaveBeenCalled();
    }
  });

  it('following stays on when anchoring is off', () => {
    expect(
      follow({ maintainVisibleContentPosition: false, maintainScrollAtEnd: true })?.enabled,
    ).toBe(true);
    expect(
      follow({
        maintainVisibleContentPosition: { disabled: true, autoscrollToBottomThreshold: 0.2 },
      })?.enabled,
    ).toBe(true);
  });

  it('maintainScrollAtEnd wins over autoscrollToBottomThreshold with one warning', () => {
    const warn = vi.fn();
    expect(
      follow(
        {
          maintainScrollAtEnd: true,
          maintainVisibleContentPosition: { autoscrollToBottomThreshold: 0.2 },
        },
        warn,
      ),
    ).toMatchObject({ thresholdViewports: 0.1, animateAppend: false });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('maintainScrollAtEnd');
  });

  it('maintainScrollAtEnd wins over an inverted top threshold with one warning', () => {
    const flatList = { minIndexForVisible: 0, autoscrollToTopThreshold: 10 };
    const warn = vi.fn();
    expect(
      follow(
        { inverted: true, maintainScrollAtEnd: true, maintainVisibleContentPosition: flatList },
        warn,
      ),
    ).toMatchObject({ thresholdViewports: 0.1, thresholdPoints: -1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe(
      'maintainScrollAtEnd takes precedence over autoscrollToTopThreshold',
    );
    const upright = vi.fn();
    follow({ maintainScrollAtEnd: true, maintainVisibleContentPosition: flatList }, upright);
    expect(upright).not.toHaveBeenCalled();
  });

  it('the bottom threshold wins over an inverted top threshold with one warning', () => {
    const warn = vi.fn();
    expect(
      follow(
        {
          inverted: true,
          maintainVisibleContentPosition: {
            autoscrollToBottomThreshold: 0.2,
            autoscrollToTopThreshold: 10,
          },
        },
        warn,
      ),
    ).toMatchObject({ thresholdViewports: 0.2, thresholdPoints: -1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toBe(
      'autoscrollToBottomThreshold takes precedence over autoscrollToTopThreshold',
    );
  });
});

describe('nativeProps estimates', () => {
  it('passes estimatedItemSize, -1 when absent', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [], estimatedItemSize: 72 }, warn).estimatedItemSize).toBe(72);
    expect(nativeProps({ data: [] }, warn).estimatedItemSize).toBe(-1);
  });

  describe('estimatedItemSize from getItemLayout', () => {
    const ten = Array.from({ length: 10 }, (_, i) => i);
    const every =
      (stride: number, length = stride) =>
      (_: unknown, index: number) => ({
        length,
        offset: 100 + stride * index,
        index,
      });
    const sizeOf = (props: object) =>
      nativeProps({ data: ten, ...props } as never, vi.fn()).estimatedItemSize;

    it('takes the distance between two rows', () => {
      expect(sizeOf({ getItemLayout: every(44) })).toBe(44);
      expect(sizeOf({ getItemLayout: every(45, 44) })).toBe(45);
    });

    it('leaves rows of different lengths to be measured', () => {
      const offsets = [0, 30, 90];
      const getItemLayout = (_: unknown, index: number) => ({
        length: 60,
        offset: offsets[index] as number,
        index,
      });
      expect(sizeOf({ data: [1, 2, 3], getItemLayout })).toBe(-1);
    });

    it('does not take rows that differ for equal ones', () => {
      const listOf = (heights: number[], props = {}) =>
        sizeOf({
          data: heights,
          getItemLayout: (_: unknown, index: number) => ({
            length: heights[index] ?? 0,
            offset: heights.slice(0, index).reduce((sum, height) => sum + height, 0),
            index,
          }),
          ...props,
        });
      expect(listOf([50, 50, 50, 50])).toBe(50);
      expect(listOf([50, 80])).toBe(-1);
      expect(listOf([50, 50, 400])).toBe(-1);
      // The last one starts where rows of 60 would put it.
      expect(listOf([60, 40, 80, 60, 40, 80, 60])).toBe(-1);
      expect(listOf([50, 50, 50, 50], { masonry: true, numColumns: 2 })).toBe(-1);
    });

    it('stays the same when rows are added', () => {
      const sizes = [2, 10, 333].map((length) =>
        sizeOf({ data: Array.from({ length }, (_, i) => i), getItemLayout: every(44.3) }),
      );
      expect(new Set(sizes).size).toBe(1);
      expect(sizes[0]).toBeCloseTo(44.3);
    });

    it('keeps the opening position of a list it has no length for', () => {
      const initialScrollIndex = { index: 5, viewPosition: 0.5, viewOffset: 10 };
      const props = settleProps({ data: [], initialScrollIndex, getItemLayout: every(44) });
      expect(nativeProps(props, vi.fn())).toMatchObject({
        initialScrollIndex: 5,
        initialViewPosition: 0.5,
        initialViewOffset: 10,
      });
    });

    it('leaves out the gap and the separator, which Flume adds itself', () => {
      const props = { getItemLayout: every(52), contentContainerStyle: { gap: 8 } };
      expect(sizeOf(props)).toBe(44);
      expect(sizeOf({ ...props, separator: { size: 2 } })).toBe(42);
    });

    it('takes the length of an only row', () => {
      expect(sizeOf({ data: [1], getItemLayout: every(45, 44) })).toBe(44);
    });

    it('asks for the rows of a grid, as FlatList does', () => {
      const getItemLayout = vi.fn(every(44));
      expect(sizeOf({ getItemLayout, numColumns: 3 })).toBe(44);
      expect(Math.max(...getItemLayout.mock.calls.map(([, index]) => index))).toBe(3);
    });

    it('yields to an estimatedItemSize', () => {
      expect(sizeOf({ getItemLayout: every(44), estimatedItemSize: 72 })).toBe(72);
    });

    it('is not asked without rows', () => {
      const getItemLayout = vi.fn(every(44));
      expect(sizeOf({ data: [], getItemLayout })).toBe(-1);
      expect(getItemLayout).not.toHaveBeenCalled();
    });

    it('ignores a length that cannot be one', () => {
      expect(sizeOf({ getItemLayout: every(0) })).toBe(-1);
      expect(sizeOf({ getItemLayout: every(Number.NaN) })).toBe(-1);
      expect(sizeOf({ getItemLayout: null })).toBe(-1);
    });
  });
});

describe('nativeProps list components', () => {
  it('maps the list components to flags', () => {
    const warn = vi.fn();
    const Header = () => null;
    const flags = nativeProps(
      { data: [], ListHeaderComponent: Header, ListEmptyComponent: Header },
      warn,
    );
    expect(flags).toMatchObject({ listHeader: true, listFooter: false, listEmpty: true });
    expect(nativeProps({ data: [] }, warn)).toMatchObject({ listHeader: false, listEmpty: false });
  });
});

describe('nativeProps gaps', () => {
  const none = { mainGap: 0, gridRowGap: 0, crossGap: 0, laneInsetStart: 0, laneInsetEnd: 0 };

  it('sends no gaps without container styles', () => {
    expect(nativeProps({ data: [] }, vi.fn())).toMatchObject(none);
  });

  it('spaces the rows of a vertical list with rowGap, then gap, from contentContainerStyle', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [], contentContainerStyle: { gap: 8 } }, warn)).toMatchObject({
      mainGap: 8,
    });
    expect(
      nativeProps({ data: [], contentContainerStyle: { gap: 8, rowGap: 4, columnGap: 6 } }, warn),
    ).toMatchObject({ mainGap: 4 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('spaces the rows of a horizontal list with columnGap, then gap', () => {
    const warn = vi.fn();
    const horizontal = (contentContainerStyle: object) =>
      nativeProps({ data: [], horizontal: true, contentContainerStyle }, warn);
    expect(horizontal({ gap: 8, columnGap: 6, rowGap: 4 })).toMatchObject({ mainGap: 6 });
    expect(horizontal({ gap: 8 })).toMatchObject({ mainGap: 8 });
    expect(horizontal({ rowGap: 4 })).toMatchObject({ mainGap: 0 });
    expect(warn).not.toHaveBeenCalled();
  });

  it('spaces grid columns and grid rows and insets the lanes from columnWrapperStyle', () => {
    const warn = vi.fn();
    const grid = (columnWrapperStyle: object) =>
      nativeProps({ data: [], numColumns: 3, columnWrapperStyle }, warn);
    expect(grid({ gap: 8, rowGap: 12, paddingHorizontal: 16 })).toMatchObject({
      crossGap: 8,
      gridRowGap: 12,
      laneInsetStart: 16,
      laneInsetEnd: 16,
      mainGap: 0,
    });
    expect(grid({ gap: 8, columnGap: 6 })).toMatchObject({ crossGap: 6, gridRowGap: 0 });
    expect(grid([{ paddingHorizontal: 4 }, { paddingLeft: 10 }, { paddingEnd: 6 }])).toMatchObject({
      laneInsetStart: 10,
      laneInsetEnd: 6,
    });
    expect(grid({ paddingStart: 12, paddingRight: 2 })).toMatchObject({
      laneInsetStart: 12,
      laneInsetEnd: 2,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads a negative gap as 0, as Yoga does', () => {
    expect(
      nativeProps(
        {
          data: [],
          numColumns: 3,
          contentContainerStyle: { gap: -4 },
          columnWrapperStyle: { gap: -8, rowGap: -2 },
        },
        vi.fn(),
      ),
    ).toMatchObject({ mainGap: 0, crossGap: 0, gridRowGap: 0 });
  });

  it('warns about the columnWrapperStyle keys it does not lay out', () => {
    const warn = vi.fn();
    nativeProps(
      {
        data: [],
        numColumns: 2,
        columnWrapperStyle: { gap: 8, backgroundColor: 'red', paddingTop: 4, padding: 2 },
      },
      warn,
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'columnWrapperStyle supports gap, columnGap, rowGap and horizontal padding only; ignored: backgroundColor, paddingTop, the vertical part of padding',
    );
  });

  it('ignores columnWrapperStyle on one column, which FlatList rejects', () => {
    const warn = vi.fn();
    const one = nativeProps(
      { data: [], horizontal: true, numColumns: 3, columnWrapperStyle: { gap: 8, padding: 4 } },
      warn,
    );
    expect(one).toMatchObject(none);
    expect(warn).toHaveBeenCalledWith(
      'columnWrapperStyle applies to grids only (numColumns above 1); ignored',
    );
  });

  it('takes the gap keys of contentContainerStyle without a warning', () => {
    const warn = vi.fn();
    nativeProps({ data: [], contentContainerStyle: { padding: 4, gap: 8, rowGap: 2 } }, warn);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('content background and percent padding', () => {
  it('takes backgroundColor and percent padding from contentContainerStyle without a warning', () => {
    const warn = vi.fn();
    const out = nativeProps(
      { data: [], contentContainerStyle: { backgroundColor: 'red', padding: '5%', paddingTop: 8 } },
      warn,
    );
    expect(out).toMatchObject({
      contentBackgroundColor: 'red',
      contentPaddingTop: 8,
      paddingPercentTop: 0,
      contentPaddingLeft: 0,
      paddingPercentLeft: 0.05,
      paddingPercentBottom: 0.05,
      paddingPercentRight: 0.05,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('resolves percent padding against the list width on every edge', () => {
    const padding = contentPadding({ padding: '5%', paddingLeft: 12 });
    expect(resolvePadding(padding, 400)).toEqual({ top: 20, left: 12, bottom: 20, right: 20 });
    expect(resolvePadding(padding, -1)).toEqual({ top: 0, left: 12, bottom: 0, right: 0 });
  });

  it('reads a percent with a leading decimal point, as React Native does', () => {
    expect(resolvePadding(contentPadding({ padding: '.5%' }), 400)).toEqual(
      resolvePadding(contentPadding({ padding: '0.5%' }), 400),
    );
    expect(resolvePadding(contentPadding({ padding: '.5%' }), 400).top).toBe(2);
  });

  it('warns about a padding string that is not a percent', () => {
    const warn = vi.fn();
    nativeProps({ data: [], contentContainerStyle: { padding: 'auto' as never } }, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('padding'));
  });
});

describe('flexGrow and justifyContent', () => {
  it('reads justifyContent only with flexGrow, and a footer with flex: 1 grows', () => {
    const warn = vi.fn();
    const Footer = () => null;
    const grown = nativeProps(
      {
        data: [],
        contentContainerStyle: { flexGrow: 1, justifyContent: 'center' },
        ListFooterComponent: Footer,
        ListFooterComponentStyle: { flex: 1 },
      },
      warn,
    );
    expect(grown).toMatchObject({ contentJustify: 'center', growFooter: true });
    const end = { flexGrow: 1, justifyContent: 'flex-end' } as const;
    expect(nativeProps({ data: [], contentContainerStyle: end }, warn)).toMatchObject({
      contentJustify: 'end',
      growFooter: false,
    });
    const still = { justifyContent: 'center' } as const;
    expect(nativeProps({ data: [], contentContainerStyle: still }, warn)).toMatchObject({
      contentJustify: 'start',
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('contentGrows follows flexGrow', () => {
    const grows = (contentContainerStyle?: object) =>
      nativeProps({ data: [], contentContainerStyle }, vi.fn()).contentGrows;
    expect(grows({ flexGrow: 1 })).toBe(true);
    expect(grows({ flexGrow: 0 })).toBe(false);
    expect(grows()).toBe(false);
  });

  it('contentGrows follows alignItemsAtEnd', () => {
    expect(nativeProps({ data: [], alignItemsAtEnd: true }, vi.fn()).contentGrows).toBe(true);
  });

  it('lets an explicit flexGrow on the footer win over flex, as Yoga does', () => {
    const Footer = () => null;
    const footer = (ListFooterComponentStyle: object) =>
      nativeProps(
        {
          data: [],
          contentContainerStyle: { flexGrow: 1 },
          ListFooterComponent: Footer,
          ListFooterComponentStyle,
        },
        vi.fn(),
      ).growFooter;
    expect(footer({ flex: 1, flexGrow: 0 })).toBe(false);
    expect(footer({ flexGrow: 1 })).toBe(true);
    expect(footer({ flex: 1 })).toBe(true);
  });

  it('still warns about alignItems and about a spacing justifyContent', () => {
    const warn = vi.fn();
    nativeProps({ data: [], contentContainerStyle: { flexGrow: 1, alignItems: 'center' } }, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('alignItems'));
    const spaced = { flexGrow: 1, justifyContent: 'space-between' } as const;
    nativeProps({ data: [], contentContainerStyle: spaced }, warn);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('justifyContent'));
  });
});

describe('nativeProps wrapper props', () => {
  it('passes progressViewOffset to the refresh control', () => {
    const props = nativeProps({ data: [], onRefresh: () => {}, progressViewOffset: 30 }, vi.fn());
    expect(props.refreshProgressViewOffset).toBe(30);
  });

  it('alignItemsAtEnd places short content at the end', () => {
    const warn = vi.fn();
    expect(nativeProps({ data: [], alignItemsAtEnd: true }, warn)).toMatchObject({
      contentJustify: 'end',
      growFooter: false,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it('hides the pinned headers on the way down, but not in an inverted list', () => {
    const warn = vi.fn();
    const hides = (props: Partial<FlumeProps<object>>) =>
      nativeProps({ data: [], ...props }, warn).hidesPinnedOnScroll;
    expect(hides({})).toBe(false);
    expect(hides({ stickyHeaderHiddenOnScroll: true })).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    expect(hides({ stickyHeaderHiddenOnScroll: true, inverted: true })).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'stickyHeaderHiddenOnScroll does nothing in an inverted list',
    );
  });

  it('fades both edges by one length, or each by its own', () => {
    const edges = (fadingEdgeLength?: FlumeProps<object>['fadingEdgeLength']) => {
      const { fadingEdgeStart, fadingEdgeEnd } = nativeProps(
        { data: [], fadingEdgeLength },
        vi.fn(),
      );
      return [fadingEdgeStart, fadingEdgeEnd];
    };
    expect(edges()).toEqual([0, 0]);
    expect(edges(24)).toEqual([24, 24]);
    expect(edges({ start: 0, end: 40 })).toEqual([0, 40]);
    expect(edges(-8)).toEqual([0, 0]);
    // Plain JavaScript can pass null, as for React Native's other props.
    expect(edges(null as never)).toEqual([0, 0]);
  });

  it('scrolls to a focused input unless the app says not to', () => {
    const scrolls = (props: Partial<FlumeProps<object>>) =>
      nativeProps({ data: [], ...props }, vi.fn()).scrollsChildToFocus;
    expect(scrolls({})).toBe(true);
    expect(scrolls({ scrollsChildToFocus: false })).toBe(false);
  });

  it('passes the platform scroll props to the native view', () => {
    expect(nativeProps({ data: [] }, vi.fn())).toMatchObject({
      alwaysBounceHorizontal: false,
      indicatorStyle: 'default',
      directionalLockEnabled: false,
      canCancelContentTouches: true,
      scrollToOverflowEnabled: false,
      automaticallyAdjustsScrollIndicatorInsets: true,
      automaticallyAdjustKeyboardInsets: false,
      persistentScrollbar: false,
    });
    expect(nativeProps({ data: [], horizontal: true }, vi.fn()).alwaysBounceHorizontal).toBe(true);
    expect(
      nativeProps(
        {
          data: [],
          alwaysBounceHorizontal: true,
          indicatorStyle: 'white',
          directionalLockEnabled: true,
          canCancelContentTouches: false,
          scrollToOverflowEnabled: true,
          automaticallyAdjustsScrollIndicatorInsets: false,
          persistentScrollbar: true,
        },
        vi.fn(),
      ),
    ).toMatchObject({
      alwaysBounceHorizontal: true,
      indicatorStyle: 'white',
      directionalLockEnabled: true,
      canCancelContentTouches: false,
      scrollToOverflowEnabled: true,
      automaticallyAdjustsScrollIndicatorInsets: false,
      persistentScrollbar: true,
    });
  });

  it('scrollsToTop defaults to true for a vertical list and false for a horizontal one', () => {
    expect(nativeProps({ data: [] }, vi.fn()).scrollsToTop).toBe(true);
    expect(nativeProps({ data: [], horizontal: true }, vi.fn()).scrollsToTop).toBe(false);
    expect(
      nativeProps({ data: [], horizontal: true, scrollsToTop: true }, vi.fn()).scrollsToTop,
    ).toBe(true);
  });
});

describe('openingOf', () => {
  it('the index object keeps its view position and offset', () => {
    expect(
      openingOf({ initialScrollIndex: { index: 50, viewPosition: 0.5, viewOffset: 20 } }, 100),
    ).toEqual({ kind: 'index', index: 50, viewPosition: 0.5, viewOffset: 20 });
  });

  it("FlashList's viewOffset adds", () => {
    expect(
      openingOf({ initialScrollIndex: 50, initialScrollIndexParams: { viewOffset: 20 } }, 100),
    ).toEqual({ kind: 'index', index: 50, viewPosition: 0, viewOffset: -20 });
  });

  it('a number opens at the top of its row', () => {
    expect(openingOf({ initialScrollIndex: 7 }, 100)).toEqual({
      kind: 'index',
      index: 7,
      viewPosition: 0,
      viewOffset: 0,
    });
  });

  it('index 0 opens at the content start with its padding, as FlatList does not scroll for it', () => {
    expect(openingOf({ initialScrollIndex: 0 }, 100)).toEqual({ kind: 'offset', offset: 0 });
    expect(openingOf({ initialScrollIndex: { index: 0 } }, 100)).toEqual({
      kind: 'offset',
      offset: 0,
    });
    expect(
      openingOf({ initialScrollIndex: 0, initialScrollIndexParams: { viewOffset: 20 } }, 100),
    ).toEqual({ kind: 'index', index: 0, viewPosition: 0, viewOffset: -20 });
  });

  it('no index or a null index opens nowhere', () => {
    expect(openingOf({}, 100)).toEqual({ kind: 'none' });
    expect(openingOf({ initialScrollIndex: null }, 100)).toEqual({ kind: 'none' });
  });

  it('nativeProps sends the opening', () => {
    const out = nativeProps(
      { data: [], initialScrollIndex: { index: 50, viewPosition: 0.5, viewOffset: 20 } },
      vi.fn(),
    );
    expect(out).toMatchObject({
      initialScrollIndex: 50,
      initialViewPosition: 0.5,
      initialViewOffset: 20,
    });
  });
});

describe('openingOf precedence', () => {
  it('the end wins over an index', () => {
    expect(openingOf({ initialScrollAtEnd: true, initialScrollIndex: 5 }, 100)).toEqual({
      kind: 'end',
    });
  });

  it("LegendList's offset becomes the index's viewOffset", () => {
    expect(openingOf({ initialScrollIndex: 5, initialScrollOffset: 30 }, 100)).toEqual({
      kind: 'index',
      index: 5,
      viewPosition: 0,
      viewOffset: 30,
    });
  });

  it('an offset alone opens at that offset', () => {
    expect(openingOf({ initialScrollOffset: 30 }, 100)).toEqual({ kind: 'offset', offset: 30 });
    const warn = vi.fn();
    expect(nativeProps({ data: [], initialScrollOffset: 30 }, warn).initialOffset).toBe(30);
    expect(warn).not.toHaveBeenCalled();
  });

  it('contentOffset wins over an index, read along the list axis', () => {
    expect(openingOf({ contentOffset: { x: 0, y: 300 }, initialScrollIndex: 5 }, 100)).toEqual({
      kind: 'offset',
      offset: 300,
    });
    expect(openingOf({ horizontal: true, contentOffset: { x: 120, y: 300 } }, 100)).toEqual({
      kind: 'offset',
      offset: 120,
    });
  });

  it('a negative or missing contentOffset opens at the top, not on the index', () => {
    expect(openingOf({ contentOffset: { x: 0, y: -20 }, initialScrollIndex: 5 }, 100)).toEqual({
      kind: 'offset',
      offset: 0,
    });
    expect(openingOf({ contentOffset: { x: 0, y: Number.NaN } }, 100)).toEqual({
      kind: 'offset',
      offset: 0,
    });
  });

  it('the end wins over contentOffset', () => {
    expect(openingOf({ initialScrollAtEnd: true, contentOffset: { x: 0, y: 300 } }, 100)).toEqual({
      kind: 'end',
    });
  });

  it('nativeProps opens at contentOffset and passes it on for later changes', () => {
    expect(nativeProps({ data: [], contentOffset: { x: 0, y: 300 } }, vi.fn())).toMatchObject({
      initialOffset: 300,
      contentOffset: { x: 0, y: 300 },
    });
  });

  it('nativeProps passes a coordinate that is not a finite number on as 0', () => {
    const offset = { x: Number.NaN, y: Number.POSITIVE_INFINITY };
    expect(nativeProps({ data: [], contentOffset: offset }, vi.fn()).contentOffset).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('nativeProps sends the end opening', () => {
    expect(nativeProps({ data: [], initialScrollAtEnd: true }, vi.fn()).initialScrollAtEnd).toBe(
      true,
    );
  });
});

describe('settleProps', () => {
  it('turns an array-like into one array, as FlatList takes it', () => {
    const data = { length: 2, 0: 'a', 1: 'b' };
    const settled = settleProps({ data }).data;
    expect(settled).toEqual(['a', 'b']);
    expect(settleProps({ data }).data).toBe(settled);
  });

  it('takes text as its characters and a number as nothing, as FlatList does', () => {
    expect(settleProps({ data: 'ab' }).data).toEqual(['a', 'b']);
    expect(settleProps({ data: 5 as unknown as string }).data).toEqual([]);
  });

  it('sends an initialScrollIndex of 0 as an opening at offset 0', () => {
    const settled = settleProps({ data: ['a'], initialScrollIndex: 0 });
    expect(settled.initialOffset).toBe(0);
    expect(settled.initialScrollIndex).toBeUndefined();
  });
});
