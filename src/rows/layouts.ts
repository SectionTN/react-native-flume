import { I18nManager, PixelRatio } from 'react-native';
import { getHost } from '../store';
import type { CellNode } from '../types';
import type { HostNode } from './renderer';
import { pressEvent } from './touches';

// The layout of the views in rows that no view shows yet, for the rows that listen to it.

// The x, y, width and height of a view in its parent.
export type Frame = readonly [number, number, number, number];
// The width and height a row is laid out at, NaN for its own.
export type RowSize = readonly [number, number];

const told = new WeakMap<HostNode, Frame>();
// Two numbers for the same pixel. No screen has pixels this small.
const SAME = 0.1;

// Who measured: native for the row on screen, or this for one that is not there yet.
export type From = 'screen' | 'ahead';

// What native shows wins from the first time the two differ, or a row could go back and forth between them.
const shown = new WeakSet<HostNode>();
function counts(node: HostNode, from: From, known: boolean): boolean {
  if (from === 'screen' && known) shown.add(node);
  return from === 'screen' || !shown.has(node);
}

// Calls the onLayout of a view that has another frame than the last time. True when it did.
export function tellLayout(node: HostNode, frame: Frame, from: From): boolean {
  const before = told.get(node);
  if (before?.every((side, at) => Math.abs(side - (frame[at] as number)) < SAME)) return false;
  if (!counts(node, from, before !== undefined)) return false;
  told.set(node, frame);
  const [x, y, width, height] = frame;
  const { onLayout } = node.props;
  if (typeof onLayout !== 'function') return false;
  onLayout({ ...pressEvent(node.instance), nativeEvent: { layout: { x, y, width, height } } });
  return true;
}

// The frame of each view of a row that listens to it, by its id. Null when native cannot measure.
export function layoutsOf(trees: CellNode[], sizes: RowSize[]): [id: string, Frame][][] | null {
  const { isRTL, doLeftAndRightSwapInRTL } = I18nManager;
  const rows = getHost().layoutRows(
    trees,
    sizes.flat(),
    PixelRatio.getFontScale(),
    isRTL,
    isRTL && doLeftAndRightSwapInRTL,
  );
  return (
    rows?.map((row) => {
      const found: [string, Frame][] = [];
      for (let at = 0; at < row.length; at += 5) {
        found.push([row[at] as string, row.slice(at + 1, at + 5) as unknown as Frame]);
      }
      return found;
    }) ?? null
  );
}
