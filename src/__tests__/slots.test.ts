import { describe, expect, it } from 'vitest';
import { openingWindow, rowsToFill, screenRows, stacksFromBottom } from '../opening';
import {
  applySnapshot,
  gridCellWidth,
  prerender,
  SlotKind,
  type SlotTable,
  slotStyle,
  slotsInFlow,
} from '../slots';

const layout = {
  horizontal: false,
  numColumns: 1,
  padding: { top: 0, left: 16, bottom: 0, right: 8 },
  lanes: { insetStart: 0, insetEnd: 0, gap: 0 },
  cellWidth: -1,
};
const row = {
  slot: 1,
  kind: SlotKind.row,
  key: 'a',
  index: 0,
  bound: true,
  minMain: 0,
  placeWidth: 0,
  placeHeight: 0,
};

describe('slotStyle', () => {
  it('spans the padded width in a single column', () => {
    expect(slotStyle(row, 1, layout)).toEqual({ position: 'absolute', left: 16, right: 8 });
  });

  it('sizes a grid cell from the reported width, and waits for it', () => {
    const grid = { ...layout, numColumns: 3 };
    expect(slotStyle(row, 1, grid)).toBeNull();
    expect(slotStyle(row, 1, { ...grid, cellWidth: 120 })).toEqual({
      position: 'absolute',
      width: 120,
    });
    expect(slotStyle(row, 3, grid)).toEqual({ position: 'absolute', left: 16, right: 8 });
  });

  it('insets a full-span data row and its pinned copy by the lane insets, and not the header', () => {
    const grid = {
      ...layout,
      numColumns: 2,
      cellWidth: 100,
      lanes: { insetStart: 12, insetEnd: 4, gap: 0 },
    };
    const inset = { position: 'absolute', left: 28, right: 12 };
    expect(slotStyle(row, 3, grid)).toEqual(inset);
    expect(slotStyle({ ...row, kind: SlotKind.sticky }, 3, grid)).toEqual(inset);
    expect(slotStyle({ ...row, kind: SlotKind.header }, 3, grid)).toEqual({
      position: 'absolute',
      left: 16,
      right: 8,
    });
  });

  it('takes the padded height in a horizontal list', () => {
    const strip = {
      ...layout,
      horizontal: true,
      padding: { top: 4, left: 0, bottom: 6, right: 0 },
    };
    expect(slotStyle(row, 1, strip)).toEqual({ position: 'absolute', top: 4, bottom: 6 });
  });

  it('keeps its natural height in the flow of a horizontal list', () => {
    const strip = {
      ...layout,
      horizontal: true,
      padding: { top: 4, left: 0, bottom: 6, right: 0 },
    };
    expect(slotStyle(row, 1, strip, true)).toEqual({ marginTop: 4, marginBottom: 6 });
    expect(slotStyle({ ...row, minMain: 300 }, 1, strip, true)).toMatchObject({
      minWidth: 300,
    });
  });

  it('spans the padded width in the flow of a vertical list', () => {
    expect(slotStyle(row, 1, layout, true)).toEqual({ marginLeft: 16, marginRight: 8 });
    const empty = { ...row, kind: SlotKind.empty, minMain: 300 };
    expect(slotStyle(empty, 2, layout, true)).toEqual({
      marginLeft: 16,
      marginRight: 8,
      flexGrow: 1,
    });
  });
});

