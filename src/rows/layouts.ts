import { I18nManager, PixelRatio } from 'react-native';
import { sendImages } from '../images';
import type { Opening } from '../opening';
import { getHost } from '../store';
import type { CellNode } from '../types';
import type { HostNode } from './renderer';
import { pressEvent } from './touches';
import { wordsOf } from './tree';

// The layout of the views and the texts in rows that no view shows yet, for the rows that listen to it.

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

const toldLines = new WeakMap<HostNode, { words: string; lines: readonly number[] }>();
// The numbers of one line: where its words start and end, its frame, and its font's sizes.
const LINE = 10;

// Calls the onTextLayout of a Text whose lines are not the ones it heard of last. True when it did.
export function tellLines(node: HostNode, lines: readonly number[], from: From): boolean {
  const { onTextLayout } = node.props;
  if (typeof onTextLayout !== 'function') return false;
  const words = wordsOf(node);
  const before = toldLines.get(node);
  const same =
    before?.words === words &&
    before.lines.length === lines.length &&
    before.lines.every((number, at) => Math.abs(number - (lines[at] as number)) < SAME);
  if (same || !counts(node, from, before?.words === words)) return false;
  toldLines.set(node, { words, lines });
  const told = [];
  for (let at = 0; at < lines.length; at += LINE) {
    const [start, end, x, y, width, height, descender, capHeight, ascender, xHeight] = lines.slice(
      at,
      at + LINE,
    );
    const text = words.slice(start, end);
    told.push({ text, x, y, width, height, descender, capHeight, ascender, xHeight });
  }
  onTextLayout({ ...pressEvent(node.instance), nativeEvent: { lines: told } });
  return true;
}

// Where the first rows go: which ones they are when there are so many, the size of each, NaN for its own, and the length of the screen.
export type Room = {
  opening: Opening;
  rowsOf: (rows: number) => { start: number; count: number };
  size: RowSize;
  length: number;
  columns: number;
  horizontal: boolean;
  inverted: boolean;
};

// How long native draws each row. Null when it cannot measure.
export function lengthsOf(trees: CellNode[], room: Room): number[] | null {
  const host = getHost();
  // A row can require its image for the first time.
  sendImages(host);
  const [width, height] = room.size;
  const sizes = host.measureRows(
    trees,
    null,
    room.horizontal,
    room.inverted,
    width,
    height,
    PixelRatio.getFontScale(),
    I18nManager.isRTL,
  );
  if (sizes === null) return null;
  const lengths = trees.map((_, at) => sizes[at * 2 + (room.horizontal ? 0 : 1)] ?? Number.NaN);
  return lengths.some(Number.isNaN) ? null : lengths;
}

// What the views of a row have to hear, by their id.
export type Heard = {
  layouts: [id: string, frame: Frame][];
  texts: [id: string, lines: readonly number[]][];
};

// Null when native cannot measure.
export function layoutsOf(trees: CellNode[], sizes: RowSize[]): Heard[] | null {
  const { isRTL, doLeftAndRightSwapInRTL } = I18nManager;
  const rows = getHost().layoutRows(
    trees,
    sizes.flat(),
    PixelRatio.getFontScale(),
    isRTL,
    isRTL && doLeftAndRightSwapInRTL,
  );
  if (rows === null) return null;
  return rows.map(([frames, lines]) => {
    const heard: Heard = { layouts: [], texts: [] };
    for (let at = 0; at < frames.length; at += 5) {
      heard.layouts.push([frames[at] as string, frames.slice(at + 1, at + 5) as unknown as Frame]);
    }
    for (let at = 0; at < lines.length; at += 2) {
      heard.texts.push([lines[at] as string, lines[at + 1] as readonly number[]]);
    }
    return heard;
  });
}
