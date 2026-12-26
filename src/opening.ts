import { INITIAL_SLOTS } from './slots';
import type { FlumeProps } from './types';

// Where a list opens: an index placed by FlatList's viewPosition and viewOffset (dp, subtracted), the end, or an offset.
export type Opening =
  | { kind: 'none' }
  | { kind: 'index'; index: number; viewPosition: number; viewOffset: number }
  | { kind: 'end' }
  | { kind: 'offset'; offset: number };

type OpeningProps = Pick<
  FlumeProps<unknown>,
  | 'initialScrollIndex'
  | 'initialScrollIndexParams'
  | 'initialScrollAtEnd'
  | 'initialScrollOffset'
  | 'contentOffset'
  | 'horizontal'
>;

// The engine's estimate for a row it has not measured, in dp.
export const ESTIMATE_FLOOR = 50;
// The most rows rendered before native asks, so a tiny estimate cannot render a whole list up front.
const MAX_SCREEN_ROWS = 60;

// The rows one screen holds at the estimate, at least FlatList's initial 10.
export function screenRows(
  screenLength: number,
  estimatedItemSize: number,
  numColumns: number,
): number {
  const estimate = estimatedItemSize > 0 ? estimatedItemSize : ESTIMATE_FLOOR;
  const rows = Math.ceil(screenLength / estimate) * Math.max(1, numColumns);
  return Math.min(MAX_SCREEN_ROWS, Math.max(INITIAL_SLOTS, rows));
}

// A negative or missing offset opens at the top, as a ScrollView rests there.
function atLeastZero(offset: number): number {
  return Number.isFinite(offset) && offset > 0 ? offset : 0;
}

// The end, then contentOffset (FlatList skips its index for it), then the index, then an offset alone.
// FlashList's added viewOffset is negated into FlatList's sign.
export function openingOf(props: OpeningProps, _dataLength: number): Opening {
  if (props.initialScrollAtEnd === true) return { kind: 'end' };
  const content = props.contentOffset;
  if (content != null)
    return { kind: 'offset', offset: atLeastZero(props.horizontal ? content.x : content.y) };
  const initial = props.initialScrollIndex;
  if (initial == null) {
    const offset = props.initialScrollOffset;
    return offset == null ? { kind: 'none' } : { kind: 'offset', offset: atLeastZero(offset) };
  }
  let index: Opening & { kind: 'index' };
  if (typeof initial === 'number') {
    const added = props.initialScrollIndexParams?.viewOffset;
    const viewOffset = added != null ? -added : (props.initialScrollOffset ?? 0);
    index = {
      kind: 'index',
      index: initial,
      viewPosition: 0,
      viewOffset: viewOffset === 0 ? 0 : viewOffset,
    };
  } else {
    index = {
      kind: 'index',
      index: initial.index,
      viewPosition: initial.viewPosition ?? 0,
      viewOffset: initial.viewOffset ?? 0,
    };
  }
  // FlatList does not scroll for index 0, so the list opens at its content start with the padding in view.
  const atStart = index.index === 0 && index.viewPosition === 0 && index.viewOffset === 0;
  return atStart ? { kind: 'offset', offset: 0 } : index;
}

// The rows rendered before native asks, placed where the opening row lands, with the row each screen edge cuts.
export function openingWindow(
  opening: Opening,
  dataLength: number,
  fromBottom: boolean,
  estimatedItemSize = -1,
  numColumns = 1,
  rows = INITIAL_SLOTS,
  // The item at an offset, for a list that knows the lengths of its rows.
  itemAt?: (offset: number) => number,
): { start: number; count: number } {
  const last = { start: Math.max(0, dataLength - rows), count: rows };
  if (opening.kind === 'end') return last;
  const fits = (first: number, count = rows + 2) => ({
    start: Math.min(Math.max(0, dataLength - count), Math.max(0, first)),
    count,
  });
  if (opening.kind === 'offset') {
    const estimate = estimatedItemSize > 0 ? estimatedItemSize : ESTIMATE_FLOOR;
    const columns = Math.max(1, numColumns);
    // The row before the landing row and the landing row itself, however wide a row is.
    const landing = itemAt?.(opening.offset) ?? Math.floor(opening.offset / estimate) * columns;
    return fits(landing - columns, Math.max(rows + 2, 2 * columns));
  }
  if (opening.kind !== 'index') return fromBottom ? last : { start: 0, count: rows };
  const before = Math.round(opening.viewPosition * (rows - 1)) + 1;
  return fits(opening.index - before);
}

// Native stacks rows from the bottom only for an upright list of one column (a horizontal list has one), so the rows rendered ahead match.
export function stacksFromBottom(
  anchoring: unknown,
  inverted: boolean,
  horizontal: boolean,
  numColumns: number,
): boolean {
  return (
    !inverted &&
    (horizontal || numColumns <= 1) &&
    typeof anchoring === 'object' &&
    anchoring !== null &&
    'startRenderingFromBottom' in anchoring &&
    anchoring.startRenderingFromBottom === true
  );
}