describe('slotsInFlow', () => {
  const at = (slot: number, kind: number, key: string) => ({ ...row, slot, kind, key });
  const data = (...keys: string[]) => new Map(keys.map((key, index) => [key, index]));
  const bare = { header: false, footer: false, empty: false };

  it('takes one slot for each row of the data', () => {
    const entries = [
      at(-2, SlotKind.row, 'b'),
      at(1, SlotKind.row, 'a'),
      at(2, SlotKind.row, 'b'),
      at(3, SlotKind.row, 'gone'),
      at(4, SlotKind.sticky, 'a'),
    ];
    expect(slotsInFlow(entries, data('a', 'b'), bare)).toEqual(new Set([-2, 1]));
  });

  it('is null while a row has no slot, unless some rows are enough', () => {
    const entries = [at(1, SlotKind.row, 'a')];
    expect(slotsInFlow(entries, data('a', 'b'), bare)).toBeNull();
    expect(slotsInFlow(entries, data('a', 'b'), bare, true)).toEqual(new Set([1]));
  });

  it('waits for the header, the footer and the empty row too', () => {
    const header = at(1, SlotKind.header, 'header');
    const empty = at(2, SlotKind.empty, 'empty');
    const list = { header: true, footer: false, empty: true };
    expect(slotsInFlow([header], data(), list)).toBeNull();
    expect(slotsInFlow([header, empty], data(), list)).toEqual(new Set([1, 2]));
    expect(slotsInFlow([header, empty, at(3, SlotKind.row, 'a')], data('a'), list)).toEqual(
      new Set([1, 3]),
    );
  });
});

describe('slotStyle for the empty row', () => {
  it('stretches the empty row to the reported length', () => {
    const empty = { ...row, kind: SlotKind.empty, minMain: 300 };
    expect(slotStyle(empty, 2, layout)).toEqual({
      position: 'absolute',
      left: 16,
      right: 8,
      minHeight: 300,
    });
    const strip = {
      ...layout,
      horizontal: true,
      padding: { top: 0, left: 0, bottom: 0, right: 0 },
    };
    expect(slotStyle(empty, 2, strip)).toMatchObject({ minWidth: 300 });
  });
});

describe('gridCellWidth', () => {
  const padding = { left: 16, right: 8 };

  it('divides the list width inside the padding before native reports a column', () => {
    expect(gridCellWidth({ width: 360, cellWidth: -1 }, 2, padding)).toBe(168);
  });

  it("keeps native's column computed for the same columns and padding", () => {
    expect(gridCellWidth({ width: 360, cellWidth: 168.25 }, 2, padding)).toBe(168.25);
  });

  it("drops native's column computed for other columns", () => {
    expect(gridCellWidth({ width: 360, cellWidth: 168 }, 3, padding)).toBe(112);
  });

  it('never goes below zero when the padding is wider than the list', () => {
    expect(gridCellWidth({ width: 20, cellWidth: 0 }, 2, padding)).toBe(0);
    expect(gridCellWidth({ width: 24.2, cellWidth: -0.1 }, 2, padding)).toBe(0);
  });

  it('is unknown until the list is laid out', () => {
    expect(gridCellWidth({ width: -1, cellWidth: -1 }, 2, padding)).toBe(-1);
  });

  it('takes the lane insets and the column gaps out of the row before dividing it', () => {
    const lanes = { insetStart: 16, insetEnd: 16, gap: 8 };
    const none = { left: 0, right: 0 };
    expect(gridCellWidth({ width: 300, cellWidth: -1 }, 3, none, lanes)).toBe(84);
    expect(gridCellWidth({ width: 300, cellWidth: 84.2 }, 3, none, lanes)).toBe(84.2);
    expect(gridCellWidth({ width: 300, cellWidth: 84 }, 2, none, lanes)).toBe(130);
  });
});

const blank: SlotTable = { native: [], pending: [], jsSeen: 0, cellWidth: -1, width: -1 };
const bound = (slot: number, key: string, index: number) => ({ ...row, slot, key, index });

