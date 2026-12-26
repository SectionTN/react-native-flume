export type OverrideItemLayout<T> = (
  layout: { span?: number },
  item: T,
  index: number,
  maxColumns: number,
  // biome-ignore lint/suspicious/noExplicitAny: as on the other lists, so a callback can name its type
  extraData?: any,
) => void;

// The items of a grid that take more than one column, by index in ascending order.
export type Spans = ReadonlyMap<number, number>;

const NONE: Spans = new Map();

// Asks overrideItemLayout once for each item. A span past the last column takes the whole row.
export function spansOf<T>(
  data: readonly T[],
  override: OverrideItemLayout<T> | null | undefined,
  columns: number,
  extraData: unknown,
): Spans {
  if (override == null || columns <= 1) return NONE;
  const spans = new Map<number, number>();
  data.forEach((item, index) => {
    const layout: { span?: number } = { span: 1 };
    override(layout, item, index, columns, extraData);
    const span = Math.min(columns, Math.floor(layout.span ?? 1));
    if (span > 1) spans.set(index, span);
  });
  return spans.size === 0 ? NONE : spans;
}

// How many rows a grid has, and the first index of the last one. Mirrors flume::lastRowStart in cpp/core/LaneSpans.cpp.
// The items across every column are ascending. Without wide ones the rows follow from them, whatever the count.
export function gridRowsOf(
  count: number,
  columns: number,
  full: readonly number[],
  spans: Spans,
): { rows: number; last: number } {
  if (columns <= 1) return { rows: count, last: Math.max(0, count - 1) };
  let rows = 0;
  let last = 0;
  if (spans.size === 0) {
    let start = 0;
    for (const index of full) {
      if (index >= count) break;
      rows += Math.ceil((index - start) / columns) + 1;
      last = index;
      start = index + 1;
    }
    if (start >= count) return { rows, last };
    rows += Math.ceil((count - start) / columns);
    return { rows, last: count - ((count - start) % columns || columns) };
  }
  const whole = new Set(full);
  let used = columns;
  for (let index = 0; index < count; index++) {
    const taken = whole.has(index) ? columns : (spans.get(index) ?? 1);
    if (used + taken > columns) {
      rows++;
      last = index;
      used = 0;
    }
    used += taken;
  }
  return { rows, last };
}
