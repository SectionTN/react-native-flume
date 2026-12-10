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
  fullSpan: (index: number) => boolean;
  // A row's measured length, or undefined for one that was not measured.
  length: (index: number) => number | undefined;
  // The lengths of the header and the footer, the ones the list has.
  around: readonly (number | undefined)[];
  padding: number;
  mainGap: number;
  // Between the data rows alone.
  rowGap: number;
  estimate: number;
  // The mean length of a row native last reported, which counts every row it measured.
  mean?: number;
};

// The content's length as native adds it up. A row that was not measured takes the mean of those that were.
export function contentLength(rows: ContentRows): number {
  const { count, columns, fullSpan, length, around } = rows;
  let known = 0;
  let measured = 0;
  let total = 0;
  for (let index = 0; index < count; total++) {
    let end = index + 1;
    if (!fullSpan(index)) while (end < count && end - index < columns && !fullSpan(end)) end++;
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
  const mean = rows.mean ?? (measured > 0 ? known / measured : estimate);
  const ends = around.reduce<number>((sum, one) => sum + (one ?? estimate), 0);
  const gaps =
    Math.max(0, total - 1) * rows.rowGap + Math.max(0, total + around.length - 1) * rows.mainGap;
  return rows.padding + known + (total - measured) * mean + ends + gaps;
}
