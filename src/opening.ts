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
  'initialScrollIndex' | 'initialScrollIndexParams' | 'initialScrollAtEnd' | 'initialScrollOffset'
>;

// The end first, then the index, as LegendList orders them. FlashList's added viewOffset is negated into FlatList's sign.
export function openingOf(props: OpeningProps, _dataLength: number): Opening {
  if (props.initialScrollAtEnd === true) return { kind: 'end' };
  const initial = props.initialScrollIndex;
  if (initial == null) return { kind: 'none' };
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
): { start: number; count: number } {
  const last = { start: Math.max(0, dataLength - INITIAL_SLOTS), count: INITIAL_SLOTS };
  if (opening.kind === 'end') return last;
  if (opening.kind !== 'index') return fromBottom ? last : { start: 0, count: INITIAL_SLOTS };
  const count = INITIAL_SLOTS + 2;
  const before = Math.round(opening.viewPosition * (INITIAL_SLOTS - 1)) + 1;
  const start = Math.min(Math.max(0, dataLength - count), Math.max(0, opening.index - before));
  return { start, count };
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
