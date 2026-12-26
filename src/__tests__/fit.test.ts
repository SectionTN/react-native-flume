import { describe, expect, it } from 'vitest';
import { contentLength, fitLengthOf } from '../fit';

describe('fitLengthOf', () => {
  it('estimates the rows before the list has measured any', () => {
    expect(fitLengthOf(null, 12, -1, 8)).toBe(608);
    expect(fitLengthOf(null, 12, 36, 0)).toBe(432);
  });

  it('keeps the length the list reported, and adds the rows that came since at their mean', () => {
    expect(fitLengthOf({ length: 360, rows: 10 }, 10, -1, 0)).toBe(360);
    expect(fitLengthOf({ length: 360, rows: 10 }, 12, -1, 0)).toBe(432);
    expect(fitLengthOf({ length: 360, rows: 10 }, 0, -1, 0)).toBe(0);
    expect(fitLengthOf({ length: 40, rows: 0 }, 2, 30, 0)).toBe(100);
  });
});

describe('contentLength', () => {
  const rows = {
    count: 3,
    columns: 1,
    columnsAt: () => 1,
    length: () => 20,
    around: [],
    padding: 0,
    mainGap: 0,
    rowGap: 0,
    estimate: 50,
  };

  it('adds the rows, the header, the footer, the padding and the gaps', () => {
    expect(contentLength(rows)).toBe(60);
    // Five rows with the header and the footer, so four gaps between them, and two lines between the data rows.
    expect(contentLength({ ...rows, around: [30, 10], padding: 8, mainGap: 4, rowGap: 1 })).toBe(
      60 + 40 + 8 + 16 + 2,
    );
  });

  it('takes the mean of the measured rows for the others, or the estimate', () => {
    expect(contentLength({ ...rows, length: (i) => [20, 40][i] })).toBe(90);
    expect(contentLength({ ...rows, length: () => undefined, around: [undefined] })).toBe(200);
  });

  it('takes the mean row of a reported length, without the parts around the rows', () => {
    const header = {
      ...rows,
      count: 12,
      length: () => undefined,
      around: [30],
      padding: 8,
      mainGap: 4,
    };
    // Ten rows of 20, the header, the padding and ten gaps.
    const reported = { length: 200 + 30 + 8 + 40, rows: 10 };
    expect(contentLength({ ...header, reported })).toBe(240 + 30 + 8 + 48);
    expect(contentLength({ ...header, reported: { length: 10, rows: 10 } })).toBe(30 + 8 + 48);
  });

  it('is as long as the longest column of a masonry list', () => {
    const lengths = [100, 40, 50, 30];
    const wall = { ...rows, count: 4, columns: 2, masonry: true, rowGap: 6 };
    // The second column holds 40, 50 and 30 with two gaps.
    expect(contentLength({ ...wall, length: (i) => lengths[i] })).toBe(132);
    expect(contentLength({ ...wall, length: (i) => lengths[i], padding: 8, around: [20] })).toBe(
      160,
    );
    // The third takes both columns, and the last starts under it.
    const wide = { ...wall, columnsAt: (i: number) => (i === 2 ? 2 : 1) };
    expect(contentLength({ ...wide, length: (i) => lengths[i] })).toBe(100 + 6 + 50 + 6 + 30);
    // In turn, the first column holds 100 and 50, and the second one 40 and 30.
    expect(contentLength({ ...wall, inTurn: true, length: (i) => lengths[i] })).toBe(156);
    // An item nobody measured counts as the mean one.
    expect(contentLength({ ...wall, count: 2, length: (i) => [100][i] })).toBe(100);
  });

  it('gives a grid row the height of its tallest cell, and a full-span row its own', () => {
    const grid = { ...rows, count: 5, columns: 2, length: (i: number) => [10, 30, 5, 20, 20][i] };
    expect(contentLength(grid)).toBe(30 + 20 + 20);
    expect(contentLength({ ...grid, columnsAt: (i: number) => (i === 2 ? 2 : 1) })).toBe(
      30 + 5 + 20,
    );
    const three = { ...grid, columns: 3, columnsAt: (i: number) => (i === 1 ? 2 : 1) };
    expect(contentLength(three)).toBe(30 + 20);
    // An item never holds the walk up, however wide it says it is.
    expect(contentLength({ ...grid, columnsAt: () => 9 })).toBe(10 + 30 + 5 + 20 + 20);
  });
});