describe('prerender', () => {
  it('renders the first rows and the header before native reports', () => {
    const keys = Array.from({ length: 30 }, (_, i) => `k${i}`);
    const out = prerender({
      table: blank,
      keys,
      header: true,
      footer: false,
      start: 0,
      nextId: -1,
    });
    expect(out.filter((e) => e.kind === SlotKind.row).map((e) => e.key)).toEqual(keys.slice(0, 10));
    expect(out.find((e) => e.kind === SlotKind.header)?.slot).toBeLessThan(0);
  });

  it('renders the rows that turned from cells to React rows, unless new data turned most of them', () => {
    const render = (turned: number[]) =>
      prerender({
        table: { ...blank, native: [{ ...bound(1, 'a', 0) }] },
        keys: Array.from({ length: 100 }, (_, i) => (i === 0 ? 'a' : `k${i}`)),
        header: false,
        footer: false,
        start: 0,
        nextId: -1,
        turned,
      }).map((entry) => entry.key);
    expect(render([])).toEqual([]);
    expect(render([40, 41])).toEqual(['k40', 'k41']);
    expect(render(Array.from({ length: 31 }, (_, i) => i + 1))).toEqual([]);
  });

  it('keeps the first rows next to a row further down that turned into a React row', () => {
    const render = (rows: { turned?: number[]; inView?: number[] }) =>
      prerender({
        table: blank,
        keys: Array.from({ length: 100 }, (_, i) => `k${i}`),
        header: false,
        footer: false,
        start: 0,
        count: 3,
        nextId: -1,
        ...rows,
      }).map((entry) => entry.key);
    expect(render({ turned: [50] })).toEqual(['k0', 'k1', 'k2', 'k50']);
    expect(render({ inView: [50, 51] })).toEqual(['k50', 'k51']);
  });

  it('renders a pinned header with the first rows of a list that opens in the middle', () => {
    const open = (pinsHeader: boolean) =>
      prerender({
        table: blank,
        keys: Array.from({ length: 100 }, (_, i) => `k${i}`),
        header: true,
        footer: false,
        start: 50,
        nextId: -1,
        pinsHeader,
      }).filter((entry) => entry.kind === SlotKind.header).length;
    expect(open(true)).toBe(1);
    expect(open(false)).toBe(0);
  });

  it('renders a new key where native shows rows', () => {
    const native = ['a', 'b', 'c'].map((key, index) => bound(index + 1, key, index));
    const out = prerender({
      table: { ...blank, native },
      keys: ['n', 'a', 'b', 'c'],
      header: false,
      footer: false,
      start: 0,
      nextId: -5,
    });
    expect(out).toEqual([
      {
        slot: -5,
        kind: SlotKind.row,
        key: 'n',
        index: 0,
        bound: true,
        minMain: 0,
        placeWidth: 0,
        placeHeight: 0,
      },
    ]);
  });

  it('renders at the indices native binds, not the gap a far bound row spans', () => {
    const native = [bound(1, 'a0', 0), bound(2, 'a300', 300), bound(3, 'a301', 301)];
    const keys = Array.from({ length: 500 }, (_, i) => `b${i}`);
    const out = prerender({
      table: { ...blank, native },
      keys,
      header: false,
      footer: false,
      start: 0,
      nextId: -1,
    });
    expect(out.map((e) => e.index)).toEqual([0, 300, 301]);
    expect(out.map((e) => e.slot)).toEqual([-1, -2, -3]);
  });

  it('renders every row and the empty row of a short list that its rows size', () => {
    const native = [bound(1, 'a', 0)];
    const short = {
      table: { ...blank, native },
      keys: ['a', 'b', 'c'],
      header: false,
      footer: false,
      start: 0,
      nextId: -1,
      fill: true,
      empty: true,
    };
    expect(prerender(short).map((e) => e.key)).toEqual(['b', 'c']);
    const emptied = { ...short, keys: [] };
    expect(prerender(emptied).map((e) => e.kind)).toEqual([SlotKind.empty]);
    expect(prerender({ ...emptied, fill: false })).toEqual([]);
    const held = { ...blank, native: [{ ...bound(4, 'empty', -1), kind: SlotKind.empty }] };
    expect(prerender({ ...emptied, table: held })).toEqual([]);
  });

  it('skips keys without a React cell and keys that have a slot', () => {
    const pending = [{ ...bound(-1, 'k1', 1), bound: true }];
    const out = prerender({
      table: { ...blank, pending },
      keys: ['k0', 'k1', 'k2', 'k3'],
      header: false,
      footer: false,
      start: 0,
      nextId: -2,
      react: (key) => key !== 'k2',
    });
    expect(out.map((e) => e.key)).toEqual(['k0', 'k3']);
  });

  it('renders the header and footer only when the rows reach them', () => {
    const native = [bound(1, 'k100', 100), bound(2, 'k101', 101)];
    const keys = Array.from({ length: 500 }, (_, i) => `k${i}`);
    const middle = {
      table: { ...blank, native },
      keys,
      header: true,
      footer: true,
      start: 0,
      nextId: -1,
    };
    expect(prerender(middle)).toEqual([]);
    const emptied = prerender({ ...middle, keys: [] }).map((e) => e.kind);
    expect(emptied).toEqual([SlotKind.header, SlotKind.footer]);
    const short = prerender({ ...middle, table: blank, keys: ['k0', 'k1'] }).map((e) => e.kind);
    expect(short).toEqual([SlotKind.header, SlotKind.row, SlotKind.row, SlotKind.footer]);
  });
});

