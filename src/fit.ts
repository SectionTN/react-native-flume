import { ESTIMATE_FLOOR } from './opening';

// What native last reported: the content's length in dp, with the grid rows the data had then.
export type Fit = { length: number; rows: number };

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
