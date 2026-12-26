import { describe, expect, it, vi } from 'vitest';
import { gridRowsOf, spansOf } from '../spans';

describe('spansOf', () => {
  it('asks for each item once, with what the callback takes on the other lists', () => {
    const override = vi.fn((layout: { span?: number }, item: string) => {
      if (item === 'wide') layout.span = 2;
    });
    const data = ['a', 'wide', 'b'];
    expect([...spansOf(data, override, 3, 'extra')]).toEqual([[1, 2]]);
    expect(override).toHaveBeenCalledTimes(3);
    expect(override).toHaveBeenNthCalledWith(2, { span: 2 }, 'wide', 1, 3, 'extra');
  });

  it('takes the whole row past the last column, and one column for a span that is none', () => {
    const spans = [9, 0, -1, Number.NaN, undefined, 2.9];
    const override = (layout: { span?: number }, span: number | undefined) => {
      layout.span = span;
    };
    expect([...spansOf(spans, override, 3, undefined)]).toEqual([
      [0, 3],
      [5, 2],
    ]);
  });

  it('asks nothing for a list with one column', () => {
    const override = vi.fn();
    expect(spansOf(['a'], override, 1, undefined).size).toBe(0);
    expect(override).not.toHaveBeenCalled();
  });
});

describe('gridRowsOf', () => {
  const rows = (count: number, taken: Record<number, number>) =>
    gridRowsOf(count, 3, [], new Map(Object.entries(taken).map(([i, span]) => [Number(i), span])));

  // The same table as cpp/tests/separator_rule_test.cpp: count, columns, full-width indices, first index of the last row.
  it.each([
    [0, 1, [], 0],
    [5, 1, [], 4],
    [9, 3, [], 6],
    [10, 3, [], 9],
    [10, 3, [4], 8],
    [10, 3, [9], 9],
    [6, 2, [0, 3], 4],
  ] as [number, number, number[], number][])(
    'count %i in %i columns with full-width items %j starts the last row at %i',
    (count, columns, full, last) => {
      expect(gridRowsOf(count, columns, full, new Map()).last).toBe(last);
    },
  );

  it('counts the same rows with and without a walk over the items', () => {
    // A span no item has makes it walk.
    const far = new Map([[999, 2]]);
    for (const full of [[], [0], [0, 5], [4, 5], [2, 7, 40], [11]])
      for (let count = 0; count < 13; count++)
        expect(gridRowsOf(count, 3, full, new Map())).toEqual(gridRowsOf(count, 3, full, far));
  });

  it('starts a new row where an item does not fit', () => {
    expect(rows(0, {})).toEqual({ rows: 0, last: 0 });
    expect(rows(7, {})).toEqual({ rows: 3, last: 6 });
    expect(rows(4, { 0: 2, 2: 2 })).toEqual({ rows: 2, last: 2 });
    expect(rows(4, { 3: 2 })).toEqual({ rows: 2, last: 3 });
    expect(rows(6, { 2: 3, 4: 3 })).toEqual({ rows: 5, last: 5 });
  });
});
