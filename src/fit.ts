import { ESTIMATE_FLOOR } from './opening';

// The content's length in dp, with the grid rows the data had then, and the data when native reported it.
export type Fit = { length: number; rows: number; native?: readonly unknown[] };

// The length a list without a height asks its parent for: native's, or an estimate until it reports one.
export function fitLengthOf(
  fit: Fit | null,
  rows: number,
  estimatedItemSize: number,
  padding: number,
): number {
  const estimate = estimatedItemSize > 0 ? estimatedItemSize : ESTIMATE_FLOOR;
  if (fit === null) return padding + rows * estimate;
  const mean = fit.rows > 0 ? fit.length / fit.rows : estimate;
  return Math.max(0, fit.length + (rows - fit.rows) * mean);
}

export type ContentRows = {
  count: number;
  columns: number;
  columnsAt: (index: number) => number;
  // A row's measured length, or undefined for one that was not measured.
  length: (index: number) => number | undefined;
  // The lengths of the header and the footer, the ones the list has.
  around: readonly (number | undefined)[];
  padding: number;
  mainGap: number;
  // Between the data rows alone.
  rowGap: number;
  estimate: number;
  // Items go under the shortest column, each with its own length.
  masonry?: boolean;
  // Under the next column instead.
  inTurn?: boolean;
  // The length native last reported, with the grid rows it had, which counts every row it measured.
  reported?: Fit;
};

// The longest column, filled as native fills it. An item that was not measured takes the mean of those that were.
function wallLength(rows: ContentRows): number {
  const { count, columns, columnsAt, length, around, mainGap, rowGap } = rows;
  const known = Array.from({ length: count }, (_, index) => length(index));
  const measured = known.filter((one) => one !== undefined);
  const estimate = rows.estimate > 0 ? rows.estimate : ESTIMATE_FLOOR;
  const mean =
    measured.length > 0 ? measured.reduce((sum, one) => sum + one, 0) / measured.length : estimate;
  const ends = new Array<number>(columns).fill(-mainGap - rowGap);
  let next = 0;
  known.forEach((item = mean, index) => {
    const taken = Math.min(columns, columnsAt(index));
    const endAt = (column: number) => Math.max(...ends.slice(column, column + taken));
    let best = next + taken <= columns ? next : 0;
    for (let column = 0; !rows.inTurn && column + taken <= columns; column++) {
      if (column === 0 || endAt(column) < endAt(best)) best = column;
    }
    ends.fill(endAt(best) + mainGap + rowGap + item, best, best + taken);
    next = (best + taken) % columns;
  });
  const edges = around.reduce<number>((sum, one) => sum + (one ?? estimate) + mainGap, 0);
  return Math.max(0, ...ends) + edges + rows.padding;
}

// The content's length as native adds it up. A row that was not measured takes the mean of those that were.
export function contentLength(rows: ContentRows): number {
  if (rows.masonry) return wallLength(rows);
  const { count, columns, columnsAt, length, around, reported } = rows;
  let known = 0;
  let measured = 0;
  let total = 0;
  for (let index = 0; index < count; total++) {
    let end = index;
    let used = 0;
    do used += columnsAt(end++);
    while (end < count && used + columnsAt(end) <= columns);
    let tallest: number | undefined = 0;
    for (; index < end; index++) {
      const cell: number | undefined = length(index);
      tallest = tallest === undefined || cell === undefined ? undefined : Math.max(tallest, cell);
    }
    if (tallest === undefined) continue;
    known += tallest;
    measured++;
  }
  const estimate = rows.estimate > 0 ? rows.estimate : ESTIMATE_FLOOR;
  const ends = around.reduce<number>((sum, one) => sum + (one ?? estimate), 0);
  const besideRows = (gridRows: number) =>
    rows.padding +
    ends +
    Math.max(0, gridRows - 1) * rows.rowGap +
    Math.max(0, gridRows + around.length - 1) * rows.mainGap;
  let mean = measured > 0 ? known / measured : estimate;
  if (reported !== undefined && reported.rows > 0)
    mean = Math.max(0, reported.length - besideRows(reported.rows)) / reported.rows;
  return known + (total - measured) * mean + besideRows(total);
}
