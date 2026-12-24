import type { FlumeProps, ViewabilityConfig, ViewabilityConfigCallbackPair } from './types';

// A callback that hears which items are viewable. Native keeps what it heard under its id.
export type Watcher<T> = ViewabilityConfigCallbackPair<T> & { id: number };

type Watched<T> = Pick<
  FlumeProps<T>,
  'onViewableItemsChanged' | 'viewabilityConfig' | 'viewabilityConfigCallbackPairs'
>;
type Pair = ViewabilityConfigCallbackPair;

const RULE = [
  'itemVisiblePercentThreshold',
  'viewAreaCoveragePercentThreshold',
  'minimumViewTime',
  'waitForInteraction',
] as const;

// The fields native reads, without what else a config carries, such as LegendList's id.
export function ruleOf(config: ViewabilityConfig | null | undefined): ViewabilityConfig {
  return Object.fromEntries(
    RULE.flatMap((name) => (config?.[name] == null ? [] : [[name, config[name]]])),
  );
}

const nameOf = (pair: Pair) => pair.viewabilityConfig?.id;
const sameCallback = (a: Pair, b: Pair) => a.onViewableItemsChanged === b.onViewableItemsChanged;
const sameRule = (a: Pair, b: Pair) =>
  RULE.every((name) => a.viewabilityConfig?.[name] === b.viewabilityConfig?.[name]);
const unnamed = (a: Pair, b: Pair) => nameOf(a) === undefined || nameOf(b) === undefined;

// How a pair is known again after a render, the surest way first. Most apps build both parts in every render.
const SAME: readonly ((a: Pair, b: Pair) => boolean)[] = [
  (a, b) => !unnamed(a, b) && nameOf(a) === nameOf(b),
  (a, b) => unnamed(a, b) && sameCallback(a, b) && sameRule(a, b),
  (a, b) => unnamed(a, b) && sameCallback(a, b),
  (a, b) => unnamed(a, b) && sameRule(a, b),
];

// The callbacks of these props, each with the id it had in the last ones. onViewableItemsChanged is always 0.
export function watchersOf<T>(props: Watched<T>, last: readonly Watcher<T>[]): Watcher<T>[] {
  const { onViewableItemsChanged, viewabilityConfig } = props;
  const pairs = (props.viewabilityConfigCallbackPairs || []).filter(
    (pair) => pair?.onViewableItemsChanged,
  );
  const before = last.filter((watcher) => watcher.id !== 0);
  const left = new Set(before);
  const ids = new Map<number, number>();
  const take = (at: number, watcher: Watcher<T> | undefined) => {
    if (watcher === undefined || ids.has(at) || !left.delete(watcher)) return;
    ids.set(at, watcher.id);
  };
  for (const same of SAME) {
    pairs.forEach((pair, at) => {
      if (!ids.has(at)) {
        take(
          at,
          [...left].find((watcher) => same(watcher, pair)),
        );
      }
    });
  }
  // As many as before, so one that matches nothing is the one at its place with other values.
  if (pairs.length === before.length) {
    pairs.forEach((pair, at) => {
      const watcher = before[at];
      if (watcher !== undefined && unnamed(watcher, pair)) take(at, watcher);
    });
  }
  let next = Math.max(0, ...last.map((watcher) => watcher.id)) + 1;
  return [
    ...(onViewableItemsChanged ? [{ id: 0, viewabilityConfig, onViewableItemsChanged }] : []),
    ...pairs.map((pair, at) => ({ ...pair, id: ids.get(at) ?? next++ })),
  ];
}
