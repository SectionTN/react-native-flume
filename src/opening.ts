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
const ESTIMATE_FLOOR = 50;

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
  if (typeof initial === 'number') {
    const added = props.initialScrollIndexParams?.viewOffset;
    const viewOffset = added != null ? -added : (props.initialScrollOffset ?? 0);
    return {
      kind: 'index',
      index: initial,
      viewPosition: 0,
      viewOffset: viewOffset === 0 ? 0 : viewOffset,
    };
  }
  return {
    kind: 'index',
    index: initial.index,
    viewPosition: initial.viewPosition ?? 0,
    viewOffset: initial.viewOffset ?? 0,
  };
}

// The rows rendered before native asks, placed where the opening row lands, with the row each screen edge cuts.
export function openingWindow(
  opening: Opening,
  dataLength: number,
  fromBottom: boolean,
  estimatedItemSize = -1,
  numColumns = 1,
): { start: number; count: number } {
  const last = { start: Math.max(0, dataLength - INITIAL_SLOTS), count: INITIAL_SLOTS };
  if (opening.kind === 'end') return last;
  const fits = (first: number, count = INITIAL_SLOTS + 2) => ({
    start: Math.min(Math.max(0, dataLength - count), Math.max(0, first)),
    count,
  });
  if (opening.kind === 'offset') {
    const estimate = estimatedItemSize > 0 ? estimatedItemSize : ESTIMATE_FLOOR;
    const columns = Math.max(1, numColumns);
    // The row before the landing row and the landing row itself, however wide a row is.
    return fits(
      (Math.floor(opening.offset / estimate) - 1) * columns,
      Math.max(INITIAL_SLOTS + 2, 2 * columns),
    );
  }
  if (opening.kind !== 'index') return fromBottom ? last : { start: 0, count: INITIAL_SLOTS };
  const before = Math.round(opening.viewPosition * (INITIAL_SLOTS - 1)) + 1;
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
