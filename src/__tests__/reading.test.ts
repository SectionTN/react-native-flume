import { describe, expect, it } from 'vitest';
import type { DataState } from '../data';
import { rowsInView } from '../reading';

const named = (from: string, first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => `${from}${first + i}`);
const stateOf = (keys: string[]): DataState<string> => ({
  keys,
  types: keys.map(() => 'default'),
  items: keys,
  index: new Map(keys.map((key, i) => [key, i])),
});
// What native answers with rows 100 to 109 in view.
const values = [0, 0, 0, 0, 0, 0, 0, 0, 0, 100, 109];
const before = stateOf(named('a', 0, 299));
const seenWith = (keys: string[]) => {
  const rows = rowsInView(values, keys.length, before, stateOf(keys));
  return [rows[0], rows.at(-1)];
};

describe('the rows in view once the list took new data', () => {
  it('are at the same indices when other rows come for all of them', () => {
    expect(seenWith(named('b', 0, 299))).toEqual([100, 109]);
  });

  it('follow a row that stays, past the rows that come or go above it', () => {
    expect(seenWith([...named('a', 50, 104), ...named('b', 105, 299)])).toEqual([50, 59]);
    expect(
      seenWith([...named('b', 0, 19), ...named('b', 0, 103), ...named('a', 104, 299)]),
    ).toEqual([120, 129]);
  });

  it('take the place of the rows that went, as the list does', () => {
    expect(seenWith([...named('a', 50, 99), ...named('b', 100, 299)])).toEqual([50, 59]);
    // Rows 80 to 139 go. Without others the list shows the ones after them, with five others those come first.
    expect(seenWith([...named('a', 0, 79), ...named('a', 140, 299)])).toEqual([80, 89]);
    expect(seenWith([...named('a', 0, 79), ...named('b', 0, 4), ...named('a', 140, 299)])).toEqual([
      85, 94,
    ]);
  });

  it('end at the last row of a shorter list', () => {
    expect(seenWith(named('b', 0, 49))).toEqual([40, 49]);
    expect(seenWith(named('b', 0, 4))).toEqual([0, 4]);
  });

  it('keep their indices in a list that keeps its offset, and without the rows from before', () => {
    const next = stateOf([...named('a', 50, 99), ...named('b', 100, 299)]);
    expect(rowsInView(values, 250)[0]).toBe(100);
    expect(rowsInView(values, 250, undefined, next)[0]).toBe(100);
  });
});
