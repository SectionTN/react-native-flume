import { describe, expect, it, vi } from 'vitest';
import { fixedLengths, itemAtOffset, layoutLengths, type RowShape, sameLengths } from '../lengths';

const heights = [40, 60, 25, 80, 10];
// As FlatList's docs write it, with 5 between the rows in the offsets.
const layout =
  (gap = 5) =>
  (_: unknown, index: number) => ({
    length: heights[index] ?? 0,
    offset: heights.slice(0, index).reduce((sum, height) => sum + height + gap, 0),
    index,
  });

describe('fixedLengths', () => {
  it('asks once for each item, with its type, and leaves out what is no length', () => {
    const size = vi.fn((item: number, _: number, type?: string) =>
      type === 'odd' ? undefined : item,
    );
    const type = (item: number) => (item % 2 === 1 ? 'odd' : 'even');
    expect(fixedLengths([10, 3, 0, Number.NaN, 8], size, type)).toEqual([10, -1, -1, -1, 8]);
    expect(size.mock.calls.map(([, index]) => index)).toEqual([0, 1, 2, 3, 4]);
    expect(fixedLengths([1, 3], size, type)).toEqual([]);
  });
});

const shape = (more: Partial<RowShape> = {}): RowShape => ({
  columns: 1,
  masonry: false,
  full: [],
  spans: new Map(),
  between: 5,
  ...more,
});

describe('layoutLengths', () => {
  it('reads the rows from their offsets, so what is between them does not count', () => {
    expect(layoutLengths(heights, layout(), shape())).toEqual(heights);
    expect(layoutLengths([], layout(), shape())).toEqual([]);
  });

  it('gives the items of a grid the length of their row', () => {
    const data = Array.from({ length: 9 });
    const pairs = [40, 40, 60, 60, 25, 25, 80, 80, 10];
    expect(layoutLengths(data, layout(), shape({ columns: 2 }))).toEqual(pairs);
    // A header across both columns, a pair, a wide item with no room next to it, and two rows more.
    const rows = shape({ columns: 2, full: [0], spans: new Map([[4, 2]]) });
    const mixed = [40, 60, 60, 25, 80, 10, 10];
    expect(layoutLengths(Array.from({ length: 7 }), layout(), rows)).toEqual(mixed);
  });

  it('takes the length itself in a masonry list, whose offsets do not follow each other', () => {
    const offsets = [0, 0, 40, 60, 65];
    const wall = (_: unknown, index: number) => ({
      length: heights[index] ?? 0,
      offset: offsets[index] ?? 0,
      index,
    });
    expect(layoutLengths(heights, wall, shape({ columns: 2, masonry: true }))).toEqual(heights);
  });

  it('stops asking a function that takes too long', () => {
    let time = 0;
    const now = () => {
      time += 12;
      return time;
    };
    // The third row has no next one to end at any more.
    expect(layoutLengths(heights, layout(), shape(), now)).toEqual([40, 60, -1, -1, -1]);
  });
});

describe('itemAtOffset', () => {
  it('finds the first item of the row at an offset', () => {
    expect(itemAtOffset(0, heights, 50, shape())).toBe(0);
    expect(itemAtOffset(45, heights, 50, shape())).toBe(1);
    expect(itemAtOffset(9999, heights, 50, shape())).toBe(4);
    // Unknown ones count at the estimate, and a grid row is as long as its longest item.
    expect(itemAtOffset(60, [-1, -1, -1], 50, shape())).toBe(1);
    expect(itemAtOffset(64, heights, 50, shape({ columns: 2 }))).toBe(0);
    expect(itemAtOffset(66, heights, 50, shape({ columns: 2 }))).toBe(2);
  });
});

describe('sameLengths', () => {
  it('compares what is in them', () => {
    expect(sameLengths([1, 2], [1, 2])).toBe(true);
    expect(sameLengths([1, 2], [1, 3])).toBe(false);
    expect(sameLengths([1], [1, 3])).toBe(false);
  });
});