describe('applySnapshot', () => {
  it('keeps a pre-rendered slot until native has registered it', () => {
    const pending = [
      {
        slot: -1,
        kind: SlotKind.row,
        key: 'a',
        index: 0,
        bound: true,
        minMain: 0,
        placeWidth: 0,
        placeHeight: 0,
      },
    ];
    const table = { ...blank, pending };
    expect(
      applySnapshot(table, { slots: [], jsSeen: 0, cellWidth: 360, width: 720 }).pending,
    ).toEqual(pending);
    expect(
      applySnapshot(table, { slots: [], jsSeen: -1, cellWidth: 360, width: 720 }).pending,
    ).toEqual([]);
  });

  it('keeps the index a pre-rendered slot rendered with until native binds it', () => {
    const table = { ...blank, pending: [bound(-1, 'a', 4)] };
    const parked = { ...bound(-1, 'a', -1), bound: false };
    const next = applySnapshot(table, { slots: [parked], jsSeen: -1, cellWidth: -1, width: 360 });
    expect(next.native).toEqual([{ ...parked, index: 4 }]);
    const later = applySnapshot(next, { slots: [parked], jsSeen: -1, cellWidth: -1, width: 360 });
    expect(later.native[0]?.index).toBe(4);
    const adopted = applySnapshot(later, {
      slots: [bound(-1, 'a', 6)],
      jsSeen: -1,
      cellWidth: -1,
      width: 360,
    });
    expect(adopted.native[0]?.index).toBe(6);
  });
});

