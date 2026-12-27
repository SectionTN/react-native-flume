import { I18nManager, PixelRatio } from 'react-native';
import { sendImages } from './images';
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
  // Whether a separator is drawn after a row.
  separates: (index: number) => boolean;
  isReact: (index: number) => boolean;
  horizontal: boolean;
  inverted: boolean;
  columns: number;
  // How many columns a row takes, and the width of a cell across as many, NaN for its own.
  columnsAt: (index: number) => number;
  widthOf: (columns: number) => number;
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
  const { host, items, separates, isReact } = rows;
  const renderCell = rows.renderCell as Renderer;
  const renderSeparatorCell = rows.renderSeparatorCell as SeparatorRenderer | null | undefined;
  try {
    const separators =
      renderSeparatorCell == null
        ? null
        : indices.map((index) =>
            separates(index)
              ? renderSeparatorCell({
                  leadingItem: items[index],
                  trailingItem: isReact(index + 1) ? undefined : items[index + 1],
                })
              : null,
          );
    const trees = indices.map((index) => renderCell(items[index], index));
    // After the rows are built, as one can require its image for the first time.
    sendImages(host);
    const sizes = host.measureRows(
      trees,
      separators,
      rows.horizontal,
      rows.inverted,
      width,
      Number.NaN,
      PixelRatio.getFontScale(),
      I18nManager.isRTL,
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
    const cells = new Map<number, number[]>();
    for (let index = from; index < to; index++) {
      if (rows.isReact(index)) continue;
      const columns = rows.columnsAt(index);
      cells.set(columns, [...(cells.get(columns) ?? []), index]);
    }
    for (const [columns, indices] of cells)
      measureRows(rows, indices, rows.widthOf(columns), heights);
    for (let index = from; index < to; index++)
      length += ((heights.get(index) ?? 0) * rows.columnsAt(index)) / rows.columns;
  }
}
