import { describe, expect, it } from 'vitest';
import type { ViewabilityConfigCallbackPair } from '../types';
import { ruleOf, type Watcher, watchersOf } from '../viewability';

const half = { itemVisiblePercentThreshold: 50 };
const all = { itemVisiblePercentThreshold: 100 };
// A new callback in every render, as an inline one is.
const pair = (viewabilityConfig: object, call = () => {}): ViewabilityConfigCallbackPair => ({
  viewabilityConfig,
  onViewableItemsChanged: call,
});

function render(last: readonly Watcher<unknown>[], ...pairs: unknown[]) {
  return watchersOf({ viewabilityConfigCallbackPairs: pairs as never }, last);
}
const ids = (watchers: readonly Watcher<unknown>[]) => watchers.map((watcher) => watcher.id);

describe('watchersOf', () => {
  it('keeps the ids of callbacks and configs built in every render', () => {
    const first = render([], pair({ ...half }), pair({ ...all }));
    expect(ids(first)).toEqual([1, 2]);
    expect(ids(render(first, pair({ ...half }), pair({ ...all })))).toEqual([1, 2]);
  });

  it('gives a pair its id again when another one goes, comes or moves', () => {
    const first = render([], pair(half), pair(all));
    expect(ids(render(first, pair(all)))).toEqual([2]);
    expect(ids(render(first, pair(all), pair(half)))).toEqual([2, 1]);
    const one = render([], pair(half));
    expect(ids(render(one, pair(all), pair(half)))).toEqual([2, 1]);
  });

  it('knows a callback by itself when its rule changed or others share it', () => {
    const call = () => {};
    const other = () => {};
    const first = render([], pair(half, call), pair(half, other));
    expect(ids(render(first, pair(half, other)))).toEqual([2]);
    expect(
      ids(
        render(
          first,
          pair(all, other),
          pair(half, () => {}),
          pair(all, call),
        ),
      ),
    ).toEqual([2, 3, 1]);
  });

  it('takes a pair with other values at the same place for the same one', () => {
    const first = render([], pair(half), pair(all));
    const next = render(first, pair({ itemVisiblePercentThreshold: 70 }), pair(all));
    expect(ids(next)).toEqual([1, 2]);
  });

  it("goes by LegendList's config id when there is one", () => {
    const first = render([], pair({ id: 'a', ...half }), pair({ id: 'b', ...half }));
    expect(ids(render(first, pair({ id: 'b', ...half })))).toEqual([2]);
    expect(ids(render(first, pair({ id: 'c', ...half }), pair({ id: 'b', ...half })))).toEqual([
      3, 2,
    ]);
  });

  it('leaves out pairs a condition turned off, and keeps 0 for the own callback', () => {
    const watchers = watchersOf(
      {
        onViewableItemsChanged: () => {},
        viewabilityConfigCallbackPairs: [
          null,
          false,
          { viewabilityConfig: half, onViewableItemsChanged: null },
          pair(all),
        ] as never,
      },
      [],
    );
    expect(ids(watchers)).toEqual([0, 1]);
    expect(ids(watchersOf({ viewabilityConfigCallbackPairs: [pair(all)] }, watchers))).toEqual([1]);
  });
});

describe('ruleOf', () => {
  it('keeps what native reads', () => {
    expect(ruleOf({ id: 'half', ...half, minimumViewTime: undefined })).toEqual(half);
    expect(Object.keys(ruleOf({ id: 'half', ...half, minimumViewTime: undefined }))).toEqual([
      'itemVisiblePercentThreshold',
    ]);
    expect(ruleOf(null)).toEqual({});
  });
});