describe('openingWindow', () => {
  it('a centered opening renders the rows around its index, edges included', () => {
    const window = openingWindow(
      { kind: 'index', index: 50, viewPosition: 0.5, viewOffset: 0 },
      100,
      false,
    );
    expect(window).toEqual({ start: 44, count: 12 });
    const keys = Array.from({ length: 100 }, (_, i) => `k${i}`);
    const out = prerender({
      table: blank,
      keys,
      header: false,
      footer: false,
      ...window,
      nextId: -1,
    });
    expect(out.map((e) => e.index)).toEqual([44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55]);
  });

  it('an opening near the end renders the last rows', () => {
    expect(
      openingWindow({ kind: 'index', index: 98, viewPosition: 0, viewOffset: 0 }, 100, false),
    ).toEqual({ start: 88, count: 12 });
  });

  it('an offset renders the rows its estimate puts there', () => {
    expect(openingWindow({ kind: 'offset', offset: 3000 }, 100, false, 60)).toEqual({
      start: 49,
      count: 12,
    });
    expect(openingWindow({ kind: 'offset', offset: 30000 }, 100, false, -1)).toEqual({
      start: 88,
      count: 12,
    });
  });

  it('an offset in a grid starts at the first item of its row', () => {
    expect(openingWindow({ kind: 'offset', offset: 1200 }, 300, false, 60, 3)).toEqual({
      start: 57,
      count: 12,
    });
  });

  it('an offset in a grid wider than the window still renders the whole landing row', () => {
    expect(openingWindow({ kind: 'offset', offset: 1200 }, 600, false, 60, 12)).toEqual({
      start: 228,
      count: 24,
    });
  });

  it('the lengths of the first rows say how many fill the screen', () => {
    const top = { kind: 'none' } as const;
    expect(rowsToFill([240, 240, 240, 240], 800, 1, top)).toBe(4);
    expect(rowsToFill([100, 100, 100, 100], 800, 1, top)).toBe(8);
    expect(rowsToFill([20, 20, 20, 20], 800, 1, top)).toBe(40);
    // Three to a line.
    expect(rowsToFill(Array(12).fill(100), 800, 3, top)).toBe(24);
    expect(rowsToFill([1, 1, 1, 1], 800, 1, top)).toBe(60);
    expect(rowsToFill([0, 0, 0, 0], 800, 1, top)).toBeUndefined();
    // At row 50, with one row before it.
    const row = { kind: 'index', index: 50, viewPosition: 0, viewOffset: 0 } as const;
    expect(rowsToFill([100, 100, 100, 100], 800, 1, row, 49)).toBe(9);
    expect(rowsToFill([100, 100, 100, 100], 800, 1, { ...row, viewOffset: -300 }, 49)).toBe(12);
    // A tall row above the middle one fills nothing below it.
    const middle = { ...row, viewPosition: 0.5 };
    const tall = [100, 100, 1000, 20, 20, 20];
    expect(rowsToFill(tall, 400, 1, middle, 47)).toBeGreaterThan(6);
    expect(rowsToFill([...tall, 100, 100], 400, 1, middle, 47)).toBe(8);
    // At the ends of the data the list has nowhere further to go.
    expect(rowsToFill([200, 200, 200, 200], 800, 1, { ...row, index: 99 }, 96, 100)).toBe(4);
    expect(rowsToFill([200, 200, 200, 200], 800, 1, { ...middle, index: 1 }, 0, 100)).toBe(4);
    // Whole lines, and more than one row at a time.
    expect(rowsToFill(Array(12).fill(120), 874, 3, top)).toBe(24);
    expect(rowsToFill(Array(16).fill(54), 874, 1, top)).toBe(20);
  });

  it('the first rows fill a screen at the estimate', () => {
    expect(screenRows(800, 20, 1)).toBe(40);
    expect(screenRows(800, -1, 1)).toBe(16);
    expect(screenRows(800, 100, 3)).toBe(24);
    expect(screenRows(800, 200, 1)).toBe(10);
    expect(screenRows(800, 2, 1)).toBe(60);
    expect(openingWindow({ kind: 'none' }, 100, false, 20, 1, 40)).toEqual({ start: 0, count: 40 });
    expect(
      openingWindow(
        { kind: 'index', index: 50, viewPosition: 0, viewOffset: 0 },
        100,
        false,
        20,
        1,
        40,
      ),
    ).toEqual({ start: 49, count: 42 });
  });

  it('no opening renders the first rows', () => {
    expect(openingWindow({ kind: 'none' }, 100, false)).toEqual({ start: 0, count: 10 });
  });
});

describe('openingWindow from the bottom', () => {
  it('a list that starts from the bottom renders its last rows', () => {
    expect(openingWindow({ kind: 'end' }, 100, false)).toEqual({ start: 90, count: 10 });
    expect(openingWindow({ kind: 'none' }, 100, true)).toEqual({ start: 90, count: 10 });
  });
});

describe('stacksFromBottom', () => {
  it('stacks an upright one-column list that starts rendering from the bottom', () => {
    expect(stacksFromBottom({ startRenderingFromBottom: true }, false, false, 1)).toBe(true);
  });

  it('stacks a horizontal list, which native lays out in one column whatever numColumns says', () => {
    expect(stacksFromBottom({ startRenderingFromBottom: true }, false, true, 3)).toBe(true);
  });

  it('leaves inverted lists and grids at the top, where native opens them', () => {
    expect(stacksFromBottom({ startRenderingFromBottom: true }, true, false, 1)).toBe(false);
    expect(stacksFromBottom({ startRenderingFromBottom: true }, false, false, 3)).toBe(false);
    expect(stacksFromBottom(undefined, false, false, 1)).toBe(false);
  });
});
