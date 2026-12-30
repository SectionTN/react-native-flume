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

// Rows rendered while nothing says how long they are. Their lengths say how many more the screen needs.
export const FIRST_ROWS = 4;

const LEAST_GROWTH = 0.25;

// How many rows fill the screen, by the lengths of the first ones, which begin at start. Undefined when those have none.
export function rowsToFill(
  lengths: readonly number[],
  screenLength: number,
  columns: number,
  opening: Opening,
  start = 0,
  total = Number.POSITIVE_INFINITY,
): number | undefined {
  const sum = (from: number, to?: number) =>
    lengths.slice(from, to).reduce((all, one) => all + one, 0) / columns;
  const filled = sum(0);
  if (!(filled > 0)) return undefined;
  let missing = screenLength - filled;
  if (opening.kind === 'index') {
    // Both sides of the row it opens at, as a tall row on one side fills nothing on the other.
    const { viewPosition, viewOffset } = opening;
    const at = opening.index - start;
    const above = viewPosition * (screenLength - (lengths[at] ?? 0)) + viewOffset;
    const before = sum(0, Math.max(0, at)) - above;
    const after = sum(Math.max(0, at)) - (screenLength - above);
    // Without enough rows on a side the list rests at its start or its end, where all of them count.
    const rests = (start <= 0 && before < 0) || (start + lengths.length >= total && after < 0);
    if (!rests) missing = Math.max(viewPosition > 0 ? -before : 0, -after);
  }
  if (missing <= 0) return lengths.length;
  // Whole lines of a grid, and a few rows more at least, so rows that turn out short do not come one at a time.
  const more = Math.max(missing / filled, LEAST_GROWTH) * lengths.length;
  const rows = Math.ceil((lengths.length + more) / columns) * columns;
  return Math.min(MAX_SCREEN_ROWS * columns, rows);
}

// Whether the first rows can be a few that say how many more the screen needs. At an offset nobody knows which ones they are.
export const opensAtRow = (opening: Opening) => opening.kind !== 'offset' || opening.offset === 0;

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
