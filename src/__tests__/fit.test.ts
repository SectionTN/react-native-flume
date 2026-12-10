import { describe, expect, it } from 'vitest';
import { fitLengthOf } from '../fit';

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
