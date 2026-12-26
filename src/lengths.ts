import { useMemo, useRef } from 'react';
import type { GetItemLayout } from './foreign';
import type { Spans } from './spans';

export type GetFixedItemSize<T> = (
  item: T,
  index: number,
  type: string | undefined,
) => number | undefined;

// The length of each row along the scroll axis before it renders, -1 for one that has to measure. Empty without any.
export type Lengths = readonly number[];

const NONE: Lengths = [];

// getItemLayout often adds up all the rows before one, which FlatList asks for a few rows only.
const MOST_MS = 30;

const known = (length: number | undefined) =>
  typeof length === 'number' && Number.isFinite(length) && length > 0 ? length : -1;

const orNone = (lengths: number[]): Lengths =>
  lengths.some((length) => length > 0) ? lengths : NONE;

type ItemType<T> = (item: T, index: number) => string | number | null | undefined;

export function fixedLengths<T>(
  data: readonly T[],
  getFixedItemSize: GetFixedItemSize<T>,
  getItemType: ItemType<T> | undefined,
): Lengths {
  return orNone(
    data.map((item, index) => {
      const type = getItemType?.(item, index);
      return known(getFixedItemSize(item, index, type == null ? undefined : String(type)));
    }),
  );
}

// How the items make rows. Those of a masonry list make none.
export type RowShape = {
  columns: number;
  masonry: boolean;
  // The rows across every column, and the items that take more than one.
  full: readonly number[];
  spans: Spans;
  // What Flume puts between two rows.
  between: number;
};

// The first item of each row, as FlatList numbers the rows of a grid for getItemLayout.
export function rowStarts(count: number, { columns, masonry, full, spans }: RowShape): number[] {
  const whole = new Set(columns > 1 ? full : []);
  const starts: number[] = [];
  let used = columns;
  for (let index = 0; index < count; index++) {
    const taken = whole.has(index) ? columns : (spans.get(index) ?? 1);
    if (masonry || used + taken > columns) {
      starts.push(index);
      used = 0;
    }
    used += taken;
  }
  return starts;
}

// A row's length is the way to the next one, less what Flume puts between them, and all the items of a grid row take it. The
// offsets of a masonry list do not follow each other, so an item takes the length itself there.
export function layoutLengths<T>(
  data: readonly T[],
  getItemLayout: GetItemLayout<T>,
  shape: RowShape,
  now: () => number = () => performance.now(),
): Lengths {
  const starts = rowStarts(data.length, shape);
  const lengths = new Array<number>(data.length).fill(-1);
  const start = now();
  let layout = starts.length > 0 ? getItemLayout(data, 0) : undefined;
  for (let row = 0; row < starts.length && layout !== undefined; row++) {
    const last = row + 1 === starts.length;
    const next = !last && now() - start < MOST_MS ? getItemLayout(data, row + 1) : undefined;
    // One that took too long to ask for is left to measure.
    if (next === undefined && !last) break;
    const length =
      next === undefined || shape.masonry
        ? layout.length
        : next.offset - layout.offset - shape.between;
    lengths.fill(known(length), starts[row], last ? data.length : starts[row + 1]);
    layout = next;
  }
  return orNone(lengths);
}

export const sameLengths = (a: Lengths, b: Lengths) =>
  a === b || (a.length === b.length && a.every((length, index) => length === b[index]));

// The mean of the known ones, undefined without any.
export function meanLength(lengths: Lengths): number | undefined {
  const some = lengths.filter((length) => length > 0);
  return some.length === 0 ? undefined : some.reduce((sum, one) => sum + one, 0) / some.length;
}

// The first item of the row at an offset. A row without a known length counts at the estimate.
export function itemAtOffset(
  offset: number,
  lengths: Lengths,
  estimate: number,
  shape: RowShape,
): number {
  const starts = rowStarts(lengths.length, shape);
  let end = 0;
  for (let row = 0; row < starts.length; row++) {
    const items = lengths.slice(starts[row], starts[row + 1]);
    const length = Math.max(...items.map((one) => (one > 0 ? one : estimate)));
    end += (length + shape.between) / (shape.masonry ? shape.columns : 1);
    if (end > offset) return starts[row] ?? 0;
  }
  return Math.max(0, lengths.length - 1);
}

type Asked = { data: unknown; sample: string; spans: Spans | null; lengths: Lengths };

const NOTHING: Asked = { data: null, sample: '', spans: null, lengths: NONE };

export function useLengths<T>(
  data: readonly T[],
  given: {
    getFixedItemSize: unknown;
    getItemLayout: unknown;
    getItemType: ItemType<T> | undefined;
    extraData: unknown;
  },
  shape: RowShape,
): Lengths {
  const kept = useRef<Asked>(NOTHING);
  const last = useRef<Asked>(NOTHING);
  const { getFixedItemSize, getItemLayout, getItemType, extraData } = given;
  const { columns, masonry, full, spans, between } = shape;
  // biome-ignore lint/correctness/useExhaustiveDependencies: extraData says that the functions answer something else now
  const asked = useMemo((): Asked => {
    if (typeof getFixedItemSize === 'function') {
      const fixed = getFixedItemSize as GetFixedItemSize<T>;
      return { ...NOTHING, lengths: fixedLengths(data, fixed, getItemType) };
    }
    if (typeof getItemLayout !== 'function') return NOTHING;
    const layout = getItemLayout as GetItemLayout<T>;
    const rows = { columns, masonry, full, spans, between };
    // An inline function is a new one in every render, and asking for every row again could stop at another one.
    const end = Math.max(0, rowStarts(data.length, rows).length - 1);
    const sample = JSON.stringify([
      columns,
      masonry,
      full,
      between,
      data.length > 0 ? [0, Math.min(1, end), end >> 1, end].map((row) => layout(data, row)) : [],
    ]);
    const before = kept.current;
    if (before.data === data && before.spans === spans && before.sample === sample) return before;
    return { data, sample, spans, lengths: layoutLengths(data, layout, rows) };
  }, [
    data,
    getFixedItemSize,
    getItemLayout,
    getItemType,
    extraData,
    columns,
    masonry,
    full,
    spans,
    between,
  ]);
  if (last.current !== asked) {
    last.current = asked;
    // Equal ones stay the same array, so nothing goes to native again.
    const lengths = sameLengths(kept.current.lengths, asked.lengths)
      ? kept.current.lengths
      : asked.lengths;
    kept.current = { ...asked, lengths };
  }
  return kept.current.lengths;
}
