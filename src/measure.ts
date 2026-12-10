import { PixelRatio } from 'react-native';
import type { FlumeHost } from './store';
import type { CellNode } from './types';

export type Size = { width: number; height: number };

type Measurable = {
  measureLayout?: (
    to: unknown,
    done: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

// A view's size before its transforms. Fabric reads it at once, so a layout effect has it before the frame.
export function sizeOf(view: unknown): Size | undefined {
  let size: Size | undefined;
  (view as Measurable | null | undefined)?.measureLayout?.(view, (_x, _y, width, height) => {
    size = { width, height };
  });
  return size;
}

type Rows = {
  host: FlumeHost;
  renderCell: unknown;
  renderSeparatorCell: unknown;
  items: readonly unknown[];
  // Where the last grid row starts, whose rows draw no separator.
  lastStart: number;
  isReact: (index: number) => boolean;
  horizontal: boolean;
  inverted: boolean;
  columns: number;
  // The width of a cell, NaN for its own, and of a row across every column.
  width: number;
  spans: (index: number) => boolean;
  spanWidth: number;
  // How many rows measure at a time, until they reach a length.
  step: number;
  enough: number;
  onError: (message: string) => void;
};

// The most rows measured before a list draws.
export const MAX_ROWS = 60;

type Renderer = (item: unknown, index: number) => CellNode;
type SeparatorRenderer = (info: { leadingItem: unknown; trailingItem: unknown }) => CellNode | null;

// Heights of worklet rows, laid out natively without a view.
function measureRows(rows: Rows, indices: number[], width: number, heights: Map<number, number>) {
  if (indices.length === 0) return;
  const { host, items, lastStart, isReact } = rows;
  const renderCell = rows.renderCell as Renderer;
  const renderSeparatorCell = rows.renderSeparatorCell as SeparatorRenderer | null | undefined;
  try {
    const separators =
      renderSeparatorCell == null
        ? null
        : indices.map((index) =>
            index >= lastStart
              ? null
              : renderSeparatorCell({
                  leadingItem: items[index],
                  trailingItem: isReact(index + 1) ? undefined : items[index + 1],
                }),
          );
    const sizes = host.measureRows(
      indices.map((index) => renderCell(items[index], index)),
      separators,
      rows.horizontal,
      rows.inverted,
      width,
      Number.NaN,
      PixelRatio.getFontScale(),
    );
    indices.forEach((index, i) => {
      const height = sizes?.[i * 2 + 1] ?? Number.NaN;
      if (!Number.isNaN(height)) heights.set(index, height);
    });
  } catch (error) {
    rows.onError(error instanceof Error ? error.message : String(error));
  }
}

// Adds the heights of the first worklet rows to those of the React rows, until they reach the length wanted.
export function measureFirst(rows: Rows, heights: Map<number, number>): void {
  const count = Math.min(rows.items.length, MAX_ROWS);
  let length = 0;
  for (let from = 0; from < count && length < rows.enough; from += rows.step) {
    const to = Math.min(count, from + rows.step);
    const cells: number[] = [];
    const spanning: number[] = [];
    for (let index = from; index < to; index++) {
      if (!rows.isReact(index)) (rows.spans(index) ? spanning : cells).push(index);
    }
    measureRows(rows, cells, rows.width, heights);
    measureRows(rows, spanning, rows.spanWidth, heights);
    for (let index = from; index < to; index++) length += (heights.get(index) ?? 0) / rows.columns;
  }
}
